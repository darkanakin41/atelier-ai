import { KeyRound, Lock } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import type { ConnectorAuth } from "@/lib/connectors";

type Props = {
  auth: ConnectorAuth | null;
  // The env var or header names whose values the keychain holds.
  secrets: string[];
};

/** Where a connector's credentials live, never their values. */
export function ConnectorAuthChip({ auth, secrets }: Props) {
  if (auth === "secret") {
    return (
      <Chip tone="muted" variant="outline" className="max-w-full gap-1 rounded-sm font-mono" title="Stored in the OS keychain">
        <Lock className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{secrets.join(", ")} · keychain</span>
      </Chip>
    );
  }
  if (auth === "oauth") {
    return (
      <Chip tone="muted" variant="outline" className="max-w-full gap-1 rounded-sm font-mono" title="Sign in once per machine with /mcp">
        <KeyRound className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">OAuth · per machine</span>
      </Chip>
    );
  }
  return <span className="text-xs text-subtle-foreground">{auth === "none" ? "None" : "Unknown"}</span>;
}
