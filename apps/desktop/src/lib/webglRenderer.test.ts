import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Terminal as XTerm } from "@xterm/xterm";

const hoisted = vi.hoisted(() => ({
  ctor: vi.fn(),
  dispose: vi.fn(),
  onContextLoss: vi.fn(),
}));

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    dispose = hoisted.dispose;
    onContextLoss = hoisted.onContextLoss;
    constructor() {
      hoisted.ctor();
    }
  },
}));

const { attachWebglRenderer } = await import("./webglRenderer");

function makeTerm() {
  return { loadAddon: vi.fn() } as unknown as XTerm;
}

describe("attachWebglRenderer", () => {
  beforeEach(() => {
    hoisted.ctor.mockReset();
    hoisted.dispose.mockReset();
    hoisted.onContextLoss.mockReset();
  });

  it("loads the WebGL addon onto the terminal", () => {
    const term = makeTerm();
    const addon = attachWebglRenderer(term);
    expect(addon).not.toBeNull();
    expect(term.loadAddon).toHaveBeenCalledWith(addon);
  });

  it("disposes the addon when the WebGL context is lost", () => {
    const term = makeTerm();
    attachWebglRenderer(term);
    expect(hoisted.onContextLoss).toHaveBeenCalledOnce();
    const onLoss = hoisted.onContextLoss.mock.calls[0][0] as () => void;
    expect(hoisted.dispose).not.toHaveBeenCalled();
    onLoss();
    expect(hoisted.dispose).toHaveBeenCalledOnce();
  });

  it("returns null and does not load anything when WebGL is unsupported", () => {
    hoisted.ctor.mockImplementationOnce(() => {
      throw new Error("WebGL2 not supported");
    });
    const term = makeTerm();
    expect(attachWebglRenderer(term)).toBeNull();
    expect(term.loadAddon).not.toHaveBeenCalled();
  });
});
