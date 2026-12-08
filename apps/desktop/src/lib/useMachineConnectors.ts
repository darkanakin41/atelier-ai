import { useCallback, useEffect, useRef } from "react";
import { readMachineConnectors } from "@/lib/connectorIpc";
import { useMachineQuery } from "@/lib/useMachineQuery";

// The user-scope connectors of each Claude account on a machine (undefined
// host = this machine). Adding or removing an account reads them again.
export function useMachineConnectors(host: string | undefined, accountDirs: string[]) {
  const dirsKey = accountDirs.join("\n");
  const fetcher = useCallback((h: string | undefined) => readMachineConnectors(h, dirsKey.split("\n")), [dirsKey]);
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
