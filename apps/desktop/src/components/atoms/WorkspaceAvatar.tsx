import type { SessionStatus } from "@/lib/sessionStatus";
import { hueForName } from "@/lib/nameHue";
import { StatusDot } from "@/components/atoms/StatusDot";

type Props = {
  name: string;
  status?: SessionStatus;
  size?: "sm" | "md";
};

export function WorkspaceAvatar({ name, status = "idle", size = "sm" }: Props) {
  const hue = hueForName(name);
  const initial = (name[0] ?? "?").toUpperCase();
  const dim = size === "sm" ? "size-5 text-micro" : "size-6 text-micro";

  return (
    <div className="relative shrink-0">
      {/* The fill is a generated hue, not a token, so the glyph can't ride on
          --foreground — under a light theme fg that pairing collapses. White is
          fixed instead. The fill is OKLCH, not HSL (#392): OKLCH lightness is
          perceptually uniform across hue, so contrast against white no longer
          swings by hue the way it did at fixed HSL lightness (159 of 360 hues
          fell under 4.5:1 at HSL 40% L, worst case 3.02 at yellow). */}
      <div
        className={`${dim} flex items-center justify-center rounded-md font-mono font-bold text-white`}
        style={{ background: `oklch(0.45 0.11 ${hue}deg)` }}
      >
        {initial}
      </div>
      {/* No dot for blocked: the count badge beside the avatar is that signal. */}
      {(status === "done" || status === "working") && (
        <StatusDot
          status={status}
          className="absolute -bottom-0.5 -right-0.5 outline outline-1 -outline-offset-1 outline-[var(--card)]"
        />
      )}
    </div>
  );
}
