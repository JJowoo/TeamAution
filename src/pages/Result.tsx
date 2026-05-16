import { useStore } from '../store';
import { send } from '../lib/ws';
import Avatar from '../components/Avatar';

export default function Result() {
  const state = useStore((s) => s.state)!;
  const myId = useStore((s) => s.myId);
  const avatars = useStore((s) => s.avatars);
  const isHost = state.hostId === myId;

  const teams = Object.values(state.teams);
  const history = state.auction?.history ?? [];

  return (
    <div className="container">
      <header>
        <h2>🏆 경매 결과</h2>
      </header>
      <section className="teams">
        {teams.map((t) => {
          const cap = state.players[t.captainId];
          const isMine = t.captainId === myId;
          const lots = history.filter((h) => h.winnerId === t.captainId);
          return (
            <div key={t.captainId} className={`card team ${isMine ? 'mine' : ''}`}>
              <div className="team-head">
                <div className="team-head-cap">
                  <Avatar
                    playerId={t.captainId}
                    name={cap?.nickname ?? ''}
                    src={avatars[t.captainId]}
                    size={36}
                  />
                  <strong>{cap?.nickname ?? '?'} 팀</strong>
                </div>
                <span className="points">잔여 {t.remainingPoints.toLocaleString()} P</span>
              </div>
              <ul>
                <li className="member-row">
                  <Avatar
                    playerId={t.captainId}
                    name={cap?.nickname ?? ''}
                    src={avatars[t.captainId]}
                    size={28}
                  />
                  <span><strong>{cap?.nickname}</strong></span>
                  <span className="badge cap" style={{ marginLeft: 'auto' }}>팀장</span>
                </li>
                {lots.map((h, i) => {
                  const isGroup = h.lot.playerIds.length > 1;
                  return (
                    <li key={i} className={isGroup ? 'lot-row group' : 'member-row'}>
                      <div className="lot-row-members">
                        {h.lot.playerIds.map((pid) => (
                          <div key={pid} className="member-row" style={{ marginBottom: 4 }}>
                            <Avatar
                              playerId={pid}
                              name={state.players[pid]?.nickname ?? pid}
                              src={avatars[pid]}
                              size={28}
                            />
                            <span>{state.players[pid]?.nickname ?? pid}</span>
                          </div>
                        ))}
                      </div>
                      <span className="muted small" style={{ marginLeft: 'auto', textAlign: 'right' }}>
                        {isGroup && <div><span className="badge group">묶음 {h.lot.playerIds.length}인</span></div>}
                        {h.price > 0 && <div>{h.price.toLocaleString()}P</div>}
                        {h.auto && <div>[자동]</div>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>
      {isHost && (
        <section className="card">
          <button className="primary" onClick={() => send({ type: 'resetRoom' })}>
            대기실로 돌아가기
          </button>
        </section>
      )}
    </div>
  );
}
