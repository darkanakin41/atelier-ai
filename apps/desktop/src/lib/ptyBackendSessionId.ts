// Deterministically derives the backend's session UUID from a ptyId
// (`${session.sessionId}:${epoch}`) instead of generating a random one, so
// any caller that knows the ptyId — usePtySession.ts (registering the
// session), statusEventBackendPush.ts (forwarding local status events), and
// eventually the remote launch command builder, which needs the id BEFORE
// the PTY exists to embed it in the SSH launch script — can independently
// compute the same value with no shared registry or async round trip.
// Not cryptographically random: collision resistance comes from the 128 bits
// of hashed input, which is what a per-ptyId keyspace needs, not
// unpredictability.
function hash32(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 2654435761);
    h ^= h >>> 15;
  }
  return (h ^ (h >>> 16)) >>> 0;
}

function hex8(n: number): string {
  return n.toString(16).padStart(8, "0");
}

export function derivePtyBackendSessionId(ptyId: string): string {
  const hex =
    hex8(hash32(ptyId, 0x9e3779b9)) +
    hex8(hash32(`${ptyId}#1`, 0x85ebca6b)) +
    hex8(hash32(`${ptyId}#2`, 0xc2b2ae35)) +
    hex8(hash32(`${ptyId}#3`, 0x27d4eb2f));
  const variantNibble = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variantNibble}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
