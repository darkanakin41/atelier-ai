import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readRemoteAccount } from "@/lib/claudeAccount";
import { withTimeout } from "@/lib/withTimeout";

const PROBE_TIMEOUT_MS = 15_000;
const PROBE_CEILING_MS = 120_000;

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

// Shared by every mounted instance: an SSH process cannot be cancelled, so a
// host keeps one probe until it settles and later callers join that probe. A
// probe that never settles is given up after the ceiling, so Retry works again.
const runningProbes = new Map<string, Promise<unknown>>();

function sshProbe(host: string): Promise<unknown> {
  const existing = runningProbes.get(host);
  if (existing) return existing;
  const ssh = withTimeout(readRemoteAccount(host), PROBE_CEILING_MS).catch((err: unknown) => {
    throw err instanceof Error && err.message === "timeout" ? new Error("SSH did not answer") : err;
  });
  runningProbes.set(host, ssh);
  ssh.then(
    () => runningProbes.delete(host),
    () => runningProbes.delete(host),
  );
  return ssh;
}

export function resetProbesForTest() {
  runningProbes.clear();
}

// Probes each SSH host once over SSH; a host whose probe fails stays
// unreachable until a retry succeeds. A probe that outlives the timeout marks
// the host unreachable, stays in `probing` until the ceiling, and its late
// result still counts.
export function useMachineReachability(hosts: string[]) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [lastSeenAt, setLastSeenAt] = useState<Record<string, number>>({});
  const [inFlight, setInFlight] = useState<Record<string, true>>({});
  const mounted = useRef(true);
  const watching = useRef(new Set<string>());
  const settled = useRef(new Set<string>());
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
    if (watching.current.has(host)) return;
    watching.current.add(host);
    setInFlight((current) => ({ ...current, [host]: true }));
    const ssh = sshProbe(host);
    const fail = (err: unknown) => {
      if (mounted.current) setReasons((current) => ({ ...current, [host]: unreachableReason(err) }));
    };
    withTimeout(ssh, PROBE_TIMEOUT_MS).catch(fail);
    ssh
      .then(() => {
        if (!mounted.current) return;
        setReasons((current) => without(current, host));
        setLastSeenAt((current) => ({ ...current, [host]: Date.now() }));
      }, fail)
      .finally(() => {
        watching.current.delete(host);
        settled.current.add(host);
        if (mounted.current) setInFlight((current) => without(current, host));
      });
  }, []);

  useEffect(() => {
    for (const host of stable) if (!settled.current.has(host)) probe(host);
  }, [stable, probe]);
  const unreachable: UnreachableMachine[] = stable
    .filter((host) => host in reasons)
    .map((host) => ({ host, reason: reasons[host] }));
  const probing = stable.filter((host) => host in inFlight);

  return { unreachable, retry: probe, lastSeenAt, probing };
}
