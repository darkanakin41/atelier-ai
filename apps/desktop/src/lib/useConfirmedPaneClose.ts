import { useCallback } from "react";
import { useConfirm } from "@/lib/useConfirm";
import { closeConfirmCopy, needsCloseConfirm, type SessionStatus } from "@/lib/sessionStatus";
import { useAnnouncer } from "@/store/announcer";

type UseConfirmedPaneCloseReturn = {
  requestClose: (status: SessionStatus, onConfirmedClose: () => void) => void;
  confirmDialogJsx: React.ReactElement;
};

export function useConfirmedPaneClose(paneShown = true): UseConfirmedPaneCloseReturn {
  const { confirm, confirmDialogJsx } = useConfirm(paneShown);

  const requestClose = useCallback(
    (status: SessionStatus, onConfirmedClose: () => void) => {
      if (needsCloseConfirm(status)) {
        void confirm({
          ...closeConfirmCopy(status),
          confirmLabel: "Close",
          destructive: true,
        }).then((ok) => {
          if (ok) {
            onConfirmedClose();
            useAnnouncer.getState().announce("Session closed");
          }
        });
      } else {
        onConfirmedClose();
      }
    },
    [confirm],
  );

  return { requestClose, confirmDialogJsx };
}
