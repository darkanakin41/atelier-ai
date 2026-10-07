import { useCallback, useState } from "react";
import { deriveWorktreePath } from "@/lib/worktreePath";

// Branch + path draft for a new worktree: the path follows the branch name
// until the user edits it by hand, after which their edit is kept as-is.
export function useWorktreeDraft(folder: string) {
  const [branch, setBranch] = useState("");
  const [pathOverride, setPathOverride] = useState<string | null>(null);
  const path = pathOverride ?? deriveWorktreePath(folder, branch);
  const reset = useCallback(() => {
    setBranch("");
    setPathOverride(null);
  }, []);
  return { branch, setBranch, path, setPath: setPathOverride, reset };
}
