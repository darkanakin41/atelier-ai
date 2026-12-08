import { useCallback, useEffect, useRef } from "react";
import { readMachineConnectors } from "@/lib/connectorIpc";
import { useMachineQuery } from "@/lib/useMachineQuery";
import type { MachineHost } from "@/lib/machineList";

// Adding or removing an account reads the connectors again.
export function useMachineConnectors(host: MachineHost, accountDirs: string[]) {
  const dirsKey = accountDirs.join("\n");
  const fetcher = useCallback((h: MachineHost) => readMachineConnectors(h, dirsKey.split("\n")), [dirsKey]);
  const query = useMachineQuery(host, fetcher);
  const readDirs = useRef(dirsKey);
  const { reload } = query;

  useEffect(() => {
    if (readDirs.current === dirsKey) return;
    readDirs.current = dirsKey;
    reload();
  }, [dirsKey, reload]);

  return query;
}
