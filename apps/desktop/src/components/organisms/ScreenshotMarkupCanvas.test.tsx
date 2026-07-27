import { useEffect } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { ScreenshotMarkupCanvas } from "@/components/organisms/ScreenshotMarkupCanvas";
import { MARKUP_STROKE, type MarkupShape } from "@/lib/markupShapes";
import { useMarkupEditor, type MarkupTool } from "@/lib/useMarkupEditor";

const DATA_URL = "data:image/png;base64,AAAA";

// The image is displayed at half its natural size, so every asserted geometry below is the
// client coordinate doubled — proof the surface reports image pixels, not CSS pixels.
const NATURAL = { width: 800, height: 400 };
const BOX = { left: 100, top: 50, width: 400, height: 200 };

// fireEvent's PointerEvent init defaults isPrimary to false, which the surface ignores.
const PRIMARY = { pointerId: 1, isPrimary: true, button: 0 };

// pointercancel reports no button. Spelling it out keeps these cases honest: with `button: 0`
// they would still pass if someone gave handlePointerCancel the button check pointerup needs,
// which would stop cancellation working at all.
const CANCEL_BUTTON = { button: -1 };

beforeAll(() => {
  // jsdom does not implement it, and the surface relies on capture to survive a drag that
  // leaves the image.
  Element.prototype.setPointerCapture = vi.fn();
});

function callbacks() {
  return { onStrokeBegin: vi.fn(), onStrokeExtend: vi.fn(), onStrokeEnd: vi.fn(), onStrokeCancel: vi.fn() };
}

function MarkupHarness({ tool }: { tool: MarkupTool }) {
  const editor = useMarkupEditor();
  const { setTool } = editor;
  useEffect(() => setTool(tool), [setTool, tool]);
  return (
    <ScreenshotMarkupCanvas
      dataUrl={DATA_URL}
      shapes={editor.shapes}
      draft={editor.draft}
      onStrokeBegin={editor.beginStroke}
      onStrokeExtend={editor.extendStroke}
      onStrokeEnd={editor.endStroke}
      onStrokeCancel={editor.cancelStroke}
    />
  );
}

function loadSurface(container: HTMLElement): SVGSVGElement {
  const img = container.querySelector("img")!;
  Object.defineProperty(img, "naturalWidth", { value: NATURAL.width, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: NATURAL.height, configurable: true });
  img.getBoundingClientRect = () => ({ ...BOX, right: BOX.left + BOX.width, bottom: BOX.top + BOX.height, x: BOX.left, y: BOX.top, toJSON: () => ({}) });
  fireEvent.load(img);
  return container.querySelector("svg")!;
}

function paths(container: HTMLElement): SVGPathElement[] {
  return [...container.querySelectorAll("path")];
}

