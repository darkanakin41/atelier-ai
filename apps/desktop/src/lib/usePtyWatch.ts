import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { PtyWatcher, fromBase64 } from "./ptyStreaming";
import { useMachine } from "@/store/machine";
import { PtyWatchMessageSchema } from "@atelier/shared";
import { applyStatusEvent, clearPendingTool } from "./statusEventCorrelation";
import type { SessionEvent } from "@/lib/sessionStatus";

export type ControlState = { isController: boolean; ownerMachineId: string | null };

type Options = {
  watchSessionId?: string;
  // Fired whenever this connection's control state is learned (initial
  // backlog) or changes (take-control / auto-revert) — lets the pane surface
  // "watching" vs "in control" without this hook owning any UI itself.
  // isController/ownerMachineId are computed server-side for this specific
  // connection (see pty-watch.ts) rather than derived here from a raw
  // controllerMachineId — the server never reveals the real controller/owner
  // id to a connection that isn't the controller.
  onControlChange?: (state: ControlState) => void;
  // Fired on a "statusEvent" backend broadcast frame (see ws/broadcast.ts) —
  // the only way a watched session (launched on another machine) surfaces
  // live status at all, since its own status_watch.rs/file delivery never
  // reaches this machine.
  onEvent?: (event: SessionEvent) => void;
};

export function usePtyWatch(paneId: string, termRef: RefObject<XTerm | null>, options: Options) {
  useEffect(() => {
    if (!options.watchSessionId) return;
    let disposed = false;
    const watcher = new PtyWatcher();
    const myMachineId = useMachine.getState().machineId;
    // Checked inside the term.onData closure below (registered once, outside
    // React state) rather than via a rendered prop — control can flip mid-
    // session and the closure needs the current value, not the one captured
    // at mount.
    let isController = false;
    let dataDisposable: { dispose: () => void } | undefined;

    (async () => {
      const term = termRef.current;
      if (!term) return;

      dataDisposable = term.onData((data) => {
        if (isController) watcher.sendInput(data);
      });

      const applyControl = (state: ControlState) => {
        isController = state.isController;
        options.onControlChange?.(state);
      };

      try {
        await watcher.connect(options.watchSessionId!, (raw) => {
          if (disposed) return;
          const parsed = PtyWatchMessageSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const message = parsed.data;
          if (message.type === "backlog") {
            applyControl({ isController: message.isController, ownerMachineId: message.ownerMachineId });
            for (const event of message.events) term.write(fromBase64(event.data));
          } else if (message.type === "chunk") {
            term.write(fromBase64(message.data));
          } else if (message.type === "controlChanged") {
            applyControl({ isController: message.isController, ownerMachineId: message.ownerMachineId });
          } else if (message.type === "controlDenied") {
            term.writeln("\r\n[not in control — input ignored]");
          } else if (message.type === "statusEvent") {
            const sessionEvent = applyStatusEvent(paneId, message.event, {
              toolName: message.toolName ?? undefined,
              toolTarget: message.toolTarget ?? undefined,
            });
            if (sessionEvent) options.onEvent?.(sessionEvent);
          } else {
            term.writeln("\r\n[session ended]");
          }
        }, () => {
          if (disposed) return;
          term.writeln("\r\n[watch disconnected]");
        }, myMachineId ?? undefined);
      } catch (err) {
        if (disposed) return;
        term.writeln(`\r\n[failed to watch session: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      dataDisposable?.dispose();
      watcher.close();
      clearPendingTool(paneId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, options.watchSessionId]);
}
