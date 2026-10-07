import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  branch: string;
  path: string;
  onBranchChange: (branch: string) => void;
  onPathChange: (path: string) => void;
};

export function WorktreeFields({ branch, path, onBranchChange, onPathChange }: Props) {
  const branchInputId = useId();
  const pathInputId = useId();
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor={branchInputId} className="font-mono text-micro text-subtle-foreground">
          Branch
        </Label>
        <Input
          id={branchInputId}
          value={branch}
          onChange={(e) => onBranchChange(e.target.value)}
          placeholder="feature/my-branch"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={pathInputId} className="font-mono text-micro text-subtle-foreground">
          Path
        </Label>
        <Input
          id={pathInputId}
          value={path}
          onChange={(e) => onPathChange(e.target.value)}
          placeholder="../my-worktree"
        />
      </div>
    </>
  );
}
