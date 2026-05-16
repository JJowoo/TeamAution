import PartySocket from 'partysocket';
import type { ClientMsg, ServerMsg, AuctionEvent } from '../../types';
import { useStore } from '../store';
import { getClientId } from './id';

const HOST = import.meta.env.DEV ? 'localhost:1999' : window.location.host;

let socket: PartySocket | null = null;
let visibilityHooked = false;

function hookVisibilityOnce() {
  if (visibilityHooked) return;
  visibilityHooked = true;
  const onWake = () => {
    if (document.visibilityState !== 'visible') return;
    const { connected, roomCode } = useStore.getState();
    if (roomCode && !connected) reconnect();
  };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('focus', onWake);
  window.addEventListener('online', onWake);
}

export function connect(roomCode: string, nickname: string) {
  if (socket) socket.close();
  const code = roomCode.toUpperCase();
  socket = new PartySocket({
    host: HOST,
    room: code,
    maxRetries: Infinity,
    minReconnectionDelay: 500,
    maxReconnectionDelay: 5000,
  });
  hookVisibilityOnce();

  const store = useStore.getState();
  store.setRoomCode(code);
  store.setRoomState(null);
  store.setAvatars({});

  socket.addEventListener('open', () => {
    useStore.getState().setConnected(true);
    send({ type: 'hello', clientId: getClientId(), nickname });
  });
  socket.addEventListener('close', () => useStore.getState().setConnected(false));
  socket.addEventListener('message', (e: MessageEvent<string>) => {
    let msg: ServerMsg;
    try { msg = JSON.parse(e.data); } catch { return; }
    handle(msg);
  });
}

function handle(msg: ServerMsg) {
  const s = useStore.getState();
  switch (msg.type) {
    case 'youId': s.setMyId(msg.id); break;
    case 'state': s.setRoomState(msg.state); break;
    case 'event': handleEvent(msg.event); break;
    case 'avatars': s.setAvatars(msg.data); break;
    case 'avatarUpdate': s.setAvatar(msg.playerId, msg.dataUrl); break;
    case 'kicked':
      s.addToast(msg.reason || '강퇴되었습니다', 'error');
      disconnect();
      s.setRoomState(null);
      s.setRoomCode(null);
      s.setConnected(false);
      window.history.replaceState({}, '', window.location.pathname);
      window.dispatchEvent(new PopStateEvent('popstate'));
      break;
    case 'error': s.addToast(msg.message, 'error'); break;
  }
}

function handleEvent(e: AuctionEvent) {
  const s = useStore.getState();
  const players = s.state?.players ?? {};
  const name = (id: string) => players[id]?.nickname ?? id.slice(0, 4);
  const lotNames = (lot: { playerIds: string[] }) => lot.playerIds.map(name).join(' + ');
  switch (e.kind) {
    case 'sold':
      s.addToast(`낙찰: ${lotNames(e.lot)} → ${name(e.winnerId)} (${e.price.toLocaleString()})`);
      break;
    case 'passed':
      s.addToast(`유찰: ${lotNames(e.lot)}`);
      break;
    case 'autoAssigned':
      s.addToast(`자동 분배: ${lotNames(e.lot)} → ${name(e.teamCaptainId)}`);
      break;
    case 'newRound':
      s.addToast(`라운드 ${e.round} (남은 매물 ${e.remaining})`);
      break;
    case 'phaseChanged':
      // visible via state change
      break;
  }
}

export function send(msg: ClientMsg) {
  socket?.send(JSON.stringify(msg));
}

export function reconnect() {
  if (!socket) return;
  // partysocket exposes a reconnect() method that closes and re-opens
  const s = socket as unknown as { reconnect?: () => void };
  if (typeof s.reconnect === 'function') {
    s.reconnect();
  } else {
    socket.close();
  }
}

export function disconnect() {
  socket?.close();
  socket = null;
}
