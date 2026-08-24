import { describe, it, expect, vi, afterEach } from "vitest";
import { compositeAnnotatedPng, drawShapesToContext } from "./compositeMarkup";
import { MARKUP_ARROW_HEAD_SIZE, MARKUP_COLORS, MARKUP_PIN_RADIUS, arrowHeadPoints, type MarkupShape } from "./markupShapes";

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
    fillStyle: "",
    lineWidth: 0,
    lineCap: "",
    lineJoin: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    save: record("save"),
    restore: record("restore"),
    beginPath: record("beginPath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    arc: record("arc"),
    stroke: record("stroke"),
    fill: record("fill"),
    strokeRect: record("strokeRect"),
    strokeText: record("strokeText"),
    fillText: record("fillText"),
    drawImage: record("drawImage"),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, style: ctx };
}

describe("drawShapesToContext", () => {
  it("sets the shared line cap/join inside a save/restore pair, with no shapes to draw", () => {
    const { ctx, calls, style } = mockContext();
    drawShapesToContext(ctx, []);
    expect(style.lineCap).toBe("round");
    expect(style.lineJoin).toBe("round");
    expect(calls).toEqual([["save"], ["restore"]]);
  });

  it("strokes a rectangle in its own colour and width, without opening a path", () => {
    const { ctx, calls, style } = mockContext();
    drawShapesToContext(ctx, [{ kind: "rect", x: 1, y: 2, width: 3, height: 4, color: "blue", strokeWidth: 5 }]);
    expect(style.strokeStyle).toBe(MARKUP_COLORS.blue);
    expect(style.lineWidth).toBe(5);
    expect(calls).toEqual([["save"], ["strokeRect", 1, 2, 3, 4], ["restore"]]);
  });

  it("strokes an arrow shaft and head, sized by MARKUP_ARROW_HEAD_SIZE, in one path", () => {
    const { ctx, calls } = mockContext();
    const [a, b] = arrowHeadPoints(0, 0, 100, 0, MARKUP_ARROW_HEAD_SIZE);
    drawShapesToContext(ctx, [{ kind: "arrow", x1: 0, y1: 0, x2: 100, y2: 0, color: "orange", strokeWidth: 2 }]);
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
        color: "orange",
        strokeWidth: 2,
      },
    ]);
    expect(calls).toEqual([["save"], ["beginPath"], ["moveTo", 1, 1], ["lineTo", 2, 2], ["lineTo", 3, 3], ["stroke"], ["restore"]]);
  });

  it("draws a single-point freehand stroke as a zero-length segment", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "freehand", points: [{ x: 5, y: 6 }], color: "orange", strokeWidth: 2 }]);
    expect(calls).toEqual([["save"], ["beginPath"], ["moveTo", 5, 6], ["lineTo", 5, 6], ["stroke"], ["restore"]]);
  });

  it("skips a freehand stroke with no points", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "freehand", points: [], color: "orange", strokeWidth: 2 }]);
    expect(calls).toEqual([["save"], ["restore"]]);
  });

  it("draws a pin as a filled, numbered circle", () => {
    const { ctx, calls, style } = mockContext();
    drawShapesToContext(ctx, [{ kind: "pin", x: 10, y: 20, color: "red" }]);
    expect(calls).toEqual([
      ["save"],
      ["beginPath"],
      ["arc", 10, 20, MARKUP_PIN_RADIUS, 0, Math.PI * 2],
      ["fill"],
      ["stroke"],
      ["fillText", "1", 10, 20],
      ["restore"],
    ]);
    // The white numeral is drawn last, so this only asserts the final fillStyle — the pin
    // circle's own colour is exercised by the fill() call happening before it flips to white.
    expect(style.fillStyle).toBe("#ffffff");
  });

  it("numbers a second pin 2, ignoring other shape kinds in between", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [
      { kind: "rect", x: 0, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 },
      { kind: "pin", x: 1, y: 1, color: "orange" },
      { kind: "pin", x: 2, y: 2, color: "orange" },
    ]);
    const fillTextCalls = calls.filter(([name]) => name === "fillText");
    expect(fillTextCalls).toEqual([
      ["fillText", "1", 1, 1],
      ["fillText", "2", 2, 2],
    ]);
  });

  it("draws text with a white outline for contrast, then the fill in its own colour", () => {
    const { ctx, calls } = mockContext();
    drawShapesToContext(ctx, [{ kind: "text", x: 3, y: 4, text: "hello", color: "blue" }]);
    expect(calls).toEqual([["save"], ["strokeText", "hello", 3, 4], ["fillText", "hello", 3, 4], ["restore"]]);
  });

  it("replays every shape in order", () => {
    const { ctx, calls } = mockContext();
    const shapes: MarkupShape[] = [
      { kind: "rect", x: 0, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 },
      { kind: "freehand", points: [{ x: 2, y: 2 }], color: "orange", strokeWidth: 2 },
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

    await expect(compositeAnnotatedPng(PNG, [{ kind: "rect", x: 1, y: 2, width: 3, height: 4, color: "orange", strokeWidth: 2 }])).resolves.toBe(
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
    await expect(
      compositeAnnotatedPng(PNG, [{ kind: "rect", x: 0, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 }]),
    ).rejects.toThrow(/Failed to decode the screenshot/);
  });

  it("rejects when no 2D context is available", async () => {
    stubImage("load");
    stubCanvas(null);
    await expect(
      compositeAnnotatedPng(PNG, [{ kind: "rect", x: 0, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 }]),
    ).rejects.toThrow(/2D canvas context/);
  });
});
