import { useId, useState, type FormEvent } from "react";
import { FormRow } from "@/components/molecules/FormRow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseError } from "@/lib/error";
import { ALL_PROJECTS, AUTOMATIC_VARIABLES, snippetProject } from "@/lib/snippets";
import { useFocusReturn } from "@/lib/useFocusReturn";
import { useProjects } from "@/store/projects";
import { useSnippets, type Snippet } from "@/store/snippets";

type Props = {
  /** The snippet to edit; a new one when left out. */
  snippet?: Snippet;
  onClose: () => void;
  /** Takes the focus when the control that opened the dialog is gone. */
  fallbackFocus: () => void;
};

export function SnippetEditorDialog({ snippet, onClose, fallbackFocus }: Props) {
  const id = useId();
  const projects = useProjects((s) => s.projects);
  const create = useSnippets((s) => s.create);
  const update = useSnippets((s) => s.update);
  const [name, setName] = useState(snippet?.name ?? "");
  const [text, setText] = useState(snippet?.text ?? "");
  const [projectId, setProjectId] = useState(snippet && snippetProject(snippet, projects)?.id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const focusReturn = useFocusReturn(fallbackFocus);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const input = { name, text, projectId };
      await (snippet ? update(snippet.id, input) : create(input));
      onClose();
    } catch (err) {
      setError(`Couldn't save the snippet: ${parseError(err)}`);
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-lg"
        aria-describedby={undefined}
        // The view behind also closes on Escape, once no dialog is left on screen.
        onEscapeKeyDown={(e) => e.stopPropagation()}
        {...focusReturn}
      >
        <DialogHeader>
          <DialogTitle>{snippet ? "Edit snippet" : "New snippet"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
          <FormRow label="Name" htmlFor={`${id}-name`}>
            <Input id={`${id}-name`} required value={name} onChange={(e) => setName(e.target.value)} />
          </FormRow>
          <FormRow label="Text" htmlFor={`${id}-text`}>
            <Textarea
              id={`${id}-text`}
              required
              aria-describedby={`${id}-help`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="min-h-28 font-mono text-xs"
            />
            <div id={`${id}-help`} className="flex flex-col gap-1 text-xs text-subtle-foreground">
              <p>Type {"{{name}}"} for a variable. Line breaks become spaces when the text is inserted.</p>
              <p>Filled in for you: {AUTOMATIC_VARIABLES.map((variable) => `{{${variable}}}`).join(", ")}.</p>
            </div>
          </FormRow>
          <FormRow label="Project" htmlFor={`${id}-project`}>
            <select
              id={`${id}-project`}
              value={projectId ?? ""}
              onChange={(e) => setProjectId(e.target.value || undefined)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-ring"
            >
              <option value="">{ALL_PROJECTS}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </FormRow>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving || !name.trim() || !text.trim()}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
