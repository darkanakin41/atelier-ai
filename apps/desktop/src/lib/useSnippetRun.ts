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
const PLAIN_BRANCH = /^[\w./-]+$/;

export const READING_BRANCH = "Reading the branch…";

type Origin = { focused?: Element | null; workspaceId?: string; paneId?: string; agent?: AgentTarget };

/** A chosen snippet that needs the user: a value to type, or a reason why it was not inserted. */
export type SnippetRun = {
  snippet: Snippet;
  automatic: ReadonlyMap<string, string>;
  /** `automatic` may still get the branch. */
  readingBranch?: boolean;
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
      setOrigin({
        focused: document.activeElement,
        workspaceId: workspace?.id,
        paneId,
        agent: paneId ? runningAgentTarget(layout, paneId) : undefined,
      });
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
    const automatic = new Map<string, string>();
    if (workspace) automatic.set("folder", workspace.folder);
    const projectName = projects.find((p) => p.id === workspace?.projectId)?.name;
    if (projectName) automatic.set("project", projectName);
    const branchFrom = variables.includes("branch") ? workspace : undefined;

    const chosen: SnippetRun = {
      snippet,
      automatic,
      readingBranch: !!branchFrom,
      agent: origin.agent,
      notice: origin.agent ? undefined : OPEN_AGENT_FIRST,
    };
    const asks = variables.some((name) => !automatic.has(name) && !(branchFrom && name === "branch"));
    if (asks) {
      // Within the key press that chose the snippet, before anything is awaited:
      // the next key is already for the dialog.
      setRun(chosen);
      onNeedsUser();
      if (!branchFrom) return;
    }

    setReadingBranch(!!branchFrom && !asks);
    const branch = branchFrom && (await readBranch(branchFrom));
    const ready: SnippetRun = {
      ...chosen,
      automatic: branch ? new Map([...automatic, ["branch", branch.name]]) : automatic,
      readingBranch: false,
    };
    if (asks) {
      setRun((current) => (current === chosen ? ready : current));
      return;
    }
    if (choiceRef.current !== choice) return;

    let next: SnippetRun | null = ready;
    if (origin.agent && variables.every((name) => ready.automatic.has(name))) {
      next = branch && !branch.plain
        ? { ...ready, notice: "The branch has an unusual name. Read the text before you insert it." }
        : await deliver(ready, snippetText(fillSnippet(snippet.text, ready.automatic)));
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
    focusOrigin: () => {
      if (origin.paneId) focusPaneOnceUncovered(origin.paneId);
      else if (origin.focused instanceof HTMLElement) origin.focused.focus();
    },
  };
}

// The name comes from the repository, which the user may not trust: nothing in it may
// stay hidden, and one that could hold a sentence is not inserted unseen.
async function readBranch({ folder, remoteHost }: Workspace): Promise<{ name: string; plain: boolean } | undefined> {
  const info = await withTimeout(readGitRepoInfo(folder, remoteHost), BRANCH_TIMEOUT_MS).catch(() => null);
  const branch = info?.branch ?? "";
  const name = stripHiddenCharacters(branch);
  return name ? { name, plain: PLAIN_BRANCH.test(branch) } : undefined;
}
