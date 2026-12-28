import { useEffect, useRef, useState } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import { stripHiddenCharacters } from "@/lib/hiddenCharacters";
import { focusPaneOnceUncovered } from "@/lib/paneFocusRegistry";
import { runningAgentTarget, type AgentTarget } from "@/lib/paneTree";
import { pasteIntoSession } from "@/lib/sendToSession";
import { OPEN_AGENT_FIRST, fillSnippet, snippetText, snippetVariables } from "@/lib/snippets";
import { withTimeout } from "@/lib/withTimeout";
import { useProjects } from "@/store/projects";
import { useSnippets, type Snippet } from "@/store/snippets";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

const BRANCH_TIMEOUT_MS = 5_000;

type Origin = { workspaceId?: string; paneId?: string; agent?: AgentTarget };

/** A chosen snippet that needs the user: a value to type, or a reason why it was not inserted. */
export type SnippetRun = {
  snippet: Snippet;
  automatic: ReadonlyMap<string, string>;
  /** Without one, the text can only be copied. */
  agent?: AgentTarget;
  notice?: string;
};

type Options = {
  paletteOpen: boolean;
  onInserted: () => void;
  /** A dialog takes over: there is something to type, or the text was refused. */
  onNeedsUser: () => void;
  workspace: Workspace | undefined;
  /** The focused pane, when the panes are in view. */
  paneId: string | undefined;
};

export function useSnippetRun({ paletteOpen, onInserted, onNeedsUser, workspace, paneId }: Options) {
  const [run, setRun] = useState<SnippetRun | null>(null);
  const [readingBranch, setReadingBranch] = useState(false);
  const choiceRef = useRef<object | null>(null);
  const projects = useProjects((s) => s.projects);

  // The text goes to the pane that the user came from, whatever happens to the focus later.
  const [origin, setOrigin] = useState<Origin>({});
  const [wasOpen, setWasOpen] = useState(false);
  if (paletteOpen !== wasOpen) {
    setWasOpen(paletteOpen);
    if (paletteOpen) {
      const layout = workspace && useWorkspaces.getState().layouts[workspace.id];
      setOrigin({ workspaceId: workspace?.id, paneId, agent: paneId ? runningAgentTarget(layout, paneId) : undefined });
    }
  }

  useEffect(() => {
    if (paletteOpen) return;
    choiceRef.current = null;
    setReadingBranch(false);
  }, [paletteOpen]);

  async function deliver(current: SnippetRun, text: string): Promise<SnippetRun | null> {
    if (current.agent) {
      const { sessionId, label } = current.agent;
      const layout = origin.workspaceId ? useWorkspaces.getState().layouts[origin.workspaceId] : undefined;
      const agent = runningAgentTarget(layout, sessionId);
      if (!agent) return { ...current, agent: undefined, notice: `${label} is gone. ${OPEN_AGENT_FIRST}` };
      try {
        await pasteIntoSession(agent, text);
      } catch (e) {
        return { ...current, notice: parseError(e) };
      }
    } else {
      try {
        await writeText(text);
      } catch {
        return { ...current, notice: "Couldn't copy the text." };
      }
      toast.success("Snippet copied");
    }
    useSnippets.getState().markUsed(current.snippet.id).catch((e) => console.error("Could not record the use of a snippet", e));
    return null;
  }

  async function choose(snippet: Snippet) {
    if (choiceRef.current) return;
    const choice = {};
    choiceRef.current = choice;
    const variables = snippetVariables(snippet.text);
    setReadingBranch(variables.includes("branch"));
    const automatic = await automaticValues(variables, workspace, projects.find((p) => p.id === workspace?.projectId)?.name);
    if (choiceRef.current !== choice) return;

    let next: SnippetRun | null = { snippet, automatic, agent: origin.agent, notice: origin.agent ? undefined : OPEN_AGENT_FIRST };
    if (origin.agent && variables.every((name) => automatic.has(name))) {
      next = await deliver(next, snippetText(fillSnippet(snippet.text, automatic)));
    }
    setRun(next);
    if (next) onNeedsUser();
    else onInserted();
  }

  /** Inserts the text, or copies it without an agent. The dialog stays, with the reason, when that fails. */
  async function submit(text: string, answers: ReadonlyMap<string, string>) {
    if (!run) return;
    useSnippets.getState().rememberAnswers(answers);
    const next = await deliver(run, text);
    setRun((current) => (current === run ? next : current));
  }

  return {
    agentLabel: origin.agent?.label,
    readingBranch,
    choose,
    run,
    submit,
    cancel: () => setRun(null),
    focusOrigin: () => focusPaneOnceUncovered(origin.paneId),
  };
}

async function automaticValues(
  variables: string[],
  workspace: Workspace | undefined,
  projectName: string | undefined,
): Promise<Map<string, string>> {
  const values = new Map<string, string>();
  if (workspace) values.set("folder", workspace.folder);
  if (projectName) values.set("project", projectName);
  if (workspace && variables.includes("branch")) {
    const info = await withTimeout(readGitRepoInfo(workspace.folder, workspace.remoteHost), BRANCH_TIMEOUT_MS).catch(() => null);
    // The name comes from the repository: nothing in it may escape the user's eye.
    const branch = stripHiddenCharacters(info?.branch ?? "");
    if (branch) values.set("branch", branch);
  }
  return values;
}
