import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { send } from '../lib/ws';
import { processImageFile } from '../lib/image';
import Avatar from '../components/Avatar';

const MIN_GROUP = 2;
const MAX_GROUP = 3;

export default function Lobby() {
  const state = useStore((s) => s.state)!;
  const myId = useStore((s) => s.myId);
  const roomCode = useStore((s) => s.roomCode);
  const avatars = useStore((s) => s.avatars);
  const addToast = useStore((s) => s.addToast);

  const me = state.players[myId];
  const isHost = state.hostId === myId;
  const players = Object.values(state.players);
  const allReady = state.readyIds.length === players.length && players.length > 0;
  const captainsOk = state.config.captainIds.length === state.config.teamCount;
  const enoughPlayers = players.length >= state.config.teamCount + 1;
  const canStart = isHost && allReady && captainsOk && enoughPlayers;
  const myReady = state.readyIds.includes(myId);

  const [nick, setNick] = useState(me?.nickname ?? '');
  useEffect(() => { if (me) setNick(me.nickname); }, [me?.nickname]);

  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const myAvatar = avatars[myId];

  const onPickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await processImageFile(file);
      send({ type: 'setAvatar', dataUrl });
    } catch (err) {
      addToast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const captainSet = useMemo(() => new Set(state.config.captainIds), [state.config.captainIds]);
  const groupOf = useMemo(() => {
    const m = new Map<string, string>();
    state.config.groups.forEach((g) => g.playerIds.forEach((pid) => m.set(pid, g.id)));
    return m;
  }, [state.config.groups]);

  // Group selection state (host only, when creating a new group)
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const cancelSelection = () => { setSelecting(false); setSelected(new Set()); };
  const toggleSelected = (pid: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else if (next.size < MAX_GROUP) next.add(pid);
      return next;
    });
  };
  const confirmGroup = () => {
    if (selected.size < MIN_GROUP) {
      addToast(`최소 ${MIN_GROUP}명을 선택하세요`, 'error');
      return;
    }
    send({ type: 'createGroup', playerIds: [...selected] });
    cancelSelection();
  };

  const eligibleForGroup = (pid: string) => !captainSet.has(pid) && !groupOf.has(pid);

  return (
    <div className="container">
      <header>
        <div>
          <h2>대기실</h2>
          <p className="muted">
            방 코드: <span className="code">{roomCode}</span> · {players.length}명 입장
          </p>
        </div>
        <button onClick={() => navigator.clipboard.writeText(window.location.href)}>
          링크 복사
        </button>
      </header>

      <section className="card">
        <h3>내 정보</h3>
        <div className="me-grid">
          <div className="me-avatar">
            <Avatar playerId={myId} name={me?.nickname ?? ''} src={myAvatar} size={88} />
            <input
              type="file"
              accept="image/*"
              ref={fileRef}
              onChange={onPickFile}
              style={{ display: 'none' }}
            />
            <div className="row" style={{ marginTop: 8, justifyContent: 'center' }}>
              <button
                className="small"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                {uploading ? '처리 중...' : myAvatar ? '이미지 변경' : '이미지 업로드'}
              </button>
              {myAvatar && (
                <button
                  className="small danger"
                  onClick={() => send({ type: 'setAvatar', dataUrl: null })}
                >
                  제거
                </button>
              )}
            </div>
          </div>
          <div className="me-fields">
            <label>닉네임</label>
            <div className="row">
              <input
                value={nick}
                onChange={(e) => setNick(e.target.value)}
                maxLength={16}
                placeholder="닉네임"
              />
              <button
                onClick={() => {
                  const n = nick.trim();
                  if (n && n !== me?.nickname) send({ type: 'updateNickname', nickname: n });
                }}
              >
                저장
              </button>
            </div>
            <p className="muted small" style={{ marginTop: 8 }}>
              이미지는 정사각형으로 자동 크롭/리사이즈됩니다 (256×256 WebP). 미업로드 시 닉네임 첫글자로 표시됩니다.
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <h3>설정 {!isHost && <span className="muted small">(호스트만 변경 가능)</span>}</h3>
        <div className="grid2">
          <NumberInput
            label="팀 개수"
            value={state.config.teamCount}
            min={2} max={10}
            disabled={!isHost}
            onChange={(v) => send({ type: 'updateConfig', config: { teamCount: v } })}
          />
          <NumberInput
            label="시작 포인트"
            value={state.config.startingPoints}
            min={0} max={10_000_000} step={1000}
            disabled={!isHost}
            onChange={(v) => send({ type: 'updateConfig', config: { startingPoints: v } })}
          />
          <NumberInput
            label="입찰 타이머 (초)"
            value={state.config.bidTimerSec}
            min={3} max={120}
            disabled={!isHost}
            onChange={(v) => send({ type: 'updateConfig', config: { bidTimerSec: v } })}
          />
          <NumberInput
            label="최소 입찰 단위"
            value={state.config.minBidIncrement}
            min={1} max={1_000_000} step={100}
            disabled={!isHost}
            onChange={(v) => send({ type: 'updateConfig', config: { minBidIncrement: v } })}
          />
        </div>
      </section>

      <section className="card">
        <div className="row spread" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>
            그룹 (선택사항) {state.config.groups.length > 0 && `· ${state.config.groups.length}개`}
          </h3>
          {isHost && !selecting && (
            <button className="small" onClick={() => setSelecting(true)}>
              + 새 그룹 만들기
            </button>
          )}
          {isHost && selecting && (
            <div className="row" style={{ margin: 0 }}>
              <button className="small" onClick={cancelSelection}>취소</button>
              <button
                className="small primary"
                disabled={selected.size < MIN_GROUP}
                onClick={confirmGroup}
              >
                확정 ({selected.size}명)
              </button>
            </div>
          )}
        </div>
        {selecting && (
          <p className="muted small" style={{ marginBottom: 8 }}>
            아래 참가자 목록에서 묶을 {MIN_GROUP}~{MAX_GROUP}명을 체크해 주세요. 팀장과 이미 그룹에 속한 사람은 선택할 수 없습니다.
          </p>
        )}
        {state.config.groups.length === 0 ? (
          <p className="muted small">묶음 매물이 없습니다. 듀오/트리오로 같이 한 팀에 가야 하는 경우 그룹화하세요.</p>
        ) : (
          <ul className="group-list">
            {state.config.groups.map((g, i) => (
              <li key={g.id} className="group-item">
                <span className="badge group">묶음 {i + 1}</span>
                <div className="group-members">
                  {g.playerIds.map((pid) => {
                    const p = state.players[pid];
                    return (
                      <div key={pid} className="group-member">
                        <Avatar playerId={pid} name={p?.nickname ?? pid} src={avatars[pid]} size={28} />
                        <span>{p?.nickname ?? '?'}</span>
                      </div>
                    );
                  })}
                </div>
                {isHost && (
                  <button
                    className="small danger"
                    onClick={() => send({ type: 'deleteGroup', groupId: g.id })}
                  >
                    해제
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>
          참가자 ({players.length}) — 팀장 {state.config.captainIds.length}/{state.config.teamCount}
        </h3>
        <ul className="player-list">
          {players.map((p) => {
            const isCap = captainSet.has(p.id);
            const ready = state.readyIds.includes(p.id);
            const grpId = groupOf.get(p.id);
            const grpIdx = grpId ? state.config.groups.findIndex((g) => g.id === grpId) : -1;
            const eligible = eligibleForGroup(p.id);
            const isChecked = selected.has(p.id);
            return (
              <li key={p.id} className={`player ${!p.connected ? 'offline' : ''}`}>
                <div className="player-info">
                  {selecting && (
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={!eligible && !isChecked}
                      onChange={() => toggleSelected(p.id)}
                      title={!eligible ? '팀장 또는 이미 그룹에 속한 플레이어' : ''}
                    />
                  )}
                  {!selecting && (
                    <span className={`status ${ready ? 'ready' : ''}`}>{ready ? '✓' : '·'}</span>
                  )}
                  <Avatar playerId={p.id} name={p.nickname} src={avatars[p.id]} size={32} />
                  <span className="name">{p.nickname}</span>
                  {p.id === state.hostId && <span className="badge host">HOST</span>}
                  {isCap && <span className="badge cap">팀장</span>}
                  {grpIdx >= 0 && <span className="badge group">묶음 {grpIdx + 1}</span>}
                  {!p.connected && <span className="badge offline">offline</span>}
                </div>
                {isHost && !selecting && (
                  <div className="player-actions">
                    <button
                      className={isCap ? 'small danger' : 'small'}
                      onClick={() => send({ type: 'toggleCaptain', playerId: p.id })}
                    >
                      {isCap ? '팀장 해제' : '팀장 지정'}
                    </button>
                    {p.id !== myId && (
                      <button
                        className="small danger"
                        onClick={() => {
                          if (confirm(`${p.nickname}님을 강퇴하시겠습니까?`)) {
                            send({ type: 'kick', playerId: p.id });
                          }
                        }}
                      >
                        강퇴
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <div className="row spread">
          <button
            className={myReady ? 'success' : 'primary'}
            onClick={() => send({ type: 'setReady', ready: !myReady })}
          >
            {myReady ? '✓ 준비 완료 (취소)' : '준비'}
          </button>
          {isHost && (
            <button
              className="primary"
              disabled={!canStart}
              onClick={() => send({ type: 'startAuction' })}
            >
              경매 시작
            </button>
          )}
        </div>
        {isHost && !canStart && (
          <p className="muted small" style={{ marginTop: 8 }}>
            {!enoughPlayers && `· 인원 부족 (최소 ${state.config.teamCount + 1}명) `}
            {!captainsOk && `· 팀장 ${state.config.captainIds.length}/${state.config.teamCount} `}
            {!allReady && `· 모든 참가자가 준비해야 합니다`}
          </p>
        )}
      </section>
    </div>
  );
}

function NumberInput({
  label, value, min, max, step = 1, disabled, onChange,
}: {
  label: string; value: number; min: number; max: number; step?: number;
  disabled?: boolean; onChange: (v: number) => void;
}) {
  return (
    <label className="num">
      <span>{label}</span>
      <input
        type="number" value={value} min={min} max={max} step={step}
        disabled={disabled}
        onChange={(e) => {
          const v = parseInt(e.target.value, 10);
          if (Number.isFinite(v)) onChange(v);
        }}
      />
    </label>
  );
}
