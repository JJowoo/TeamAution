import { useEffect, useState } from 'react';
import Home from './pages/Home';
import Lobby from './pages/Lobby';
import Auction from './pages/Auction';
import Result from './pages/Result';
import Toasts from './components/Toasts';
import { useStore } from './store';
import { connect, reconnect } from './lib/ws';
import { getNickname } from './lib/id';
import { unlockAudio } from './lib/sound';

function readRoomFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room');
  return code ? code.toUpperCase() : null;
}

export default function App() {
  const [route, setRoute] = useState<'home' | 'room'>(
    readRoomFromUrl() ? 'room' : 'home'
  );
  const state = useStore((s) => s.state);
  const connected = useStore((s) => s.connected);
  const roomCode = useStore((s) => s.roomCode);

  useEffect(() => {
    const onPop = () => setRoute(readRoomFromUrl() ? 'room' : 'home');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
    document.addEventListener('pointerdown', unlock);
    document.addEventListener('keydown', unlock);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (route !== 'room') return;
    const code = readRoomFromUrl();
    if (!code) return;
    const nick = getNickname();
    if (!nick) {
      // No nickname yet → bounce to home (which preserves URL via back button)
      setRoute('home');
      return;
    }
    connect(code, nick);
  }, [route]);

  if (route === 'home') {
    return (
      <>
        <Home
          initialCode={readRoomFromUrl() ?? ''}
          onEnter={(code) => {
            window.history.pushState({}, '', `?room=${code.toUpperCase()}`);
            setRoute('room');
          }}
        />
        <Toasts />
      </>
    );
  }

  if (!connected || !state) {
    return (
      <>
        <div className="centered">
          <div className="card" style={{ maxWidth: 360, textAlign: 'center' }}>
            <p>연결 중...</p>
            <p className="muted small">방: {roomCode}</p>
            <button className="primary small" style={{ marginTop: 12 }} onClick={reconnect}>
              다시 연결
            </button>
          </div>
        </div>
        <Toasts />
      </>
    );
  }

  let page;
  if (state.phase === 'LOBBY') page = <Lobby />;
  else if (state.phase === 'AUCTION') page = <Auction />;
  else page = <Result />;

  return (
    <>
      {page}
      <Toasts />
    </>
  );
}
