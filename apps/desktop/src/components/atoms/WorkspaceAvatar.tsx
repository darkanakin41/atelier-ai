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
          fixed instead, and the fill is held at 30% lightness because at 40%
          white fell under 4.5:1 for 159 of the 360 hues (worst 3.02 at yellow);
          30% clears every hue at 5.01 or better. */}
      <div
        className={`${dim} flex items-center justify-center rounded-md font-mono font-bold text-white`}
        style={{ background: `hsl(${hue} 50% 30%)` }}
      >
        {initial}
      </div>
      {(status === "blocked" || status === "done" || status === "working") && (
        <StatusDot
          status={status}
          className="absolute -bottom-0.5 -right-0.5 outline outline-1 -outline-offset-1 outline-[var(--card)]"
        />
      )}
    </div>
  );
}
