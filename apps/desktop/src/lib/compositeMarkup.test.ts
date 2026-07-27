import { describe, it, expect, vi, afterEach } from "vitest";
import { compositeAnnotatedPng, drawShapesToContext } from "./compositeMarkup";
import { MARKUP_STROKE, arrowHeadPoints, type MarkupShape } from "./markupShapes";

type Call = [string, ...unknown[]];

function mockContext() {
  const calls: Call[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const ctx = {
    strokeStyle: "",
    lineWidth: 0,
    lineCap: "",
    lineJoin: "",
    save: record("save"),
    restore: record("restore"),
    beginPath: record("beginPath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    stroke: record("stroke"),
    strokeRect: record("strokeRect"),
    drawImage: record("drawImage"),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, style: ctx };
}

describe("drawShapesToContext", () => {
  it("applies the shared stroke style inside a save/restore pair", () => {
    const { ctx, calls, style } = mockContext();
    drawShapesToContext(ctx, []);
    expect(style.strokeStyle).toBe(MARKUP_STROKE.color);
    expect(style.lineWidth).toBe(MARKUP_STROKE.width);
    expect(style.lineCap).toBe("round");
    expect(style.lineJoin).toBe("round");
    expect(calls).toEqual([["save"], ["restore"]]);
  });

  it("strokes a rectangle without opening a path", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "rect", x: 1, y: 2, width: 3, height: 4 }]);
    expect(calls).toEqual([["save"], ["strokeRect", 1, 2, 3, 4], ["restore"]]);
  });

  it("strokes an arrow shaft and head in one path", () => {
    const { ctx, calls } = mockContext();
    const [a, b] = arrowHeadPoints(0, 0, 100, 0, MARKUP_STROKE.arrowHeadSize);
    drawShapesToContext(ctx, [{ kind: "arrow", x1: 0, y1: 0, x2: 100, y2: 0 }]);
    expect(calls).toEqual([
      ["save"],
      ["beginPath"],
      ["moveTo", 0, 0],
      ["lineTo", 100, 0],
      ["moveTo", a.x, a.y],
      ["lineTo", 100, 0],
      ["lineTo", b.x, b.y],
      ["stroke"],
      ["restore"],
    ]);
  });

  it("chains freehand points into linetos", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [
      {
        kind: "freehand",
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
      },
    ]);
    expect(calls).toEqual([["save"], ["beginPath"], ["moveTo", 1, 1], ["lineTo", 2, 2], ["lineTo", 3, 3], ["stroke"], ["restore"]]);
  });

  it("draws a single-point freehand stroke as a zero-length segment", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "freehand", points: [{ x: 5, y: 6 }] }]);
    expect(calls).toEqual([["save"], ["beginPath"], ["moveTo", 5, 6], ["lineTo", 5, 6], ["stroke"], ["restore"]]);
  });

  it("skips a freehand stroke with no points", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "freehand", points: [] }]);
    expect(calls).toEqual([["save"], ["restore"]]);
  });

  it("replays every shape in order", () => {
    const { ctx, calls } = mockContext();
    const shapes: MarkupShape[] = [
      { kind: "rect", x: 0, y: 0, width: 1, height: 1 },
      { kind: "freehand", points: [{ x: 2, y: 2 }] },
    ];
    drawShapesToContext(ctx, shapes);
    expect(calls.map(([name]) => name)).toEqual(["save", "strokeRect", "beginPath", "moveTo", "lineTo", "stroke", "restore"]);
  });
});

const PNG = "data:image/png;base64,AAAA";

function stubImage(behaviour: "load" | "error") {
  const loaded: string[] = [];
  class StubImage {
    naturalWidth = 320;
    naturalHeight = 200;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(value: string) {
      loaded.push(value);
      queueMicrotask(() => (behaviour === "load" ? this.onload?.() : this.onerror?.()));
    }
  }
  vi.stubGlobal("Image", StubImage);
  return loaded;
}

function stubCanvas(context: CanvasRenderingContext2D | null) {
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toDataURL: vi.fn(() => "data:image/png;base64,COMPOSITED"),
  };
  const original = document.createElement.bind(document);
  const createElement = vi
    .spyOn(document, "createElement")
    .mockImplementation((tag: string) => (tag === "canvas" ? (canvas as unknown as HTMLCanvasElement) : original(tag)));
  return { canvas, createElement };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("compositeAnnotatedPng", () => {
  it("returns the input untouched when there are no shapes", async () => {
    const createElement = vi.spyOn(document, "createElement");
    await expect(compositeAnnotatedPng(PNG, [])).resolves.toBe(PNG);
    expect(createElement).not.toHaveBeenCalled();
  });

  it("sizes the canvas to the image's natural pixels and replays the shapes over it", async () => {
    const loaded = stubImage("load");
    const { ctx, calls } = mockContext();
    const { canvas, createElement } = stubCanvas(ctx);

    await expect(compositeAnnotatedPng(PNG, [{ kind: "rect", x: 1, y: 2, width: 3, height: 4 }])).resolves.toBe(
      "data:image/png;base64,COMPOSITED",
    );

    expect(loaded).toEqual([PNG]);
    expect(createElement).toHaveBeenCalledWith("canvas");
    expect(canvas.width).toBe(320);
    expect(canvas.height).toBe(200);
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/png");
    expect(calls[0][0]).toBe("drawImage");
    expect(calls.map(([name]) => name)).toContain("strokeRect");
  });

  it("rejects when the screenshot fails to decode", async () => {
    stubImage("error");
    await expect(compositeAnnotatedPng(PNG, [{ kind: "rect", x: 0, y: 0, width: 1, height: 1 }])).rejects.toThrow(
      /Failed to decode the screenshot/,
    );
  });

  it("rejects when no 2D context is available", async () => {
    stubImage("load");
    stubCanvas(null);
    await expect(compositeAnnotatedPng(PNG, [{ kind: "rect", x: 0, y: 0, width: 1, height: 1 }])).rejects.toThrow(
      /2D canvas context/,
    );
  });
});
