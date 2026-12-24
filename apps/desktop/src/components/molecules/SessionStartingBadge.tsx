import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";

type Props = {
  remote: boolean;
};

// Rendered inline in the header (never over the terminal) until the shell
// wrapper's OSC 777 ready marker fires (session.shellReady — see
// store/workspaces.ts's markShellReady). It must never obscure the terminal:
// a remote pane's real ssh handshake — password/passphrase prompts, host-key
// warnings, connection failures — arrives on the same pty before that marker
// and has to stay visible and interactive throughout.
export function SessionStartingBadge({ remote }: Props) {
  return (
    <span className="flex shrink-0 items-center gap-1 @max-[9rem]:hidden font-mono text-xs tracking-wider text-muted-foreground uppercase">
      <LoadingSpinner className="size-2.5" />
      <span className="sr-only @[22rem]:not-sr-only">{remote ? "Connecting…" : "Starting…"}</span>
    </span>
  );
}
