import { STATUS_EVENT_KINDS, type StatusEventKind } from "@atelier/shared";
import { useBackend } from "@/store/backend";
import { derivePtyBackendSessionId } from "./ptyBackendSessionId";

function isStatusEventKind(event: string): event is StatusEventKind {
  return (STATUS_EVENT_KINDS as readonly string[]).includes(event);
}

// Best-effort forward of a locally-observed status event (from status_watch.rs's
// file/SSH-tail delivery, via globalStatusListener.ts) to the backend, so other
// paired machines can see this session's status. Never throws: the local
// file/status_watch.rs delivery is the permanent source of truth regardless of
// whether this push succeeds.
export async function pushStatusEventToBackend(
  ptyId: string,
  event: string,
  detail: { toolName?: string; toolTarget?: string } = {},
): Promise<void> {
  if (!isStatusEventKind(event)) return;
  const backendSessionId = derivePtyBackendSessionId(ptyId);

  const { client } = useBackend.getState();
  try {
    await client.postStatusEvent(backendSessionId, {
      event,
      ts: Date.now(),
      ...(detail.toolName ? { toolName: detail.toolName } : {}),
      ...(detail.toolTarget ? { toolTarget: detail.toolTarget } : {}),
    });
  } catch {
    // best-effort — backend unreachable/unpaired falls back to local delivery
  }
}
