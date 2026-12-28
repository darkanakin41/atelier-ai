import { useEffect, useState, useRef, useCallback } from "react";
import { useOverlayOpen } from "@/lib/useOverlayOpen";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";

export type ConfirmOptions = {
  title: string;
  description?: string;
  /** Shown under the description, and read out with it. */
  details?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** A third way out: runs `onSelect`, and the confirmation itself counts as cancelled. */
  alternative?: { label: string; onSelect: () => void };
};

type UseConfirmReturn = {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  confirmDialogJsx: React.ReactElement;
};

/** `paneShown` is for a dialog about one pane: it counts as cancelled once the pane is out of view. */
export function useConfirm(paneShown = true): UseConfirmReturn {
  const [open, setOpen] = useOverlayOpen(paneShown);
  const [options, setOptions] = useState<ConfirmOptions>({ title: "" });
  const resolveRef = useRef<((v: boolean) => void) | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    setOptions(opts);
    setOpen(true);
    return new Promise((resolve) => {
      resolveRef.current = resolve;
    });
  }, [setOpen]);

  useEffect(() => {
    if (!paneShown) resolveRef.current?.(false);
  }, [paneShown]);

  function handleConfirm() {
    resolveRef.current?.(true);
    setOpen(false);
  }

  function handleCancel() {
    resolveRef.current?.(false);
    setOpen(false);
  }

  function handleAlternative() {
    handleCancel();
    options.alternative?.onSelect();
  }

  // Radix returns focus only to an AlertDialogTrigger, which these dialogs do
  // not have. Reading relatedTarget on every focus-in, not only the first, also
  // covers a dialog opened from a menu: the closing menu gives focus back to its
  // own trigger, and the focus trap then takes it from there.
  function rememberFocusOrigin(e: React.FocusEvent<HTMLElement>) {
    const from = e.relatedTarget;
    if (from instanceof HTMLElement && !e.currentTarget.contains(from)) returnFocusRef.current = from;
  }

  function restoreFocus(e: Event) {
    e.preventDefault();
    // The confirmed action may have moved focus itself while the dialog closed.
    if (document.activeElement === document.body) returnFocusRef.current?.focus();
    returnFocusRef.current = null;
  }

  const confirmDialogJsx = (
    <AlertDialog open={open} onOpenChange={(v) => { if (!v) handleCancel(); }}>
      <AlertDialogContent
        onClick={(e) => e.stopPropagation()}
        onFocus={rememberFocusOrigin}
        onCloseAutoFocus={restoreFocus}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{options.title}</AlertDialogTitle>
          {options.details ? (
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-3 break-words">
                <p>{options.description}</p>
                {options.details}
              </div>
            </AlertDialogDescription>
          ) : (
            options.description && <AlertDialogDescription>{options.description}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{options.cancelLabel ?? "Cancel"}</AlertDialogCancel>
          {options.alternative && (
            <AlertDialogAction className={buttonVariants({ variant: "outline" })} onClick={handleAlternative}>
              {options.alternative.label}
            </AlertDialogAction>
          )}
          <AlertDialogAction
            className={options.destructive ? buttonVariants({ variant: "destructive" }) : undefined}
            onClick={handleConfirm}
          >
            {options.confirmLabel ?? "Confirm"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { confirm, confirmDialogJsx };
}
