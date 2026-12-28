import { useEffect, useState, useRef, useCallback } from "react";
import { useFocusReturn } from "@/lib/useFocusReturn";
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

/**
 * `paneShown` is for a dialog about one pane: it counts as cancelled once the pane is out of view.
 * `fallbackFocus` takes the focus when the confirmed action removes the control that had it.
 */
export function useConfirm(paneShown = true, fallbackFocus?: () => void): UseConfirmReturn {
  const [open, setOpen] = useOverlayOpen(paneShown);
  const [options, setOptions] = useState<ConfirmOptions>({ title: "" });
  const resolveRef = useRef<((v: boolean) => void) | null>(null);
  const focusReturn = useFocusReturn(fallbackFocus);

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

  const confirmDialogJsx = (
    <AlertDialog open={open} onOpenChange={(v) => { if (!v) handleCancel(); }}>
      <AlertDialogContent
        onClick={(e) => e.stopPropagation()}
        {...focusReturn}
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
