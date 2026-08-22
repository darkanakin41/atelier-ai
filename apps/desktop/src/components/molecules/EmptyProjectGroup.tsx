import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  projectLabel: string;
  onNewWorkspace: () => void;
};

export function EmptyProjectGroup({ projectLabel, onNewWorkspace }: Props) {
  return (
    <div className="pb-1 pl-4">
      <Button
        variant="ghost"
        size="sm"
        onClick={onNewWorkspace}
        aria-label={`New workspace in ${projectLabel}`}
        className="w-full justify-start gap-1.5"
      >
        <Plus className="size-3 shrink-0" />
        New workspace
      </Button>
    </div>
  );
}
