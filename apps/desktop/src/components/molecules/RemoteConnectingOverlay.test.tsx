import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { RemoteConnectingOverlay } from "./RemoteConnectingOverlay";

const HINT = /Still waiting for SSH/;

describe("RemoteConnectingOverlay", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the host and an elapsed-seconds counter that ticks", () => {
    render(<RemoteConnectingOverlay host="myhost" onCancel={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to myhost… 0s");

    act(() => { vi.advanceTimersByTime(3000); });

    expect(screen.getByRole("status")).toHaveTextContent("3s");
  });

  it("shows the slow-connection hint only once 10s have elapsed", () => {
    render(<RemoteConnectingOverlay host="myhost" onCancel={() => {}} />);

    act(() => { vi.advanceTimersByTime(9000); });
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it("calls onCancel when Cancel is clicked", () => {
    const onCancel = vi.fn();
    render(<RemoteConnectingOverlay host="myhost" onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("stops ticking once unmounted", () => {
    const { unmount } = render(<RemoteConnectingOverlay host="myhost" onCancel={() => {}} />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
