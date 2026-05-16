const CID_KEY = 'auction-client-id';
const NICK_KEY = 'auction-nickname';

function rand(): string {
  return Math.random().toString(36).slice(2, 12);
}

export function getClientId(): string {
  let id = localStorage.getItem(CID_KEY);
  if (!id) {
    id = rand();
    localStorage.setItem(CID_KEY, id);
  }
  return id;
}

export function getNickname(): string {
  return localStorage.getItem(NICK_KEY) ?? '';
}

export function setNickname(n: string) {
  localStorage.setItem(NICK_KEY, n);
}

const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function genRoomCode(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)];
  return s;
}
