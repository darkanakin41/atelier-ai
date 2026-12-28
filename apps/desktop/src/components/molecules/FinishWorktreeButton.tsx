import { Button } from "@/components/ui/button";

export function FinishWorktreeButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="xs" onClick={onClick}>
      Finish this worktree
    </Button>
  );
}
