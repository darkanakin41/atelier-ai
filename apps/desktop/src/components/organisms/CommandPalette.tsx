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

  // Gives the focus away once the palette is gone.
  const giveFocusRef = useRef<(() => void) | undefined>(undefined);

  const snippetRun = useSnippetRun({
    paletteOpen: open,
    onInserted: closeToOrigin,
    onNeedsUser: onClose,
    workspace: props.activeWorkspace,
    paneId: focusedPaneId,
  });

  const snippetDialogOpen = !!snippetRun.run || newSnippetOpen;

  function closeToOrigin() {
    giveFocusRef.current = snippetRun.focusOrigin;
    onClose();
  }

  function selectSession(workspaceId: string, sessionId: string) {
    giveFocusRef.current = () => focusActivePane(sessionId);
    useWorkspaces.getState().jumpToSession(workspaceId, sessionId);
    onClose();
  }

  // Exposes open/closed state to useGlobalShortcuts so it can no-op while
  // the palette, or a snippet dialog that took over, owns keyboard input.
  const ownsKeyboard = open || snippetDialogOpen;
  useEffect(() => {
    useCommandPaletteStore.getState().setOpen(ownsKeyboard);
  }, [ownsKeyboard]);

  return (
    <>
    {/* A palette that is still fading out would take the Escape and the focus of the
        dialog that replaces it, so it goes at once. */}
    {(open || !snippetDialogOpen) && (
    <Dialog open={open} onOpenChange={(v) => !v && closeToOrigin()}>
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
            giveFocusRef.current?.();
            giveFocusRef.current = undefined;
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
    )}
    {snippetRun.run && (
      <SnippetFillDialog
        run={snippetRun.run}
        onSubmit={snippetRun.submit}
        onClose={snippetRun.cancel}
        fallbackFocus={snippetRun.focusOrigin}
      />
    )}
    {newSnippetOpen && (
      <SnippetEditorDialog onClose={() => setNewSnippetOpen(false)} fallbackFocus={snippetRun.focusOrigin} />
    )}
    {confirmDialogJsx}
    </>
  );
}
