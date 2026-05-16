type Props = {
  playerId: string;
  name: string;
  src?: string | null;
  size?: number;
};

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

export default function Avatar({ playerId, name, src, size = 40 }: Props) {
  const dim = { width: size, height: size };
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className="avatar"
        style={dim}
      />
    );
  }
  const initials = (name || '?').trim().slice(0, 2).toUpperCase();
  const bg = `hsl(${hashHue(playerId)}, 45%, 38%)`;
  return (
    <div
      className="avatar default"
      style={{ ...dim, background: bg, fontSize: Math.max(11, size * 0.4) }}
      aria-label={name}
    >
      {initials}
    </div>
  );
}
