import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SessionView } from "./SessionView";

const mockGetTranscript = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({
  backendClient: { getTranscript: mockGetTranscript },
  BACKEND_URL: "http://localhost:3000",
}));

const mockConnect = vi.hoisted(() => vi.fn());
const mockClose = vi.hoisted(() => vi.fn());
vi.mock("../lib/ptyWatch", () => ({
  PtyWatcher: class {
    connect = mockConnect;
    close = mockClose;
  },
  fromBase64: (b64: string) => new TextEncoder().encode(b64),
}));

const h = vi.hoisted(() => ({ write: vi.fn(), writeln: vi.fn() }));
vi.mock("./Terminal", () => ({
  Terminal: ({ ref }: { ref?: { current: unknown } }) => {
    if (ref) ref.current = { write: h.write, writeln: h.writeln };
    return <div data-testid="terminal" />;
  },
}));

const LIVE = {
  id: "s1",
  workspaceId: "w1",
  ownerMachineId: null,
  controllerMachineId: null,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
};
const EXITED = {
  id: "s2",
  workspaceId: "w1",
  ownerMachineId: null,
  controllerMachineId: null,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

describe("SessionView", () => {
  beforeEach(() => {
    mockGetTranscript.mockReset().mockResolvedValue([]);
    mockConnect.mockReset().mockResolvedValue(undefined);
    mockClose.mockReset();
    h.write.mockReset();
    h.writeln.mockReset();
  });

  it("fetches the transcript and never opens a watch socket for an exited session", async () => {
    mockGetTranscript.mockResolvedValue([{ ts: "2024-01-01T00:00:01.000Z", data: "aGVsbG8=" }]);
    render(<SessionView session={EXITED} onBack={() => {}} />);
    await waitFor(() => expect(mockGetTranscript).toHaveBeenCalledWith("s2"));
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("opens a watch socket and never fetches a transcript for a live session", async () => {
    render(<SessionView session={LIVE} onBack={() => {}} />);
    await waitFor(() => expect(mockConnect).toHaveBeenCalled());
    expect(mockConnect.mock.calls[0][0]).toBe("ws://localhost:3000/sessions/s1/watch");
    expect(mockGetTranscript).not.toHaveBeenCalled();
  });

  it("calls onBack when the back button is clicked", () => {
    const onBack = vi.fn();
    render(<SessionView session={EXITED} onBack={onBack} />);
    screen.getByText("← Sessions").click();
    expect(onBack).toHaveBeenCalled();
  });

  it("writes an error line when the transcript fetch fails", async () => {
    mockGetTranscript.mockRejectedValue(new Error("network error"));
    render(<SessionView session={EXITED} onBack={() => {}} />);
    await waitFor(() => expect(h.writeln).toHaveBeenCalledWith("[failed to load transcript]"));
  });

  it("writes an error line when the watch connection fails", async () => {
    mockConnect.mockRejectedValue(new Error("ws error"));
    render(<SessionView session={LIVE} onBack={() => {}} />);
    await waitFor(() => expect(h.writeln).toHaveBeenCalledWith("\r\n[failed to watch session]"));
  });
});
