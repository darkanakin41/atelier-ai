import { useMemo } from "react";
import { checkKey, checkView, type CheckFolder, type CheckView } from "@/lib/projectCheck";
import { useProjectChecks } from "@/store/projectChecks";

/** The state of a folder's check, for the command that its project has now. */
export function useCheckView({ host, folder }: CheckFolder, command: string | undefined): CheckView {
  const key = checkKey({ host, folder });
  const runs = useProjectChecks((s) => s.runs);
  const result = useProjectChecks((s) => s.results[key]);
  const workState = useProjectChecks((s) => s.workStates[key]);
  return useMemo(
    () => checkView({ host, folder }, command, { runs, result, workState }),
    [host, folder, command, runs, result, workState],
  );
}
