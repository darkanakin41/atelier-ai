export function JetBrainsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="jb-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FF318C" />
          <stop offset="50%" stopColor="#7C59F4" />
          <stop offset="100%" stopColor="#087CFA" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#111" />
      <polygon points="12,4.5 19.5,12 12,19.5 4.5,12" fill="url(#jb-gradient)" />
    </svg>
  );
}
