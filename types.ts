export type Phase = 'LOBBY' | 'AUCTION' | 'RESULT';

export type Player = {
  id: string;
  nickname: string;
  connected: boolean;
};

export type Group = {
  id: string;
  playerIds: string[]; // 2-3 players
};

export type Lot = {
  id: string;
  playerIds: string[]; // 1 (solo) or 2-3 (group)
};

export type Config = {
  teamCount: number;
  startingPoints: number;
  bidTimerSec: number;
  minBidIncrement: number;
  captainIds: string[];
  groups: Group[];
};

export type Team = {
  captainId: string;
  memberIds: string[];
  remainingPoints: number;
};

export type CurrentItem = {
  lot: Lot;
  currentBid: number;
  currentBidderId: string | null;
  endsAt: number;
};

export type HistoryEntry = {
  lot: Lot;
  winnerId: string | null;
  price: number;
  auto?: boolean;
};

export type AuctionState = {
  queue: Lot[];
  unsoldQueue: Lot[];
  current: CurrentItem | null;
  history: HistoryEntry[];
  round: number;
};

export type RoomState = {
  version: 2;
  phase: Phase;
  hostId: string | null;
  players: Record<string, Player>;
  config: Config;
  readyIds: string[];
  teams: Record<string, Team>;
  auction: AuctionState | null;
};

export type ClientMsg =
  | { type: 'hello'; clientId: string; nickname: string }
  | { type: 'updateNickname'; nickname: string }
  | { type: 'setAvatar'; dataUrl: string | null }
  | { type: 'updateConfig'; config: Partial<Omit<Config, 'captainIds' | 'groups'>> }
  | { type: 'toggleCaptain'; playerId: string }
  | { type: 'createGroup'; playerIds: string[] }
  | { type: 'deleteGroup'; groupId: string }
  | { type: 'setReady'; ready: boolean }
  | { type: 'startAuction' }
  | { type: 'bid'; amount: number }
  | { type: 'kick'; playerId: string }
  | { type: 'resetRoom' };

export type AuctionEvent =
  | { kind: 'sold'; lot: Lot; winnerId: string; price: number }
  | { kind: 'passed'; lot: Lot }
  | { kind: 'autoAssigned'; lot: Lot; teamCaptainId: string }
  | { kind: 'newRound'; round: number; remaining: number }
  | { kind: 'phaseChanged'; phase: Phase };

export type ServerMsg =
  | { type: 'state'; state: RoomState }
  | { type: 'youId'; id: string }
  | { type: 'event'; event: AuctionEvent }
  | { type: 'avatars'; data: Record<string, string> }
  | { type: 'avatarUpdate'; playerId: string; dataUrl: string | null }
  | { type: 'kicked'; reason?: string }
  | { type: 'error'; message: string };

export const DEFAULT_CONFIG: Config = {
  teamCount: 2,
  startingPoints: 10000,
  bidTimerSec: 15,
  minBidIncrement: 500,
  captainIds: [],
  groups: [],
};

export const MAX_NICKNAME = 16;
export const MAX_AVATAR_BYTES = 64 * 1024;
export const MAX_GROUP_SIZE = 3;
export const MIN_GROUP_SIZE = 2;
export const STATE_VERSION = 2;
