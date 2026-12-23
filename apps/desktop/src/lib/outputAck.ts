// Rust stops reading a session's output while its pane is too far behind (see
// commands/pty_output.rs). Below its low watermark, so a pane that has parsed
// everything never leaves the session paused.
export const ACK_EVERY_BYTES = 64 * 1024;

// xterm parses from timers, which a hidden window runs once a second or less, so a
// hidden pane may fall this far behind before the program is slowed down to them.
// xterm discards output once 50 MB wait: the rest is for a replay and what is on its way.
export const HIDDEN_BACKLOG_BYTES = 32 * 1024 * 1024;

export type ReportOutput = (received: number, parsed: number) => void;

// Counts one channel's output and reports the totals. Only what the channel
// delivers counts, so replayed scrollback does not.
export function createOutputAck(report: ReportOutput) {
  let received = 0;
  let parsed = 0;
  let reported = 0;

  const update = (asked: boolean) => {
    const settled = document.hidden ? Math.min(received, parsed + HIDDEN_BACKLOG_BYTES) : parsed;
    if (!asked && settled - reported < ACK_EVERY_BYTES) return;
    reported = Math.max(reported, settled);
    report(received, reported);
  };

  return {
    // An empty message asks for the totals.
    onReceived(bytes: number) {
      received += bytes;
      update(bytes === 0);
    },
    onParsed(bytes: number) {
      parsed += bytes;
      update(false);
    },
  };
}