describe("ScreenshotMarkupCanvas", () => {
  it("renders no overlay until the image reports its natural size", () => {
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...callbacks()} />);

    expect(container.querySelector("svg")).toBeNull();
  });

  it("sizes the viewBox to the natural image pixels", () => {
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...callbacks()} />);

    expect(loadSurface(container)).toHaveAttribute("viewBox", "0 0 800 400");
  });

  it("drops the overlay when the screenshot is replaced, rather than reusing stale dimensions", () => {
    const { container, rerender } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...callbacks()} />);
    loadSurface(container);

    rerender(<ScreenshotMarkupCanvas dataUrl="data:image/png;base64,BBBB" shapes={[]} draft={null} {...callbacks()} />);

    expect(container.querySelector("svg")).toBeNull();
  });

  it("cancels an in-flight stroke when the screenshot is replaced mid-drag", () => {
    const handlers = callbacks();
    const { container, rerender } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    fireEvent.pointerDown(loadSurface(container), { ...PRIMARY, clientX: 110, clientY: 60 });

    rerender(<ScreenshotMarkupCanvas dataUrl="data:image/png;base64,BBBB" shapes={[]} draft={null} {...handlers} />);

    expect(handlers.onStrokeCancel).toHaveBeenCalledOnce();

    // The stroke must not resume on the replacement image without a fresh press.
    const next = loadSurface(container);
    fireEvent.pointerMove(next, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerUp(next, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(handlers.onStrokeExtend).not.toHaveBeenCalled();
    expect(handlers.onStrokeEnd).not.toHaveBeenCalled();
  });

  it("reports pointer coordinates in image pixels", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(handlers.onStrokeBegin).toHaveBeenCalledWith({ x: 20, y: 20 });
    expect(handlers.onStrokeExtend).toHaveBeenCalledWith({ x: expect.closeTo(220), y: expect.closeTo(220) });
    expect(handlers.onStrokeEnd).toHaveBeenCalledOnce();
  });

  it("ignores a non-primary pointer and a non-left button", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { pointerId: 2, isPrimary: false, button: 0, clientX: 110, clientY: 60 });
    fireEvent.pointerDown(svg, { pointerId: 1, isPrimary: true, button: 2, clientX: 110, clientY: 60 });

    expect(handlers.onStrokeBegin).not.toHaveBeenCalled();
  });

  it("ignores pointer events that are not part of a stroke", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerCancel(svg, { ...PRIMARY, ...CANCEL_BUTTON });

    expect(handlers.onStrokeExtend).not.toHaveBeenCalled();
    expect(handlers.onStrokeEnd).not.toHaveBeenCalled();
    expect(handlers.onStrokeCancel).not.toHaveBeenCalled();
  });

  it("ends a stroke only once, so a trailing cancel is not replayed", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerCancel(svg, { ...PRIMARY, ...CANCEL_BUTTON });

    expect(handlers.onStrokeEnd).toHaveBeenCalledOnce();
    expect(handlers.onStrokeCancel).not.toHaveBeenCalled();
  });

  it("keeps drawing when a second button is released mid-drag", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    // A mouse reuses one pointerId across its buttons, so a right-click released mid-drag raises
    // a pointerup for the very pointer that is drawing.
    fireEvent.pointerUp(svg, { pointerId: 1, isPrimary: true, button: 2, clientX: 160, clientY: 110 });

    expect(handlers.onStrokeEnd).not.toHaveBeenCalled();

    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(handlers.onStrokeExtend).toHaveBeenCalledWith({ x: expect.closeTo(220), y: expect.closeTo(220) });
    expect(handlers.onStrokeEnd).toHaveBeenCalledOnce();
  });

  it("ignores a second pointer's move and release while a stroke is in flight", () => {
    const handlers = callbacks();
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={[]} draft={null} {...handlers} />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    const second = { pointerId: 2, isPrimary: false, button: 0 };
    fireEvent.pointerMove(svg, { ...second, clientX: 300, clientY: 200 });
    fireEvent.pointerUp(svg, { ...second, clientX: 300, clientY: 200 });
    fireEvent.pointerCancel(svg, { ...second, ...CANCEL_BUTTON });

    expect(handlers.onStrokeExtend).not.toHaveBeenCalled();
    expect(handlers.onStrokeEnd).not.toHaveBeenCalled();
    expect(handlers.onStrokeCancel).not.toHaveBeenCalled();

    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(handlers.onStrokeEnd).toHaveBeenCalledOnce();
  });

  it("commits a rectangle in image-pixel space over a synthetic drag", () => {
    const { container } = render(<MarkupHarness tool="rect" />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    expect(paths(container)).toHaveLength(1);

    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(paths(container).map((p) => p.getAttribute("d"))).toEqual(["M 20 20 H 220 V 220 H 20 Z"]);
  });

  it("commits an arrow over a synthetic drag", () => {
    const { container } = render(<MarkupHarness tool="arrow" />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 60 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 60 });

    expect(paths(container)[0].getAttribute("d")).toMatch(/^M 20 20 L 220 20 M /);
  });

  it("commits a freehand stroke over a synthetic drag", () => {
    const { container } = render(<MarkupHarness tool="freehand" />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 160, clientY: 110 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 210, clientY: 160 });

    expect(paths(container)[0].getAttribute("d")).toBe("M 20 20 L 120 120 L 220 220");
  });

  it("discards the in-flight shape when the interaction is cancelled", () => {
    const { container } = render(<MarkupHarness tool="rect" />);
    const svg = loadSurface(container);

    fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 110, clientY: 60 });
    fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 210, clientY: 160 });
    fireEvent.pointerCancel(svg, { ...PRIMARY, ...CANCEL_BUTTON });

    expect(paths(container)).toHaveLength(0);
  });

  it("keeps every mark transparent to pointers and strokes it in viewBox units", () => {
    const shapes: MarkupShape[] = [
      { kind: "rect", x: 0, y: 0, width: 10, height: 10 },
      { kind: "arrow", x1: 0, y1: 0, x2: 10, y2: 10 },
      {
        kind: "freehand",
        points: [
          { x: 0, y: 0 },
          { x: 5, y: 5 },
        ],
      },
    ];
    const { container } = render(<ScreenshotMarkupCanvas dataUrl={DATA_URL} shapes={shapes} draft={null} {...callbacks()} />);
    loadSurface(container);

    const rendered = paths(container);
    expect(rendered).toHaveLength(3);
    for (const path of rendered) {
      expect(path).toHaveClass("pointer-events-none");
      expect(path).toHaveAttribute("stroke-width", String(MARKUP_STROKE.width));
      expect(path).toHaveAttribute("stroke", MARKUP_STROKE.color);
    }
  });
});
