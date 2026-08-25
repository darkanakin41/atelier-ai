import { useEffect, useId, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeImage } from "@tauri-apps/plugin-clipboard-manager";
import {
  BrowserGrabScreenshotSchema,
  GRAB_BUDGET,
  type BrowserGrabPayload,
  type BrowserGrabScreenshot,
  type GrabIntent,
  type GrabPriority,
} from "@atelier/shared";
import { buildGrabPayload, type GrabPageContext } from "@/lib/buildGrabPayload";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import { defaultScreenshotFilename } from "@/lib/screenshotFilename";
import { base64ByteLength, base64ToBytes, dataUrlToBase64 } from "@/lib/dataUrlBase64";
import { compositeAnnotatedPng } from "@/lib/compositeMarkup";
import { useMarkupEditor } from "@/lib/useMarkupEditor";
import { parseError } from "@/lib/error";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";
import { useWorkspaces } from "@/store/workspaces";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { MarkupToolbar } from "@/components/molecules/MarkupToolbar";
import { ScreenshotMarkupCanvas } from "@/components/organisms/ScreenshotMarkupCanvas";

const SCREENSHOT_FILTER = { name: "PNG Image", extensions: ["png"] };

const OVER_BUDGET_LIMIT_MIB = GRAB_BUDGET.maxScreenshotBytes / (1024 * 1024);

// Save Screenshot / Copy Image keep the original per the settled over-budget policy (#209: error
// and keep the raw crop, no downscale) — Copy / Attach to AI don't, because handing the agent an
// unannotated image is worse than sending nothing (#318). Two outcomes, two messages.
const OVER_BUDGET_KEPT_ORIGINAL_MESSAGE =
  `The annotated screenshot is larger than the ${OVER_BUDGET_LIMIT_MIB} MiB limit — ` +
  "the original, un-annotated capture was used instead. Remove some marks and try again.";
