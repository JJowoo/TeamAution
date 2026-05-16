import { useState } from 'react';
import { genRoomCode, getNickname, setNickname } from '../lib/id';

type Props = {
  onEnter: (code: string) => void;
  initialCode?: string;
};

export default function Home({ onEnter, initialCode = '' }: Props) {
  const [nick, setNick] = useState(getNickname());
  const [code, setCode] = useState(initialCode);

  const enter = (roomCode: string) => {
    const trimmed = nick.trim();
    if (!trimmed) {
      alert('닉네임을 입력해주세요');
      return;
    }
    if (trimmed.length > 16) {
      alert('닉네임은 16자 이하로 해주세요');
      return;
    }
    setNickname(trimmed);
    onEnter(roomCode);
  };

  return (
    <div className="centered">
      <div className="card" style={{ maxWidth: 380 }}>
        <h1>🎯 Team Auction</h1>
        <p className="muted">롤 내전 팀 경매</p>

        <label>닉네임</label>
        <input
          value={nick}
          onChange={(e) => setNick(e.target.value)}
          placeholder="닉네임 입력"
          maxLength={16}
        />

        <hr />

        <button className="primary" style={{ width: '100%' }} onClick={() => enter(genRoomCode())}>
          새 방 만들기
        </button>

        <div style={{ display: 'flex', alignItems: 'center', margin: '16px 0' }}>
          <hr style={{ flex: 1, margin: 0 }} />
          <span className="muted small" style={{ padding: '0 12px' }}>또는</span>
          <hr style={{ flex: 1, margin: 0 }} />
        </div>

        <label>방 코드</label>
        <div className="row">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="예: ABCD"
            maxLength={6}
          />
          <button onClick={() => code.trim() && enter(code.trim())}>참가</button>
        </div>
      </div>
    </div>
  );
}
