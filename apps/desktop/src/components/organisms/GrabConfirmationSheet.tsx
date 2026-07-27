import { useEffect, useId, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeImage } from "@tauri-apps/plugin-clipboard-manager";
import { BrowserGrabScreenshotSchema, GRAB_BUDGET, type BrowserGrabPayload, type GrabIntent, type GrabPriority } from "@atelier/shared";
import { buildGrabPayload, type GrabPageContext } from "@/lib/buildGrabPayload";
import { defaultScreenshotFilename } from "@/lib/screenshotFilename";
import { base64ToBytes, dataUrlToBase64 } from "@/lib/dataUrlBase64";
import { parseError } from "@/lib/error";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";

const SCREENSHOT_FILTER = { name: "PNG Image", extensions: ["png"] };

const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";
const DEFAULT_INTENT: GrabIntent = "change";
const DEFAULT_PRIORITY: GrabPriority = "suggestion";

const INTENT_OPTIONS: { value: GrabIntent; label: string }[] = [
  { value: "fix", label: "Fix" },
  { value: "change", label: "Change" },
  { value: "question", label: "Question" },
  { value: "approve", label: "Approve" },
];

const PRIORITY_OPTIONS: { value: GrabPriority; label: string }[] = [
  { value: "blocking", label: "Blocking" },
  { value: "important", label: "Important" },
  { value: "suggestion", label: "Suggestion" },
];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selection: GrabSelection;
  pageContext: GrabPageContext;
  onCopy: (payload: BrowserGrabPayload) => void;
  onAttach: (payload: BrowserGrabPayload) => void;
  onError?: (message: string) => void;
  /**
   * Rendered inside the sheet's own portal, above its overlay — the sibling
   * ErrorBanner PreviewPaneBody also renders sits behind the sheet's fixed,
   * backdrop-blurred overlay while the sheet is open and is effectively invisible.
   */
  error?: string | null;
  onDismissError?: () => void;
};

export function GrabConfirmationSheet({
  open,
  onOpenChange,
  selection,
  pageContext,
  onCopy,
  onAttach,
  onError,
  error,
  onDismissError,
}: Props) {
  const [intent, setIntent] = useState<GrabIntent>(DEFAULT_INTENT);
  const [priority, setPriority] = useState<GrabPriority>(DEFAULT_PRIORITY);
  const [userComment, setUserComment] = useState("");

  // The sheet doesn't unmount between selections while grab mode stays armed (only
  // `selection`'s reference changes), so without this the intent/priority/comment from a
  // previously grabbed element would leak into the next one.
  useEffect(() => {
    setIntent(DEFAULT_INTENT);
    setPriority(DEFAULT_PRIORITY);
    setUserComment("");
  }, [selection]);

  const baseId = useId();
  const intentId = `${baseId}-intent`;
  const priorityId = `${baseId}-priority`;
  const commentId = `${baseId}-comment`;

  const screenshotValidation = selection.screenshot ? BrowserGrabScreenshotSchema.safeParse(selection.screenshot) : null;
  const validScreenshot = screenshotValidation?.success ? screenshotValidation.data : null;

  const payload = useMemo(
    () => buildGrabPayload(selection, pageContext, intent, priority, userComment),
    [selection, pageContext, intent, priority, userComment],
  );

  function handleCopy() {
    if (payload) onCopy(payload);
  }

  function handleAttach() {
    if (payload) onAttach(payload);
  }

  async function handleSaveScreenshot() {
    if (!validScreenshot) return;
    try {
      const path = await saveDialog({
        defaultPath: defaultScreenshotFilename(pageContext.url),
        filters: [SCREENSHOT_FILTER],
      });
      if (!path) return;
      const base64Data = dataUrlToBase64(validScreenshot.dataUrl);
      await invoke("write_binary_file", { path, base64Data });
    } catch (e) {
      onError?.(parseError(e));
    }
  }

  // The PNG bytes go straight to tauri's JsImage, which only decodes them with the
  // `image-png` cargo feature on — see the note next to it in Cargo.toml.
  async function handleCopyImage() {
    if (!validScreenshot) return;
    try {
      await writeImage(base64ToBytes(dataUrlToBase64(validScreenshot.dataUrl)));
      // A successful clipboard write is invisible, so a banner left over from an earlier
      // failed attempt would otherwise still read as the current state.
      onDismissError?.();
    } catch (e) {
      onError?.(parseError(e));
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Grabbed element</SheetTitle>
          <SheetDescription>Review the captured element, pick an intent and priority, then attach or copy it.</SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
          {validScreenshot && (
            <img
              src={validScreenshot.dataUrl}
              alt="Captured screenshot of the selected element"
              className="max-h-48 w-full rounded border border-border object-contain"
            />
          )}

          <div className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Page</span>
            <span className="truncate font-mono text-xs text-foreground">{pageContext.title || pageContext.url}</span>
            <span className="truncate font-mono text-[10px] text-muted-foreground">{pageContext.url}</span>
          </div>

          <div className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Selected element</span>
            <span className="truncate font-mono text-xs text-foreground">{selection.selector}</span>
            <span className="font-mono text-[10px] text-muted-foreground">
              role: {selection.accessibility.role ?? "—"} · name: {selection.accessibility.accessibleName ?? "—"} ·{" "}
              {Math.round(selection.width)}×{Math.round(selection.height)}
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>HTML snippet</span>
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-muted/30 p-2 font-mono text-[10px] text-foreground">
              <code>{selection.htmlSnippet}</code>
            </pre>
          </div>

          {selection.nearbyText.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className={LABEL_CLASS}>Nearby text</span>
              <ul className="flex flex-col gap-0.5">
                {selection.nearbyText.map((text, i) => (
                  <li key={i} className="truncate font-mono text-[10px] text-muted-foreground">
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor={intentId} className={LABEL_CLASS}>
              Intent
            </Label>
            <Select value={intent} onValueChange={(v) => setIntent(v as GrabIntent)}>
              <SelectTrigger id={intentId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTENT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={priorityId} className={LABEL_CLASS}>
              Priority
            </Label>
            <Select value={priority} onValueChange={(v) => setPriority(v as GrabPriority)}>
              <SelectTrigger id={priorityId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRIORITY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={commentId} className={LABEL_CLASS}>
              Comment
            </Label>
            <Textarea
              id={commentId}
              value={userComment}
              onChange={(e) => setUserComment(e.target.value)}
              maxLength={GRAB_BUDGET.maxUserCommentLength}
              placeholder="Add context for the agent…"
              className="font-mono text-xs"
            />
          </div>
        </div>

        {error && <ErrorBanner message={error} onDismiss={onDismissError ?? (() => {})} />}

        <SheetFooter className="gap-2">
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={handleCopy} disabled={!payload}>
              Copy
            </Button>
            <Button variant="outline" onClick={() => void handleCopyImage()} disabled={!validScreenshot}>
              Copy Image
            </Button>
            <Button variant="outline" onClick={() => void handleSaveScreenshot()} disabled={!validScreenshot}>
              Save Screenshot
            </Button>
          </div>
          <Button className="w-full" onClick={handleAttach} disabled={!payload}>
            Attach to AI
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
