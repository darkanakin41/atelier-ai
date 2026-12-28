import { CheckStatus } from "@/components/molecules/CheckStatus";
import { runCheckByHand } from "@/lib/checkRuns";
import type { FinishedSession } from "@/lib/finishedSessions";
import { checkKey } from "@/lib/projectCheck";
import { useCheckView } from "@/lib/useCheckView";
import { useWorkspaceCheck } from "@/lib/useWorkspaceCheck";
import { useProjectChecks } from "@/store/projectChecks";

type Props = {
  session: FinishedSession;
  onSetUp: (projectId: string) => void;
  onSeeOutput: (folder: string) => void;
};

/** The check of a finished agent's folder. */
export function SessionCheck({ session, onSetUp, onSeeOutput }: Props) {
  const { workspace, project, request } = useWorkspaceCheck(session.workspaceId);
  const folder = { host: workspace?.remoteHost, folder: workspace?.folder ?? "" };
  const view = useCheckView(folder, request?.command);
  if (!workspace || !project) return null;
  return (
    <CheckStatus
      view={view}
      automatic={!!project.check?.automatic}
      sessionName={session.sessionName}
      sharedWith={session.checkSharedWith}
      onRun={() => { if (request) void runCheckByHand(request); }}
      onStop={() => useProjectChecks.getState().stop(checkKey(folder))}
      onSetUp={() => onSetUp(project.id)}
      onSeeOutput={() => onSeeOutput(folder.folder)}
    />
  );
}
