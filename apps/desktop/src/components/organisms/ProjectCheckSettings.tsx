import { useId, useState } from "react";
import { FieldLabel } from "@/components/atoms/FieldLabel";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { ProjectCheckCard } from "@/components/organisms/ProjectCheckCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runCheckByHand } from "@/lib/checkRuns";
import { fetchNpmScripts } from "@/lib/npmScripts";
import { DEFAULT_CHECK_TIMEOUT_MINUTES, suggestCheckScripts, type CheckRequest, type ProjectCheck } from "@/lib/projectCheck";
import { useAsyncList } from "@/lib/useAsyncList";
import { useCheckView } from "@/lib/useCheckView";
import { useProjects, type Project } from "@/store/projects";

const MAX_TIMEOUT_MINUTES = 240;

/** The check of a project: its command, when it runs and for how long. */
export function ProjectCheckSettings({ project }: { project: Project }) {
  const id = useId();
  const { check, folders, host } = project;
  const updateProject = useProjects((s) => s.update);
  const [draft, setDraft] = useState(check?.command ?? "");
  const [timeoutDraft, setTimeoutDraft] = useState(String(check?.timeoutMinutes ?? DEFAULT_CHECK_TIMEOUT_MINUTES));
  const [pickedFolder, setPickedFolder] = useState<string>();
  const folder = pickedFolder && folders.includes(pickedFolder) ? pickedFolder : folders[0];
  const command = draft.trim();

  const { data: suggestions } = useAsyncList(
    async () => {
      if (!folder) return [];
      const { package_manager, scripts } = await fetchNpmScripts(folder, host);
      return suggestCheckScripts(scripts).map((name) => ({ name, command: `${package_manager} run ${name}` }));
    },
    { deps: [folder, host] },
  );

  // Read when saving: a blur saves the command just before the click that caused it.
  const save = (change: Partial<ProjectCheck>) => {
    const saved = useProjects.getState().projects.find((p) => p.id === project.id)?.check;
    const next = { automatic: false, timeoutMinutes: DEFAULT_CHECK_TIMEOUT_MINUTES, command: "", ...saved, ...change };
    void updateProject(project.id, { check: next.command ? next : undefined });
  };
  // Not at each key: an automatic check could start with half of the command.
  const saveCommand = (value: string) => {
    setDraft(value);
    if (value !== (check?.command ?? "")) save({ command: value });
  };
  const saveTimeout = () => {
    const minutes = Math.round(Number(timeoutDraft));
    const timeoutMinutes = minutes >= 1 ? Math.min(minutes, MAX_TIMEOUT_MINUTES) : (check?.timeoutMinutes ?? DEFAULT_CHECK_TIMEOUT_MINUTES);
    setTimeoutDraft(String(timeoutMinutes));
    if (check && timeoutMinutes !== check.timeoutMinutes) save({ timeoutMinutes });
  };

  const request: CheckRequest = {
    host,
    folder: folder ?? "",
    command,
    timeoutMinutes: check?.timeoutMinutes ?? DEFAULT_CHECK_TIMEOUT_MINUTES,
    env: project.env,
    projectId: project.id,
    name: project.name,
  };
  const view = useCheckView(request, command);
  const isActive = view.kind === "running" || view.kind === "waiting";
  const tryDisabledReason = !folder ? "Add a folder to the project first" : !command ? "Type a command first" : isActive ? "A check of this folder is not over yet" : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Eyebrow as="h2" tone="section">Check</Eyebrow>
        <p className="text-xs text-muted-foreground">
          One command that tells you whether the work is good. It runs in the folder of the agent that finished.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-command`}>Command</FieldLabel>
        <div className="flex flex-wrap items-start gap-2">
          <Input
            id={`${id}-command`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => saveCommand(command)}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveCommand(command);
              if (e.key === "Escape" && command !== (check?.command ?? "")) {
                e.stopPropagation();
                setDraft(check?.command ?? "");
              }
            }}
            placeholder="pnpm check"
            autoComplete="off"
            spellCheck={false}
            className="w-auto min-w-48 flex-1 font-mono text-xs"
          />
          <ButtonWithReason
            variant="outline"
            disabled={!!tryDisabledReason}
            disabledReason={tryDisabledReason}
            onClick={() => void runCheckByHand(request)}
          >
            Try it now
          </ButtonWithReason>
        </div>
        {suggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>Found in package.json:</span>
            {suggestions.map((suggestion) => (
              <Button
                key={suggestion.name}
                size="xs"
                variant="outline"
                className="font-mono"
                aria-label={`Use ${suggestion.command}`}
                onClick={() => saveCommand(suggestion.command)}
              >
                {suggestion.name}
              </Button>
            ))}
          </div>
        )}
        {folders.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-folder`} className="text-xs text-muted-foreground">Try it in</label>
            <Select value={folder} onValueChange={setPickedFolder}>
              <SelectTrigger id={`${id}-folder`} className="min-w-48 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {folders.map((f) => (
                  <SelectItem key={f} value={f}>
                    <TruncatedText value={f} className="font-mono text-xs" />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {command && folder && (isActive || view.kind === "result") && <ProjectCheckCard request={request} />}
      </div>

      <fieldset disabled={!check} className="m-0 flex flex-col gap-3 border-0 p-0">
        <FieldLabel as="legend" className="p-0">When to run it</FieldLabel>
        <div className="flex items-start gap-2">
          <input
            type="radio"
            id={`${id}-asked`}
            name={`${id}-when`}
            checked={!check?.automatic}
            onChange={() => save({ automatic: false })}
            aria-labelledby={`${id}-asked-label`}
            aria-describedby={`${id}-asked-help`}
            className="mt-0.5 size-4 shrink-0 accent-primary focus-ring"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <FieldLabel id={`${id}-asked-label`} htmlFor={`${id}-asked`}>Only when I ask</FieldLabel>
            <p id={`${id}-asked-help`} className="text-xs text-muted-foreground">A &quot;Run check&quot; button next to each finished agent.</p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <input
            type="radio"
            id={`${id}-automatic`}
            name={`${id}-when`}
            checked={!!check?.automatic}
            onChange={() => save({ automatic: true })}
            aria-labelledby={`${id}-automatic-label`}
            aria-describedby={`${id}-automatic-help ${id}-automatic-risk`}
            className="mt-0.5 size-4 shrink-0 accent-primary focus-ring"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <FieldLabel id={`${id}-automatic-label`} htmlFor={`${id}-automatic`}>Each time an agent finishes</FieldLabel>
            <p id={`${id}-automatic-help`} className="text-xs text-muted-foreground">Starts by itself when a turn ends with changed files.</p>
            <InlineBanner tone="attention" className="mt-1.5 rounded-lg border px-3 py-2">
              <p id={`${id}-automatic-risk`} className="text-xs text-foreground">
                The check runs code that the agent has just written, without asking you first. Choose this only for projects where you accept that.
              </p>
            </InlineBanner>
          </div>
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-timeout`}>Stop after</FieldLabel>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Input
            id={`${id}-timeout`}
            type="number"
            min={1}
            max={MAX_TIMEOUT_MINUTES}
            disabled={!check}
            value={timeoutDraft}
            onChange={(e) => setTimeoutDraft(e.target.value)}
            onBlur={saveTimeout}
            aria-describedby={`${id}-timeout-help`}
            className="w-20 font-mono text-xs"
          />
          <span id={`${id}-timeout-help`}>minutes. Then it counts as failed.</span>
        </div>
      </div>
    </div>
  );
}
