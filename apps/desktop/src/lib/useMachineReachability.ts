import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readRemoteAccount } from "@/lib/claudeAccount";
import { withTimeout } from "@/lib/withTimeout";

const PROBE_TIMEOUT_MS = 15_000;

export type UnreachableMachine = { host: string; reason: string };

export function unreachableReason(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (text === "timeout") return "SSH timed out";
  return text.trim().split("\n")[0] || "SSH failed";
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

// Probes each SSH host once over SSH; a host whose probe fails stays
// unreachable until a retry succeeds.
export function useMachineReachability(hosts: string[]) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [lastSeenAt, setLastSeenAt] = useState<Record<string, number>>({});
  const [inFlight, setInFlight] = useState<Record<string, true>>({});
  const mounted = useRef(true);
  const signature = hosts.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => hosts, [signature]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const probe = useCallback((host: string) => {
    setInFlight((current) => ({ ...current, [host]: true }));
    withTimeout(readRemoteAccount(host), PROBE_TIMEOUT_MS)
      .then(() => {
        if (!mounted.current) return;
        setReasons((current) => without(current, host));
        setLastSeenAt((current) => ({ ...current, [host]: Date.now() }));
      })
      .catch((err: unknown) => {
        if (mounted.current) setReasons((current) => ({ ...current, [host]: unreachableReason(err) }));
      })
      .finally(() => {
        if (mounted.current) setInFlight((current) => without(current, host));
      });
  }, []);

  useEffect(() => {
    for (const host of stable) probe(host);
  }, [stable, probe]);

  const unreachable: UnreachableMachine[] = stable
    .filter((host) => host in reasons)
    .map((host) => ({ host, reason: reasons[host] }));
  const probing = stable.filter((host) => host in inFlight);

  return { unreachable, retry: probe, lastSeenAt, probing };
}
