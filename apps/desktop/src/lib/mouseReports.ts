// SGR mouse reports (`CSI < Cb ; Px ; Py M`) fire on every pixel of mouse
// movement when a TUI enables any-motion tracking (mode 1003) for scroll/click
// support. Over a laggy remote/SSH pipe that flood can outrun the remote app's
// input parser and leak fragments into its visible input line. Cb's motion bit
// (0x20) combined with "no button" (Cb & 0x03 === 0x03) marks a pure hover
// move with nothing for a CLI to act on, so those are safe to drop at the
// source; clicks, drags (button held), and wheel scroll are left untouched.
const SGR_MOUSE_MOTION_RE = /^\x1b\[<(\d+);\d+;\d+M$/;

export function isHoverMouseReport(data: string): boolean {
  const match = SGR_MOUSE_MOTION_RE.exec(data);
  if (!match) return false;
  const cb = Number(match[1]);
  return (cb & 0x20) !== 0 && (cb & 0x03) === 0x03;
}
