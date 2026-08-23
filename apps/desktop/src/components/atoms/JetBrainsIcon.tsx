import { useId } from "react";

export function JetBrainsIcon({ className }: { className?: string }) {
  // A workspace can render this icon in more than one place at once (the
  // toolbar button plus a file row's context menu) — a hardcoded id would
  // collide across those instances, so each render gets its own.
  const gradientId = useId();
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FF318C" />
          <stop offset="50%" stopColor="#7C59F4" />
          <stop offset="100%" stopColor="#087CFA" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#111" />
      <polygon points="12,4.5 19.5,12 12,19.5 4.5,12" fill={`url(#${gradientId})`} />
    </svg>
  );
}
