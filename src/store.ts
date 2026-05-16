import { create } from 'zustand';
import type { RoomState } from '../types';

type Toast = { id: number; text: string; kind: 'info' | 'error' };

type Store = {
  roomCode: string | null;
  myId: string;
  connected: boolean;
  state: RoomState | null;
  avatars: Record<string, string>;
  toasts: Toast[];
  setRoomCode(code: string | null): void;
  setMyId(id: string): void;
  setConnected(b: boolean): void;
  setRoomState(s: RoomState | null): void;
  setAvatars(a: Record<string, string>): void;
  setAvatar(playerId: string, dataUrl: string | null): void;
  addToast(text: string, kind?: 'info' | 'error'): void;
};

let toastSeq = 0;

export const useStore = create<Store>((set) => ({
  roomCode: null,
  myId: '',
  connected: false,
  state: null,
  avatars: {},
  toasts: [],
  setRoomCode: (c) => set({ roomCode: c }),
  setMyId: (id) => set({ myId: id }),
  setConnected: (b) => set({ connected: b }),
  setRoomState: (s) => set({ state: s }),
  setAvatars: (a) => set({ avatars: a }),
  setAvatar: (playerId, dataUrl) =>
    set((s) => {
      const next = { ...s.avatars };
      if (dataUrl) next[playerId] = dataUrl;
      else delete next[playerId];
      return { avatars: next };
    }),
  addToast: (text, kind = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    setTimeout(
      () => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
      3500
    );
  },
}));
