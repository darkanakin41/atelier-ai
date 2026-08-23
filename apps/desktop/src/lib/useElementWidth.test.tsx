import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { act } from "react";
import { useElementWidth } from "@/lib/useElementWidth";

type ResizeCallback = (entries: { contentRect: { width: number } }[]) => void;

const { resizeCallbacks } = vi.hoisted(() => ({
  resizeCallbacks: [] as ResizeCallback[],
}));

class FakeResizeObserver {
  constructor(callback: ResizeCallback) {
    resizeCallbacks.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

beforeEach(() => {
  resizeCallbacks.length = 0;
});

function Probe() {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  return <div ref={ref}>{width === null ? "unmeasured" : `width:${width}`}</div>;
}

// Mirrors DiffPanel's real mount order: the measured element only enters the
// DOM once `show` flips true (e.g. a loading branch resolving), so the ref
// callback fires with `null` on first mount and with a real node later.
function ConditionalProbe({ show }: { show: boolean }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  return show ? <div ref={ref}>{width === null ? "unmeasured" : `width:${width}`}</div> : <span>not shown</span>;
}

describe("useElementWidth", () => {
  it("starts unmeasured before the ResizeObserver reports anything", () => {
    render(<Probe />);
    expect(screen.getByText("unmeasured")).toBeInTheDocument();
    expect(resizeCallbacks.length).toBe(1);
  });

  it("updates to the reported contentRect width", () => {
    render(<Probe />);
    act(() => {
      resizeCallbacks[0]([{ contentRect: { width: 650 } }]);
    });
    expect(screen.getByText("width:650")).toBeInTheDocument();
  });

  it("disconnects the observer on unmount", () => {
    const disconnect = vi.spyOn(FakeResizeObserver.prototype, "disconnect");
    const { unmount } = render(<Probe />);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("does not observe anything while the measured element hasn't mounted yet", () => {
    render(<ConditionalProbe show={false} />);
    expect(resizeCallbacks.length).toBe(0);
  });

  it("attaches the observer once the ref callback fires with a real element that mounted after the initial render", () => {
    const { rerender } = render(<ConditionalProbe show={false} />);
    expect(resizeCallbacks.length).toBe(0);

    rerender(<ConditionalProbe show={true} />);
    expect(resizeCallbacks.length).toBe(1);

    act(() => {
      resizeCallbacks[0]([{ contentRect: { width: 400 } }]);
    });
    expect(screen.getByText("width:400")).toBeInTheDocument();
  });

  it("disconnects the old observer and attaches a new one when the element unmounts and remounts", () => {
    const disconnect = vi.spyOn(FakeResizeObserver.prototype, "disconnect");
    const { rerender } = render(<ConditionalProbe show={true} />);
    expect(resizeCallbacks.length).toBe(1);
    const disconnectsSoFar = disconnect.mock.calls.length;

    rerender(<ConditionalProbe show={false} />);
    expect(disconnect.mock.calls.length).toBe(disconnectsSoFar + 1);

    rerender(<ConditionalProbe show={true} />);
    expect(resizeCallbacks.length).toBe(2);
  });
});
