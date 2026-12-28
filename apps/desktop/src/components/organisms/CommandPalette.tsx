import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { CommandPaletteBody, type CommandPaletteBodyProps, type LoadedNpmScripts } from "@/components/organisms/CommandPaletteBody";
import { SnippetEditorDialog } from "@/components/organisms/SnippetEditorDialog";
import { SnippetFillDialog } from "@/components/organisms/SnippetFillDialog";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { useWorkspaces } from "@/store/workspaces";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import type { RunConfig } from "@/lib/npmScripts";
import { useConfirm } from "@/lib/useConfirm";
import { useSnippetRun } from "@/lib/useSnippetRun";

type Props = Omit<
  CommandPaletteBodyProps,
  | "confirm" | "onSelectSession" | "npmScripts" | "onNpmScriptsLoaded" | "runConfig" | "onRunConfigLoaded"
  | "snippetTarget" | "readingBranch" | "onChooseSnippet" | "onNewSnippet"
> & {
  /** The focused pane, when the panes are in view. */
  focusedPaneId?: string;
};

// Everything that searches lives in CommandPaletteBody, which the dialog only
// mounts while open. Kept here is what must outlive a close: the fetched npm
// scripts, and the dialogs of an action that closed the palette.
export function CommandPalette({ focusedPaneId, ...props }: Props) {
  const { open, onClose } = props;
  const { confirm, confirmDialogJsx } = useConfirm();
  const [npmScripts, setNpmScripts] = useState<LoadedNpmScripts | null>(null);
  const [runConfig, setRunConfig] = useState<RunConfig | null>(null);
  const [newSnippetOpen, setNewSnippetOpen] = useState(false);

  // The pane that takes the focus once the palette is gone.
  const nextPaneRef = useRef<string | undefined>(undefined);

  function closeToPane() {
    nextPaneRef.current = focusedPaneId;
    onClose();
  }

  const snippetRun = useSnippetRun({
    paletteOpen: open,
    onInserted: closeToPane,
    // Not to the pane: the dialog that opens has the focus, and may be typed in already.
    onNeedsUser: onClose,
    workspace: props.activeWorkspace,
    paneId: focusedPaneId,
  });

  function selectSession(workspaceId: string, sessionId: string) {
    nextPaneRef.current = sessionId;
    useWorkspaces.getState().jumpToSession(workspaceId, sessionId);
    onClose();
  }

  // Exposes open/closed state to useGlobalShortcuts so it can no-op while
  // the palette owns keyboard input.
  useEffect(() => {
    useCommandPaletteStore.getState().setOpen(open);
  }, [open]);

  return (
    <>
    <Dialog open={open} onOpenChange={(v) => !v && closeToPane()}>
      <DialogPortal>
        <DialogOverlay
          onClick={onClose}
          style={{ background: "oklch(0 0 0 / 60%)", backdropFilter: "blur(2px)" }}
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className="fixed left-1/2 top-[18vh] z-50 w-full max-w-[52rem] -translate-x-1/2 overflow-hidden rounded-xl bg-popover shadow-[var(--elevation-3)] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          // Only now: until it closes, the dialog takes the focus back, and the
          // pane of another workspace is not mounted yet.
          onCloseAutoFocus={() => {
            focusActivePane(nextPaneRef.current);
            nextPaneRef.current = undefined;
          }}
        >
          <DialogTitle className="sr-only">Command Palette</DialogTitle>
          <CommandPaletteBody
            {...props}
            onSelectSession={selectSession}
            confirm={confirm}
            npmScripts={npmScripts}
            onNpmScriptsLoaded={setNpmScripts}
            runConfig={runConfig}
            onRunConfigLoaded={setRunConfig}
            snippetTarget={snippetRun.agentLabel}
            readingBranch={snippetRun.readingBranch}
            onChooseSnippet={(snippet) => void snippetRun.choose(snippet)}
            onNewSnippet={() => setNewSnippetOpen(true)}
          />
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
    {snippetRun.run && (
      <SnippetFillDialog
        run={snippetRun.run}
        onSubmit={snippetRun.submit}
        onClose={snippetRun.cancel}
        returnFocus={snippetRun.focusOrigin}
      />
    )}
    {newSnippetOpen && (
      <SnippetEditorDialog onClose={() => setNewSnippetOpen(false)} returnFocus={snippetRun.focusOrigin} />
    )}
    {confirmDialogJsx}
    </>
  );
}
