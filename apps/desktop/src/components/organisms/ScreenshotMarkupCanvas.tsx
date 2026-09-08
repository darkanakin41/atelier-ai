import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  MARKUP_COLORS,
  MARKUP_PIN_RADIUS,
  MARKUP_TEXT_FONT_SIZE,
  MARKUP_TEXT_MAX_LENGTH,
  pinNumber,
  svgPathForShape,
  type MarkupPoint,
  type MarkupShape,
} from "@/lib/markupShapes";

type LoadedImage = { source: string; width: number; height: number };

type Props = {
  dataUrl: string;
  shapes: MarkupShape[];
  draft: MarkupShape | null;
  editingTextIndex: number | null;
  onStrokeBegin: (point: MarkupPoint) => void;
  onStrokeExtend: (point: MarkupPoint) => void;
  onStrokeEnd: () => void;
  onStrokeCancel: () => void;
  onTextChange: (text: string) => void;
  onTextCommit: () => void;
  onTextCancel: () => void;
};

export function ScreenshotMarkupCanvas({
  dataUrl,
  shapes,
  draft,
  editingTextIndex,
  onStrokeBegin,
  onStrokeExtend,
  onStrokeEnd,
  onStrokeCancel,
  onTextChange,
  onTextCommit,
  onTextCancel,
}: Props) {
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // Which pointer owns the stroke, or null when none is in flight. Read back synchronously
  // within the same pointer sequence, so it can't live in state: a `draft` prop one render
  // behind would drop moves or replay an end that already happened. Holding the id rather than
  // a bare flag also keeps a second pointer — a right-click released mid-drag, a second finger —
  // from steering or ending a stroke it never started.
  const activePointerRef = useRef<number | null>(null);

  // Ignoring a load event for a screenshot that is no longer displayed keeps the viewBox and
  // the coordinate mapping from briefly describing the previous image after a re-grab.
  const natural = loaded?.source === dataUrl ? loaded : null;

  // A swap mid-drag unmounts the overlay, so the pointerup that would have ended the stroke
  // lands on nothing: without this the surface would still believe it is drawing, and the
  // half-drawn mark would be painted onto — and eventually committed against — the new image.
  useEffect(() => {
    if (activePointerRef.current === null) return;
    activePointerRef.current = null;
    onStrokeCancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUrl]);

  // The image is the wrapper's only in-flow child at `w-full` with auto height, so its box and
  // the overlay's are the same rectangle and the viewBox never letterboxes. Measuring the image
  // rather than the svg is therefore equivalent to getScreenCTM().inverse() here, and unlike it,
  // assertable in jsdom.
  function toImagePoint(e: PointerEvent<SVGSVGElement>, size: LoadedImage): MarkupPoint {
    const box = imgRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * size.width,
      y: ((e.clientY - box.top) / box.height) * size.height,
    };
  }

  function handlePointerDown(e: PointerEvent<SVGSVGElement>) {
    if (!natural || !e.isPrimary || e.button !== 0) return;
    // Capture keeps the move/up stream coming even when the drag leaves the image. The browser
    // releases it implicitly on pointerup and pointercancel, so nothing releases it by hand —
    // releasePointerCapture throws once the pointer is no longer active.
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerRef.current = e.pointerId;
    onStrokeBegin(toImagePoint(e, natural));
  }

  function handlePointerMove(e: PointerEvent<SVGSVGElement>) {
    if (!natural || e.pointerId !== activePointerRef.current) return;
    onStrokeExtend(toImagePoint(e, natural));
  }

  // A mouse keeps one pointerId across its buttons, so releasing a second button mid-drag raises
  // a pointerup for the drawing pointer while the drag is still going: the button has to be
  // checked too, or the stroke commits half-finished. pointercancel carries no button.
  function handlePointerUp(e: PointerEvent<SVGSVGElement>) {
    if (e.pointerId !== activePointerRef.current || e.button !== 0) return;
    activePointerRef.current = null;
    onStrokeEnd();
  }

  function handlePointerCancel(e: PointerEvent<SVGSVGElement>) {
    if (e.pointerId !== activePointerRef.current) return;
    activePointerRef.current = null;
    onStrokeCancel();
  }

  const rendered = draft ? [...shapes, draft] : shapes;
  const editingShape = editingTextIndex !== null ? shapes[editingTextIndex] : null;
  const editingTextInputRef = useRef<HTMLInputElement>(null);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  useEffect(() => {
    // Keyed on the index, not `editingShape` itself: onTextChange replaces
    // the shape on every keystroke (new object identity), which would
    // otherwise re-run this on every keystroke instead of once when text
    // editing begins. `shapesRef` reads the current shapes without making
    // this reactive to their (keystroke-driven) identity churn.
    if (editingTextIndex !== null && shapesRef.current[editingTextIndex]?.kind === "text") {
      editingTextInputRef.current?.focus();
    }
  }, [editingTextIndex]);

  return (
    <div className="relative w-full overflow-hidden rounded-md border border-border">
      <img
        ref={imgRef}
        src={dataUrl}
        alt="Captured screenshot of the selected element"
        className="block w-full"
        onLoad={(e) => setLoaded({ source: dataUrl, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
      />
      {natural && (
        <svg
          viewBox={`0 0 ${natural.width} ${natural.height}`}
          aria-label="Markup drawing surface"
          className="absolute inset-0 h-full w-full touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
        >
          {rendered.map((shape, i) => {
            if (shape.kind === "pin") {
              return (
                <g key={i} className="pointer-events-none">
                  <circle cx={shape.x} cy={shape.y} r={MARKUP_PIN_RADIUS} fill={MARKUP_COLORS[shape.color]} stroke="white" strokeWidth={1.5} />
                  <text x={shape.x} y={shape.y} textAnchor="middle" dominantBaseline="central" fill="white" fontSize={12} fontWeight="bold">
                    {pinNumber(rendered, i)}
                  </text>
                </g>
              );
            }
            if (shape.kind === "text") {
              // The shape being edited is represented by the input below instead.
              if (i === editingTextIndex) return null;
              return (
                <text
                  key={i}
                  x={shape.x}
                  y={shape.y}
                  fill={MARKUP_COLORS[shape.color]}
                  fontSize={MARKUP_TEXT_FONT_SIZE}
                  fontWeight={600}
                  stroke="white"
                  strokeWidth={3}
                  paintOrder="stroke"
                  className="pointer-events-none"
                >
                  {shape.text}
                </text>
              );
            }
            return (
              <path
                key={i}
                d={svgPathForShape(shape)}
                fill="none"
                stroke={MARKUP_COLORS[shape.color]}
                // In viewBox units, i.e. natural image pixels, so the on-screen stroke keeps the
                // same relative thickness as the one compositeMarkup burns into the export.
                strokeWidth={shape.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="pointer-events-none"
              />
            );
          })}
        </svg>
      )}
      {natural && editingShape?.kind === "text" && (
        <input
          aria-label="Annotation text"
          ref={editingTextInputRef}
          maxLength={MARKUP_TEXT_MAX_LENGTH}
          value={editingShape.text}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onTextCommit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onTextCancel();
            }
          }}
          onBlur={onTextCommit}
          className="absolute -translate-x-1/2 -translate-y-1/2 rounded-md border border-border bg-background px-1 text-xs text-foreground shadow-sm"
          style={{ left: `${(editingShape.x / natural.width) * 100}%`, top: `${(editingShape.y / natural.height) * 100}%` }}
        />
      )}
    </div>
  );
}
