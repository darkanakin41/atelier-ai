import { FolderPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  folders: string[];
  onAdd: () => void;
  onRemove: (index: number) => void;
};

// Additional local root folders for a multi-root workspace (see
// store/workspaces.ts Workspace.folders). Local-only, like env — the
// picked paths are just stored, not validated against the primary folder.
export function SecondaryFoldersField({ folders, onAdd, onRemove }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      {folders.map((folder, i) => (
        <div key={`${folder}-${i}`} className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate rounded border border-border bg-muted/20 px-2 py-1 font-mono text-xs">
            {folder}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => onRemove(i)}
            title={`Remove ${folder}`}
          >
            <X className="size-3" />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={onAdd} className="justify-start gap-2">
        <FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
        Add folder…
      </Button>
    </div>
  );
}
