import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { send } from '../lib/ws';
import { beep, isMuted, setMuted, unlockAudio } from '../lib/sound';
import Avatar from '../components/Avatar';

export default function Auction() {
  const state = useStore((s) => s.state)!;
  const myId = useStore((s) => s.myId);
  const avatars = useStore((s) => s.avatars);
  const a = state.auction;

  const myTeam = state.teams[myId];
  const isCaptain = !!myTeam;

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(i);
  }, []);

  const [muted, setMutedState] = useState(isMuted());
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
    if (!next) unlockAudio();
  };

  // Countdown beeps for last 5 seconds — track which seconds we've already beeped per-lot
  const beepedRef = useRef<Set<number>>(new Set());
  const lastEndsAtRef = useRef<number | null>(null);

  if (!a) return <div className="container"><p>경매 데이터 없음</p></div>;

  const item = a.current;
  const remainingMs = item ? Math.max(0, item.endsAt - now) : 0;
  const remainingSec = (remainingMs / 1000).toFixed(1);
  const lowTime = remainingMs < 5000;

  // Reset beep tracking when item or timer changes (new lot or bid extends timer)
  if (item && item.endsAt !== lastEndsAtRef.current) {
    lastEndsAtRef.current = item.endsAt;
    beepedRef.current = new Set();
  }
  // Beep on each second crossing in 5..1
  if (item && remainingMs > 0) {
    const sec = Math.ceil(remainingMs / 1000);
    if (sec >= 1 && sec <= 5 && !beepedRef.current.has(sec)) {
      beepedRef.current.add(sec);
      if (sec === 1) beep(1200, 220, 0.22);
      else beep(800, 70, 0.18);
    }
  }

  const minBid = item
    ? (item.currentBid === 0
        ? state.config.minBidIncrement
        : item.currentBid + state.config.minBidIncrement)
    : 0;

  const lotPlayers = item ? item.lot.playerIds.map((pid) => state.players[pid]).filter(Boolean) : [];
  const isGroup = item ? item.lot.playerIds.length > 1 : false;
  const currentBidder = item?.currentBidderId ? state.players[item.currentBidderId] : null;

  const teams = Object.values(state.teams);

  return (
    <div className="container">
      <header>
        <div>
          <h2>경매 진행 중 — Round {a.round}</h2>
          <p className="muted">남은 매물 {a.queue.length} · 유찰 대기 {a.unsoldQueue.length}</p>
        </div>
        <button
          className="small"
          onClick={toggleMute}
          title={muted ? '소리 켜기' : '소리 끄기'}
          style={{ fontSize: 18 }}
        >
          {muted ? '🔕' : '🔔'}
        </button>
      </header>

      <section className="card center">
        {item && lotPlayers.length > 0 ? (
          <>
            <div className="muted">
              현재 매물 {isGroup && <span className="badge group">묶음 {lotPlayers.length}인</span>}
            </div>
            <div className="lot-players">
              {lotPlayers.map((p) => (
                <div key={p.id} className="lot-player">
                  <Avatar
                    playerId={p.id}
                    name={p.nickname}
                    src={avatars[p.id]}
                    size={isGroup ? 110 : 160}
                  />
                  <div className={isGroup ? 'lot-name' : 'big lot-name'}>{p.nickname}</div>
                </div>
              ))}
            </div>
            <div className={`timer ${lowTime ? 'low' : ''}`}>{remainingSec}s</div>
            <div className="bid">
              현재가: <strong>{item.currentBid.toLocaleString()}</strong>
              {currentBidder && (
                <span className="bidder">
                  <span className="muted"> · by</span>
                  <Avatar
                    playerId={currentBidder.id}
                    name={currentBidder.nickname}
                    src={avatars[currentBidder.id]}
                    size={20}
                  />
                  <span>{currentBidder.nickname}</span>
                </span>
              )}
              {!currentBidder && <> · <span className="muted">(아직 입찰 없음)</span></>}
            </div>
            {isCaptain && <BidPanel min={minBid} max={myTeam.remainingPoints} />}
            {!isCaptain && <p className="muted">관전 중 (팀장만 입찰 가능)</p>}
          </>
        ) : (
          <p>다음 매물 준비 중...</p>
        )}
      </section>

      <section className="card">
        <h3>팀 현황</h3>
        <div className="teams">
          {teams.map((t) => {
            const captain = state.players[t.captainId];
            const isMine = t.captainId === myId;
            return (
              <div key={t.captainId} className={`team ${isMine ? 'mine' : ''}`}>
                <div className="team-head">
                  <div className="team-head-cap">
                    <Avatar
                      playerId={t.captainId}
                      name={captain?.nickname ?? ''}
                      src={avatars[t.captainId]}
                      size={28}
                    />
                    <strong>{captain?.nickname ?? '?'}</strong>
                  </div>
                  <span className="points">{t.remainingPoints.toLocaleString()} P</span>
                </div>
                <ul>
                  {t.memberIds.map((mid) => (
                    <li key={mid} className="member-row">
                      <Avatar
                        playerId={mid}
                        name={state.players[mid]?.nickname ?? mid}
                        src={avatars[mid]}
                        size={22}
                      />
                      <span>{state.players[mid]?.nickname ?? mid}</span>
                    </li>
                  ))}
                  {t.memberIds.length === 0 && <li className="muted">(없음)</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {a.history.length > 0 && (
        <section className="card">
          <h3>입찰 기록</h3>
          <ul className="history">
            {[...a.history].reverse().map((h, i) => {
              const names = h.lot.playerIds
                .map((pid) => state.players[pid]?.nickname ?? pid)
                .join(' + ');
              return (
                <li key={i}>
                  <strong>{names}</strong>
                  {h.lot.playerIds.length > 1 && <span className="badge group" style={{ marginLeft: 4 }}>묶음</span>}
                  {' → '}
                  {h.winnerId ? state.players[h.winnerId]?.nickname : '유찰'}
                  {h.price > 0 && ` (${h.price.toLocaleString()})`}
                  {h.auto && <span className="badge" style={{ marginLeft: 6 }}>자동</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function BidPanel({ min, max }: { min: number; max: number }) {
  const [val, setVal] = useState(min);
  useEffect(() => { setVal(min); }, [min]);
  const disabled = min > max;

  const submit = (amount: number) => {
    if (amount < min || amount > max) return;
    send({ type: 'bid', amount });
  };

  return (
    <div className="bid-panel">
      <input
        type="number" value={val} min={min} max={max}
        onChange={(e) => setVal(parseInt(e.target.value, 10) || 0)}
      />
      <button className="primary" disabled={disabled || val > max} onClick={() => submit(val)}>
        입찰 ({val.toLocaleString()})
      </button>
      <div className="quick">
        <button disabled={disabled} onClick={() => submit(min)}>
          최소 ({min.toLocaleString()})
        </button>
        <button disabled={disabled || min + 1000 > max} onClick={() => submit(min + 1000)}>
          +1000
        </button>
        <button disabled={disabled || max < min} onClick={() => submit(max)}>
          올인 ({max.toLocaleString()})
        </button>
      </div>
      <p className="muted small">잔여 포인트: {max.toLocaleString()}</p>
      {disabled && <p className="muted small">포인트 부족 → 입찰 불가</p>}
    </div>
  );
}
