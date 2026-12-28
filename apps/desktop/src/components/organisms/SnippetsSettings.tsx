import { useRef, useState } from "react";
import { toast } from "sonner";
import { Chip } from "@/components/atoms/Chip";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { EmptyState } from "@/components/atoms/EmptyState";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { SnippetEditorDialog } from "@/components/organisms/SnippetEditorDialog";
import { Button } from "@/components/ui/button";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import { parseError } from "@/lib/error";
import { ALL_PROJECTS, snippetProject, sortSnippets } from "@/lib/snippets";
import { formatRelativeTime } from "@/lib/time";
import { useConfirm } from "@/lib/useConfirm";
import { cn } from "@/lib/utils";
import { useProjects } from "@/store/projects";
import { useSnippets, type Snippet } from "@/store/snippets";

export function SnippetsSettings() {
  const snippets = useSnippets((s) => s.snippets);
  const removeSnippet = useSnippets((s) => s.remove);
  const projects = useProjects((s) => s.projects);
  const [editing, setEditing] = useState<Snippet | "new" | null>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const { confirm, confirmDialogJsx } = useConfirm();

  async function handleDelete(snippet: Snippet) {
    const ok = await confirm({
      title: `Delete "${snippet.name}"?`,
      description: "This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeSnippet(snippet.id);
    } catch (e) {
      toast.error("Couldn't delete the snippet", { description: parseError(e) });
    }
  }

  const newButton = (
    <Button ref={newButtonRef} variant="outline" size="sm" onClick={() => setEditing("new")}>New snippet</Button>
  );

  return (
    <>
      {snippets.length === 0 ? (
        <EmptyState title="Save a prompt you often type, then type ; in the command palette to insert it.">
          {newButton}
        </EmptyState>
      ) : (
        <ConsoleCard>
          <ul aria-label="Snippets">
            {sortSnippets(snippets).map((snippet) => (
              <li key={snippet.id} className={cn("flex items-center gap-2 px-3 py-2", CONSOLE_ROW_DIVIDER)}>
                <TruncatedText value={snippet.name} className="min-w-0 text-sm font-medium text-foreground" />
                <Chip className="max-w-40">
                  <TruncatedText value={snippetProject(snippet, projects)?.name ?? ALL_PROJECTS} className="min-w-0" />
                </Chip>
                <span className="ml-auto shrink-0 text-xs text-subtle-foreground">
                  {snippet.lastUsedAt ? `used ${formatRelativeTime(snippet.lastUsedAt)}` : "never used"}
                </span>
                <Button variant="ghost" size="xs" aria-label={`Edit ${snippet.name}`} onClick={() => setEditing(snippet)}>
                  Edit
                </Button>
                <Button variant="ghost" size="xs" aria-label={`Delete ${snippet.name}`} onClick={() => void handleDelete(snippet)}>
                  Delete
                </Button>
              </li>
            ))}
          </ul>
          <div className="border-t border-border/60 px-3 py-2">
            {newButton}
          </div>
        </ConsoleCard>
      )}
      {editing && (
        <SnippetEditorDialog
          snippet={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          // The first snippet replaces the empty state, and the button with it.
          returnFocus={editing === "new" ? () => newButtonRef.current?.focus() : undefined}
        />
      )}
      {confirmDialogJsx}
    </>
  );
}
