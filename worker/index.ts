/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';
import {
  DEFAULT_CONFIG,
  MAX_AVATAR_BYTES,
  MAX_GROUP_SIZE,
  MIN_GROUP_SIZE,
  STATE_VERSION,
  type AuctionEvent,
  type ClientMsg,
  type Lot,
  type RoomState,
  type ServerMsg,
} from '../types';

interface Env {
  AUCTION_ROOM: DurableObjectNamespace<AuctionRoom>;
  ASSETS: Fetcher;
}

const STATE_KEY = 'state';
const AVATARS_KEY = 'avatars';
const BANNED_KEY = 'banned';

type Attachment = { clientId: string };

function initialState(): RoomState {
  return {
    version: STATE_VERSION,
    phase: 'LOBBY',
    hostId: null,
    players: {},
    config: { ...DEFAULT_CONFIG, captainIds: [], groups: [] },
    readyIds: [],
    teams: {},
    auction: null,
  };
}

function shuffle<T>(arr: T[]) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function rid(prefix: string): string {
  return prefix + '-' + Math.random().toString(36).slice(2, 10);
}

export class AuctionRoom extends DurableObject<Env> {
  state: RoomState = initialState();
  avatars: Record<string, string> = {};
  bannedIds = new Set<string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<RoomState>(STATE_KEY);
      if (stored && stored.version === STATE_VERSION) {
        this.state = stored;
        for (const p of Object.values(this.state.players)) p.connected = false;
      } else if (stored) {
        await ctx.storage.delete(STATE_KEY);
      }
      this.avatars = (await ctx.storage.get<Record<string, string>>(AVATARS_KEY)) ?? {};
      const banned = await ctx.storage.get<string[]>(BANNED_KEY);
      if (banned) this.bannedIds = new Set(banned);