const OVER_BUDGET_NOT_SENT_MESSAGE =
  `The annotated screenshot is larger than the ${OVER_BUDGET_LIMIT_MIB} MiB limit — nothing was sent. ` +
  "Remove some marks and try again.";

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
  // The pty id and display label of the pane Attach would deliver to — null
  // when there's no such pane (nothing focused yet), which disables Attach
  // instead of letting it fail on click (#328).
  attachTargetPtyId?: string | null;
  attachTargetLabel?: string | null;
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
  attachTargetPtyId = null,
  attachTargetLabel = null,
  onError,
  error,
  onDismissError,
}: Props) {
  const [intent, setIntent] = useState<GrabIntent>(DEFAULT_INTENT);
  const [priority, setPriority] = useState<GrabPriority>(DEFAULT_PRIORITY);
  const [userComment, setUserComment] = useState("");
  const [annotating, setAnnotating] = useState(false);
  const markup = useMarkupEditor();
  const setAttachHoverTarget = useWorkspaces((s) => s.setAttachHoverTarget);

  // Clears the hover highlight if the sheet closes (or unmounts) while the
  // Attach button is still hovered — otherwise the pane would stay
  // highlighted with no button left to explain why.
  useEffect(() => {
    if (!open) setAttachHoverTarget(null);
  }, [open, setAttachHoverTarget]);
  useEffect(() => () => setAttachHoverTarget(null), [setAttachHoverTarget]);

  // The sheet doesn't unmount between selections while grab mode stays armed (only
  // `selection`'s reference changes), so without this the intent/priority/comment/markup from
  // a previously grabbed element would leak into the next one.
  useEffect(() => {
    setIntent(DEFAULT_INTENT);
    setPriority(DEFAULT_PRIORITY);
    setUserComment("");
    setAnnotating(false);
    markup.clear();
    // Collapsing unmounts the drawing surface, which is what would otherwise have cancelled an
    // in-flight stroke; a selection carrying no screenshot unmounts it before it ever runs.
    markup.cancelStroke();
    // `markup`'s actions are re-created every render, so listing them here would re-run the
    // reset on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  const baseId = useId();
  const intentId = `${baseId}-intent`;
  const priorityId = `${baseId}-priority`;
  const commentId = `${baseId}-comment`;

  const screenshotValidation = selection.screenshot ? BrowserGrabScreenshotSchema.safeParse(selection.screenshot) : null;
  const validScreenshot = screenshotValidation?.success ? screenshotValidation.data : null;

  // Backs the Copy/Attach enabled state only. What is actually delivered is rebuilt at click
  // time with the composited screenshot — markup can only shrink what validates, never grow it.
  const payload = useMemo(
    () => buildGrabPayload(selection, pageContext, intent, priority, userComment),
    [selection, pageContext, intent, priority, userComment],
  );

  // Verbatim preview of what Attach/Copy actually ship — rendered from the same formatter so
  // there is no separate "preview" rendering that could drift from the real payload (#329).
  // `payload` never carries the composited image (that only happens at delivery time, since
  // compositing is expensive), but the "Annotated screenshot" vs. "Screenshot" wording only
  // depends on the `annotated` flag, not the pixels — so the flag alone is overridden here to
  // keep the wording honest about markup without paying for a canvas re-encode on every
  // keystroke.
  const previewMarkdown = useMemo(() => {
    if (!payload) return null;
    if (!validScreenshot || markup.shapes.length === 0) return formatGrabPayloadAsMarkdown(payload);
    const previewPayload = buildGrabPayload(selection, pageContext, intent, priority, userComment, {
      screenshotOverride: { ...validScreenshot, annotated: true },
    });
    return previewPayload ? formatGrabPayloadAsMarkdown(previewPayload) : formatGrabPayloadAsMarkdown(payload);
  }, [payload, validScreenshot, markup.shapes.length, selection, pageContext, intent, priority, userComment]);

  // The single point every delivery path composites through, so Save Screenshot, Copy Image,
  // Copy and Attach all ship the same bytes. The composite is re-validated instead of reusing
  // the crop's byteSize because toDataURL re-encodes from RGBA and can push a PNG that fitted
  // the budget past it. Over budget errors — settled policy (#209): no downscale, no
  // lower-quality re-encode, no dropping marks to fit. What each caller does about it differs:
  // see the `overBudget` handling in deliverPayload and exportAnnotated below.
  async function annotatedForDelivery(source: BrowserGrabScreenshot): Promise<{ screenshot: BrowserGrabScreenshot; overBudget: boolean }> {
    if (markup.shapes.length === 0) return { screenshot: source, overBudget: false };

    const dataUrl = await compositeAnnotatedPng(source.dataUrl, markup.shapes);
    const composited = BrowserGrabScreenshotSchema.safeParse({
      dataUrl,
      byteSize: base64ByteLength(dataUrlToBase64(dataUrl)),
      annotated: true,
    });
    if (composited.success) return { screenshot: composited.data, overBudget: false };

    return { screenshot: source, overBudget: true };
  }

  async function deliverPayload(send: (payload: BrowserGrabPayload) => void) {
    try {
      // Dismissed up front, not on success: a banner raised further down — the over-budget
      // notice, or the delivery handler's own failure — describes this very attempt, so
      // clearing afterwards would wipe the message the user needs to see.
      onDismissError?.();
      const { screenshot: screenshotOverride, overBudget } = validScreenshot
        ? await annotatedForDelivery(validScreenshot)
        : { screenshot: null, overBudget: false };
      if (overBudget) {
        onError?.(OVER_BUDGET_NOT_SENT_MESSAGE);
        return;
      }
      const delivered = buildGrabPayload(selection, pageContext, intent, priority, userComment, { screenshotOverride });
      if (delivered) send(delivered);
    } catch (e) {
      onError?.(parseError(e));
    }
  }

  // Save Screenshot and Copy Image put the same bytes in different places; sharing the
  // composite-act-report sequence is what stops them drifting onto different images or
  // different error behaviour. Landing the bytes is invisible to the user, so a banner from an
  // earlier attempt would still read as the current state — except the over-budget one just
  // raised, which describes exactly what was written.
  async function exportAnnotated(source: BrowserGrabScreenshot, write: (dataUrl: string) => Promise<unknown>) {
    try {
      const { screenshot, overBudget } = await annotatedForDelivery(source);
      await write(screenshot.dataUrl);
      if (overBudget) onError?.(OVER_BUDGET_KEPT_ORIGINAL_MESSAGE);
      else onDismissError?.();
    } catch (e) {
      onError?.(parseError(e));
    }
  }

  async function handleSaveScreenshot() {
    if (!validScreenshot) return;
    // Reported here rather than inside exportAnnotated so that nothing is composited until a
    // path exists — cancelling the dialog then costs no canvas re-encode.
    const path = await saveDialog({ defaultPath: defaultScreenshotFilename(pageContext.url), filters: [SCREENSHOT_FILTER] }).catch(
      (e) => void onError?.(parseError(e)),
    );
    if (!path) return;
    await exportAnnotated(validScreenshot, (dataUrl) => invoke("write_binary_file", { path, base64Data: dataUrlToBase64(dataUrl) }));
  }

  // The PNG bytes go straight to tauri's JsImage, which only decodes them with the
  // `image-png` cargo feature on — see the note next to it in Cargo.toml.
  async function handleCopyImage() {
    if (!validScreenshot) return;
    await exportAnnotated(validScreenshot, (dataUrl) => writeImage(base64ToBytes(dataUrlToBase64(dataUrl))));
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className={cn("w-full", annotating ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <SheetHeader>
          <SheetTitle>Grabbed element</SheetTitle>
          <SheetDescription>Review the captured element, pick an intent and priority, then attach or copy it.</SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
          {validScreenshot && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Eyebrow tone="field">Screenshot</Eyebrow>
                <div className="flex items-center gap-2">
                  {annotating && (
                    <MarkupToolbar
                      tool={markup.tool}
                      onToolChange={markup.setTool}
                      color={markup.color}
                      onColorChange={markup.setColor}
                      strokeWidth={markup.strokeWidth}
                      onStrokeWidthChange={markup.setStrokeWidth}
                      onUndo={markup.undo}
                      onRedo={markup.redo}
                      onClear={markup.clear}
                      canUndo={markup.canUndo}
                      canRedo={markup.canRedo}
                    />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant={annotating ? "secondary" : "outline"}
                    aria-pressed={annotating}
                    onClick={() => {
                      // Toggling off unmounts the drawing surface, so a stroke still in flight
                      // would never receive its pointerup and would reappear as a stale draft.
                      markup.cancelStroke();
                      setAnnotating((on) => !on);
                    }}
                  >
                    {/* The collapsed preview shows the raw crop while the marks it hides are
                        still burned into every export, so the count is what keeps that state
                        honest about what will actually ship. */}
                    {markup.shapes.length > 0 ? `Annotate (${markup.shapes.length})` : "Annotate"}
                  </Button>
                </div>
              </div>

              {/* No height cap while annotating: the overlay maps pointers through the <img>'s
                  box, which only matches the svg's while the image is free to take its natural
                  aspect ratio. */}
              {annotating ? (
                <>
                  <ScreenshotMarkupCanvas
                    dataUrl={validScreenshot.dataUrl}
                    shapes={markup.shapes}
                    draft={markup.draft}
                    editingTextIndex={markup.editingTextIndex}
                    onStrokeBegin={markup.beginStroke}
                    onStrokeExtend={markup.extendStroke}
                    onStrokeEnd={markup.endStroke}
                    onStrokeCancel={markup.cancelStroke}
                    onTextChange={markup.updateText}
                    onTextCommit={markup.commitText}
                    onTextCancel={markup.cancelText}
                  />
                  {/* The canvas is pointer-only (#344) — marks can't be placed or removed from
                      the keyboard. Naming that here, rather than only in code comments, is what
                      keeps it from reading as a silent gap: annotation is strictly optional, so
                      no task is blocked by it. */}
                  <p className="font-mono text-micro text-muted-foreground">
                    Annotation is optional — Copy and Attach work with or without marks.
                  </p>
                </>
              ) : (
                <img
                  src={validScreenshot.dataUrl}
                  alt="Captured screenshot of the selected element"
                  className="max-h-48 w-full rounded-md border border-border object-contain"
                />
              )}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <Eyebrow tone="field">Page</Eyebrow>
            <TruncatedText value={pageContext.title || pageContext.url} className="font-mono text-xs text-foreground" />
            {pageContext.title && (
              <TruncatedText value={pageContext.url} className="font-mono text-micro text-muted-foreground" />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <Eyebrow tone="field">Selected element</Eyebrow>
            <TruncatedText value={selection.selector} className="font-mono text-xs text-foreground" />
            <span className="font-mono text-micro text-muted-foreground">
              role: {selection.accessibility.role ?? "—"} · name: {selection.accessibility.accessibleName ?? "—"} ·{" "}
              {Math.round(selection.width)}×{Math.round(selection.height)}
            </span>
            {selection.reactComponentName && (
              <TruncatedText
                value={`component: ${selection.reactComponentName}${selection.reactSourceFile ? ` (${selection.reactSourceFile})` : ""}`}
                className="font-mono text-micro text-muted-foreground"
              />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <Eyebrow tone="field">HTML snippet</Eyebrow>
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/30 p-2 font-mono text-micro text-foreground">
              <code>{selection.htmlSnippet}</code>
            </pre>
          </div>

          <details className="flex flex-col gap-1">
            <summary className="cursor-pointer">
              <Eyebrow tone="field">Computed styles</Eyebrow>
            </summary>
            <ul className="grid grid-cols-2 gap-x-2 gap-y-0.5 pt-1">
              {Object.entries(selection.computedStyles).map(([key, value]) => (
                <li key={key}>
                  <TruncatedText value={`${key}: ${value}`} className="block font-mono text-micro text-muted-foreground" />
                </li>
              ))}
            </ul>
          </details>

          {selection.nearbyText.length > 0 && (
            <div className="flex flex-col gap-1">
              <Eyebrow tone="field">Nearby text</Eyebrow>
              <ul className="flex flex-col gap-0.5">
                {selection.nearbyText.map((text, i) => (
                  <li key={i}>
                    <TruncatedText value={text} className="block font-mono text-micro text-muted-foreground" />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Eyebrow as={Label} htmlFor={intentId} tone="field">
              Intent
            </Eyebrow>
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
            <Eyebrow as={Label} htmlFor={priorityId} tone="field">
              Priority
            </Eyebrow>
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
            <Eyebrow as={Label} htmlFor={commentId} tone="field">
              Comment
            </Eyebrow>
            <Textarea
              id={commentId}
              value={userComment}
              onChange={(e) => setUserComment(e.target.value)}
              maxLength={GRAB_BUDGET.maxUserCommentLength}
              placeholder="Add context for the agent…"
              className="font-mono text-xs"
            />
          </div>

          {previewMarkdown && (
            <details className="flex flex-col gap-1" open>
              <summary className="cursor-pointer">
                <Eyebrow tone="field">Preview message</Eyebrow>
              </summary>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/30 p-2 pt-1 font-mono text-micro text-foreground">
                <code>{previewMarkdown}</code>
              </pre>
            </details>
          )}
        </div>

        {error && <ErrorBanner message={error} onDismiss={onDismissError} />}

        <SheetFooter className="gap-2">
          <p className="font-mono text-micro text-muted-foreground">
            Attach inserts this into the focused pane — it is not sent until you submit it there.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => void deliverPayload(onCopy)} disabled={!payload}>
              Copy
            </Button>
            <Button variant="outline" onClick={() => void handleCopyImage()} disabled={!validScreenshot}>
              Copy Image
            </Button>
            <Button variant="outline" onClick={() => void handleSaveScreenshot()} disabled={!validScreenshot}>
              Save Screenshot
            </Button>
          </div>
          <div className="flex w-full flex-col gap-1">
            <Button
              className="w-full"
              onClick={() => void deliverPayload(onAttach)}
              disabled={!payload || !attachTargetPtyId}
              onMouseEnter={() => attachTargetPtyId && setAttachHoverTarget(attachTargetPtyId)}
              onMouseLeave={() => setAttachHoverTarget(null)}
            >
              {attachTargetLabel ? `Attach to ${attachTargetLabel}` : "Attach to AI"}
            </Button>
            {!attachTargetPtyId && (
              <p className="text-center font-mono text-micro text-muted-foreground">
                Focus a terminal pane first
              </p>
            )}
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
