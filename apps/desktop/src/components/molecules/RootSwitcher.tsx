import { cn } from "@/lib/utils";
import { projectLabel } from "@/lib/workspaceGroups";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = {
  roots: string[];
  activeRoot: string;
  onSelect: (root: string) => void;
};

/** Root picker for a multi-root workspace — only rendered when the workspace
 * has more than one root (see Workspace.folders). Scopes the tools/files/git
 * sections below it to whichever root is selected (#288). */
export function RootSwitcher({ roots, activeRoot, onSelect }: Props) {
  return (
    <nav
      aria-label="Workspace root"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-muted/10 px-2 py-1"
    >
      {roots.map((root) => {
        const active = root === activeRoot;
        return (
          <Tooltip key={root}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onSelect(root)}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "max-w-[45%] shrink-0 truncate rounded-full px-2 py-0.5 font-mono text-micro tracking-[0.03em] transition-colors",
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
                )}
              >
                {projectLabel(root)}
              </button>
            </TooltipTrigger>
            <TooltipContent>{root}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