      for (const ws of ctx.getWebSockets()) {
        const att = this.attOf(ws);
        if (att?.clientId && this.state.players[att.clientId]) {
          this.state.players[att.clientId].connected = true;
        }
      }
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    try {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
      let msg: ClientMsg;
      try { msg = JSON.parse(text); } catch { return this.err(ws, 'invalid json'); }

      switch (msg.type) {
        case 'hello': return await this.onHello(ws, msg);
        case 'updateNickname': return await this.onUpdateNickname(ws, msg);
        case 'setAvatar': return await this.onSetAvatar(ws, msg);
        case 'updateConfig': return await this.onUpdateConfig(ws, msg);
        case 'toggleCaptain': return await this.onToggleCaptain(ws, msg);
        case 'createGroup': return await this.onCreateGroup(ws, msg);
        case 'deleteGroup': return await this.onDeleteGroup(ws, msg);
        case 'setReady': return await this.onSetReady(ws, msg);
        case 'startAuction': return await this.onStartAuction(ws);
        case 'bid': return await this.onBid(ws, msg);
        case 'kick': return await this.onKick(ws, msg);
        case 'resetRoom': return await this.onResetRoom(ws);
      }
    } catch (e) {
      console.error('webSocketMessage error:', e);
      this.err(ws, 'internal server error');
    }
  }

  async webSocketClose(ws: WebSocket) {
    try { this.handleDisconnect(ws); } catch (e) { console.error('close handler error:', e); }
  }
  async webSocketError(ws: WebSocket) {
    try { this.handleDisconnect(ws); } catch (e) { console.error('error handler error:', e); }
  }

  private handleDisconnect(ws: WebSocket) {
    const c = this.cid(ws);
    if (!c || !this.state.players[c]) return;
    const stillThere = this.ctx.getWebSockets().some((other) => {
      if (other === ws) return false;
      const att = this.attOf(other);
      return att?.clientId === c;
    });
    if (!stillThere) {
      this.state.players[c].connected = false;
      this.broadcastState();
    }
  }

  async alarm() {
    if (this.state.phase !== 'AUCTION') return;
    const a = this.state.auction; if (!a || !a.current) return;
    const now = Date.now();
    if (now < a.current.endsAt) {
      this.ctx.storage.setAlarm(a.current.endsAt);
      return;
    }

    const item = a.current;
    if (item.currentBidderId && item.currentBid > 0) {
      const team = this.state.teams[item.currentBidderId];
      for (const pid of item.lot.playerIds) team.memberIds.push(pid);
      team.remainingPoints -= item.currentBid;
      a.history.push({
        lot: item.lot,
        winnerId: item.currentBidderId,
        price: item.currentBid,
      });
      this.emit({
        kind: 'sold',
        lot: item.lot,
        winnerId: item.currentBidderId,
        price: item.currentBid,
      });
    } else {
      a.unsoldQueue.push(item.lot);
      this.emit({ kind: 'passed', lot: item.lot });
    }

    a.current = null;
    this.advance();
    this.broadcastState();
    await this.persist();
  }

  // === helpers ===

  private attOf(ws: WebSocket): Attachment | null {
    try { return ws.deserializeAttachment() as Attachment | null; } catch { return null; }
  }

  private cid(ws: WebSocket): string | undefined {
    return this.attOf(ws)?.clientId;
  }

  private isHost(ws: WebSocket): boolean {
    const c = this.cid(ws);
    return !!c && c === this.state.hostId;
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try { ws.send(JSON.stringify(msg)); } catch { /* ws closed */ }
  }

  private err(ws: WebSocket, message: string) {
    this.send(ws, { type: 'error', message });
  }

  private broadcast(msg: ServerMsg) {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
      try { ws.send(payload); } catch { /* ignore */ }
    }
  }

  private broadcastState() {
    this.broadcast({ type: 'state', state: this.state });
  }

  private emit(event: AuctionEvent) {
    this.broadcast({ type: 'event', event });
  }

  private async persist() {
    await this.ctx.storage.put(STATE_KEY, this.state);
  }

  private async persistAvatars() {
    await this.ctx.storage.put(AVATARS_KEY, this.avatars);
  }

  private async persistBanned() {
    await this.ctx.storage.put(BANNED_KEY, [...this.bannedIds]);
  }

  // returns the id of the group containing playerId, or null
  private groupOf(playerId: string): string | null {
    for (const g of this.state.config.groups) {
      if (g.playerIds.includes(playerId)) return g.id;
    }
    return null;
  }

  // remove playerId from any group; if group < MIN size, delete group
  private removeFromGroups(playerId: string) {
    const groups = this.state.config.groups;
    for (let i = groups.length - 1; i >= 0; i--) {
      const idx = groups[i].playerIds.indexOf(playerId);
      if (idx !== -1) {
        groups[i].playerIds.splice(idx, 1);
        if (groups[i].playerIds.length < MIN_GROUP_SIZE) {
          groups.splice(i, 1);
        }
      }
    }
  }

  // === Handlers ===

  private async onHello(ws: WebSocket, msg: Extract<ClientMsg, { type: 'hello' }>) {
    const { clientId, nickname } = msg;
    if (!clientId) return this.err(ws, 'missing clientId');

    if (this.bannedIds.has(clientId)) {
      this.send(ws, { type: 'kicked', reason: '강퇴되어 이 방에 다시 입장할 수 없습니다' });
      ws.close();
      return;
    }

    ws.serializeAttachment({ clientId } as Attachment);

    const existing = this.state.players[clientId];
    if (existing) {
      if (nickname) existing.nickname = nickname.slice(0, 16);
      existing.connected = true;
    } else {
      if (this.state.phase !== 'LOBBY') {
        return this.err(ws, '경매가 진행 중이라 입장할 수 없습니다');
      }
      this.state.players[clientId] = {
        id: clientId,
        nickname: (nickname || `Player-${clientId.slice(0, 4)}`).slice(0, 16),
        connected: true,
      };
      if (!this.state.hostId) this.state.hostId = clientId;
    }

    this.send(ws, { type: 'youId', id: clientId });
    this.send(ws, { type: 'avatars', data: this.avatars });
    this.broadcastState();
    await this.persist();
  }

  private async onSetAvatar(ws: WebSocket, msg: Extract<ClientMsg, { type: 'setAvatar' }>) {
    const c = this.cid(ws); if (!c) return;
    if (!this.state.players[c]) return;

    if (msg.dataUrl == null || msg.dataUrl === '') {
      delete this.avatars[c];
      this.broadcast({ type: 'avatarUpdate', playerId: c, dataUrl: null });
      this.persistAvatars();
      return;
    }

    if (typeof msg.dataUrl !== 'string' || !msg.dataUrl.startsWith('data:image/')) {
      return this.err(ws, '잘못된 이미지 형식');
    }
    if (msg.dataUrl.length > MAX_AVATAR_BYTES) {
      return this.err(ws, `이미지가 너무 큽니다 (최대 ${Math.floor(MAX_AVATAR_BYTES / 1024)}KB)`);
    }

    this.avatars[c] = msg.dataUrl;
    this.broadcast({ type: 'avatarUpdate', playerId: c, dataUrl: msg.dataUrl });
    this.persistAvatars();
  }

  private async onUpdateNickname(ws: WebSocket, msg: Extract<ClientMsg, { type: 'updateNickname' }>) {
    const c = this.cid(ws); if (!c) return;
    const p = this.state.players[c]; if (!p) return;
    if (this.state.phase !== 'LOBBY') return this.err(ws, '경매 중에는 닉네임 변경 불가');
    const trimmed = msg.nickname.trim().slice(0, 16);
    if (!trimmed) return;
    p.nickname = trimmed;
    this.broadcastState();
    await this.persist();
  }

  private async onUpdateConfig(ws: WebSocket, msg: Extract<ClientMsg, { type: 'updateConfig' }>) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 설정 변경 가능');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '경매 중에는 설정 불가');
    const c = msg.config;
    const cfg = this.state.config;
    if (c.teamCount != null) cfg.teamCount = clamp(Math.floor(c.teamCount), 2, 10);
    if (c.startingPoints != null) cfg.startingPoints = clamp(Math.floor(c.startingPoints), 0, 10_000_000);
    if (c.bidTimerSec != null) cfg.bidTimerSec = clamp(Math.floor(c.bidTimerSec), 3, 120);
    if (c.minBidIncrement != null) cfg.minBidIncrement = clamp(Math.floor(c.minBidIncrement), 1, 1_000_000);
    if (cfg.captainIds.length > cfg.teamCount) {
      cfg.captainIds = cfg.captainIds.slice(0, cfg.teamCount);
    }
    this.state.readyIds = [];
    this.broadcastState();
    await this.persist();
  }

  private async onToggleCaptain(ws: WebSocket, msg: Extract<ClientMsg, { type: 'toggleCaptain' }>) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 팀장 지정 가능');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '경매 중에는 변경 불가');
    if (!this.state.players[msg.playerId]) return;
    const ids = this.state.config.captainIds;
    const i = ids.indexOf(msg.playerId);
    if (i === -1) {
      if (ids.length >= this.state.config.teamCount) {
        return this.err(ws, '이미 팀 개수만큼 팀장이 지정되었습니다');
      }
      ids.push(msg.playerId);
      // captain can't be in a group
      this.removeFromGroups(msg.playerId);
    } else {
      ids.splice(i, 1);
    }
    this.state.readyIds = [];
    this.broadcastState();
    await this.persist();
  }

  private async onCreateGroup(ws: WebSocket, msg: Extract<ClientMsg, { type: 'createGroup' }>) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 그룹 설정 가능');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '경매 중에는 변경 불가');
    const ids = msg.playerIds || [];
    const unique = Array.from(new Set(ids));
    if (unique.length < MIN_GROUP_SIZE || unique.length > MAX_GROUP_SIZE) {
      return this.err(ws, `그룹은 ${MIN_GROUP_SIZE}~${MAX_GROUP_SIZE}명이어야 합니다`);
    }
    const captainSet = new Set(this.state.config.captainIds);
    for (const pid of unique) {
      if (!this.state.players[pid]) return this.err(ws, '존재하지 않는 플레이어');
      if (captainSet.has(pid)) return this.err(ws, '팀장은 그룹에 포함될 수 없습니다');
      if (this.groupOf(pid)) return this.err(ws, '이미 다른 그룹에 속한 플레이어가 있습니다');
    }
    this.state.config.groups.push({ id: rid('grp'), playerIds: unique });
    this.state.readyIds = [];
    this.broadcastState();
    await this.persist();
  }

  private async onDeleteGroup(ws: WebSocket, msg: Extract<ClientMsg, { type: 'deleteGroup' }>) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 그룹 변경 가능');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '경매 중에는 변경 불가');
    const groups = this.state.config.groups;
    const i = groups.findIndex((g) => g.id === msg.groupId);
    if (i === -1) return;
    groups.splice(i, 1);
    this.state.readyIds = [];
    this.broadcastState();
    await this.persist();
  }

  private async onSetReady(ws: WebSocket, msg: Extract<ClientMsg, { type: 'setReady' }>) {
    const c = this.cid(ws); if (!c) return;
    if (this.state.phase !== 'LOBBY') return;
    const i = this.state.readyIds.indexOf(c);
    if (msg.ready && i === -1) this.state.readyIds.push(c);
    if (!msg.ready && i !== -1) this.state.readyIds.splice(i, 1);
    this.broadcastState();
    await this.persist();
  }

  private async onStartAuction(ws: WebSocket) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 시작 가능');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '이미 진행 중');

    const { config, players, readyIds } = this.state;
    const ids = Object.keys(players);
    if (ids.length < config.teamCount + 1) return this.err(ws, '인원이 부족합니다 (팀장 + 매물 최소 1명)');
    if (config.captainIds.length !== config.teamCount) {
      return this.err(ws, `팀장이 ${config.captainIds.length}/${config.teamCount}명만 지정됨`);
    }
    if (readyIds.length !== ids.length) return this.err(ws, '모든 참가자가 준비되어야 합니다');
    for (const cid of config.captainIds) if (!players[cid]) return this.err(ws, '잘못된 팀장 ID');

    this.state.teams = {};
    for (const cid of config.captainIds) {
      this.state.teams[cid] = {
        captainId: cid,
        memberIds: [],
        remainingPoints: config.startingPoints,
      };
    }

    // Build lots: each group → 1 lot, each ungrouped non-captain → 1 solo lot
    const captainSet = new Set(config.captainIds);
    const groupedIds = new Set<string>();
    const lots: Lot[] = [];
    for (const g of config.groups) {
      // only include valid groups (members exist, not captains)
      const valid = g.playerIds.filter((pid) => players[pid] && !captainSet.has(pid));
      if (valid.length >= MIN_GROUP_SIZE) {
        lots.push({ id: rid('lot'), playerIds: valid });
        for (const pid of valid) groupedIds.add(pid);
      }
    }
    for (const pid of ids) {
      if (captainSet.has(pid) || groupedIds.has(pid)) continue;
      lots.push({ id: rid('lot'), playerIds: [pid] });
    }
    shuffle(lots);

    this.state.auction = {
      queue: lots,
      unsoldQueue: [],
      current: null,
      history: [],
      round: 1,
    };

    this.state.phase = 'AUCTION';
    this.emit({ kind: 'phaseChanged', phase: 'AUCTION' });
    this.advance();
    this.broadcastState();
    await this.persist();
  }

  private anyCaptainCanBid(): boolean {
    const min = this.state.config.minBidIncrement;
    return Object.values(this.state.teams).some((t) => t.remainingPoints >= min);
  }

  private advance() {
    const a = this.state.auction; if (!a) return;

    if (a.queue.length === 0 && a.unsoldQueue.length > 0) {
      a.queue = a.unsoldQueue;
      a.unsoldQueue = [];
      shuffle(a.queue);
      a.round += 1;
      this.emit({ kind: 'newRound', round: a.round, remaining: a.queue.length });
      if (!this.anyCaptainCanBid()) {
        this.autoDistribute();
        this.endAuction();
        return;
      }
    }

    if (a.queue.length === 0) {
      this.endAuction();
      return;
    }

    const lot = a.queue.shift()!;
    const endsAt = Date.now() + this.state.config.bidTimerSec * 1000;
    a.current = { lot, currentBid: 0, currentBidderId: null, endsAt };
    this.ctx.storage.setAlarm(endsAt);
  }

  private async onBid(ws: WebSocket, msg: Extract<ClientMsg, { type: 'bid' }>) {
    const c = this.cid(ws); if (!c) return;
    if (this.state.phase !== 'AUCTION') return this.err(ws, '경매가 진행 중이 아닙니다');
    const a = this.state.auction;
    if (!a || !a.current) return this.err(ws, '입찰 가능한 매물이 없습니다');
    const team = this.state.teams[c];
    if (!team) return this.err(ws, '팀장만 입찰할 수 있습니다');

    const amount = Math.floor(msg.amount);
    const min = this.state.config.minBidIncrement;
    const minAllowed = a.current.currentBid === 0 ? min : a.current.currentBid + min;

    if (!Number.isFinite(amount) || amount < minAllowed) {
      return this.err(ws, `최소 ${minAllowed} 이상으로 입찰해야 합니다`);
    }
    if (amount > team.remainingPoints) return this.err(ws, '포인트가 부족합니다');

    a.current.currentBid = amount;
    a.current.currentBidderId = c;

    a.current.endsAt = Date.now() + this.state.config.bidTimerSec * 1000;
    this.ctx.storage.setAlarm(a.current.endsAt);
    this.broadcastState();
    await this.persist();
  }

  private autoDistribute() {
    const a = this.state.auction; if (!a) return;
    const remaining = [...a.queue, ...a.unsoldQueue];
    shuffle(remaining);
    a.queue = [];
    a.unsoldQueue = [];

    for (const lot of remaining) {
      const teams = Object.values(this.state.teams);
      const minSize = Math.min(...teams.map((t) => t.memberIds.length));
      const candidates = teams.filter((t) => t.memberIds.length === minSize);
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      for (const pid of lot.playerIds) chosen.memberIds.push(pid);
      a.history.push({ lot, winnerId: chosen.captainId, price: 0, auto: true });
      this.emit({ kind: 'autoAssigned', lot, teamCaptainId: chosen.captainId });
    }
  }

  private endAuction() {
    if (this.state.auction) this.state.auction.current = null;
    this.state.phase = 'RESULT';
    this.emit({ kind: 'phaseChanged', phase: 'RESULT' });
  }

  private async onKick(ws: WebSocket, msg: Extract<ClientMsg, { type: 'kick' }>) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 강퇴할 수 있습니다');
    if (this.state.phase !== 'LOBBY') return this.err(ws, '대기실에서만 강퇴 가능');
    const targetId = msg.playerId;
    if (!targetId || !this.state.players[targetId]) return;
    if (targetId === this.state.hostId) return this.err(ws, '호스트 자신은 강퇴할 수 없습니다');

    this.bannedIds.add(targetId);

    for (const other of this.ctx.getWebSockets()) {
      const att = this.attOf(other);
      if (att?.clientId === targetId) {
        this.send(other, { type: 'kicked', reason: '호스트에 의해 강퇴되었습니다' });
        try { other.close(); } catch { /* ignore */ }
      }
    }

    delete this.state.players[targetId];
    this.state.readyIds = this.state.readyIds.filter((id) => id !== targetId);
    this.state.config.captainIds = this.state.config.captainIds.filter((id) => id !== targetId);
    this.removeFromGroups(targetId);

    if (this.avatars[targetId]) {
      delete this.avatars[targetId];
      this.broadcast({ type: 'avatarUpdate', playerId: targetId, dataUrl: null });
      await this.persistAvatars();
    }

    await this.persistBanned();
    this.broadcastState();
    await this.persist();
  }

  private async onResetRoom(ws: WebSocket) {
    if (!this.isHost(ws)) return this.err(ws, '호스트만 초기화 가능');
    const players = this.state.players;
    const hostId = this.state.hostId;
    this.state = initialState();
    this.state.players = players;
    this.state.hostId = hostId;
    this.emit({ kind: 'phaseChanged', phase: 'LOBBY' });
    this.broadcastState();
    await this.persist();
  }
}

// Worker entry: route /parties/main/* to DO, otherwise let assets binding serve
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/parties\/main\/([^/?]+)/);
    if (m) {
      const roomCode = decodeURIComponent(m[1]);
      const id = env.AUCTION_ROOM.idFromName(roomCode);
      const stub = env.AUCTION_ROOM.get(id);
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
