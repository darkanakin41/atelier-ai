import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const ipc = vi.hoisted(() => ({ readMachineConnectors: vi.fn() }));
vi.mock("@/lib/connectorIpc", () => ipc);

import { useMachineConnectors } from "./useMachineConnectors";

beforeEach(() => {
  ipc.readMachineConnectors.mockReset();
  ipc.readMachineConnectors.mockResolvedValue([]);
});

describe("useMachineConnectors", () => {
  it("reads every account of the machine", async () => {
    const { result } = renderHook(() => useMachineConnectors("forge", ["", "/w"]));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(ipc.readMachineConnectors).toHaveBeenCalledWith("forge", ["", "/w"]);
  });

  it("reads again when an account is added", async () => {
    const { result, rerender } = renderHook(({ dirs }) => useMachineConnectors(undefined, dirs), {
      initialProps: { dirs: [""] },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ dirs: ["", "/w"] });
    await waitFor(() => expect(ipc.readMachineConnectors).toHaveBeenLastCalledWith(undefined, ["", "/w"]));
    rerender({ dirs: ["", "/w"] });
    await act(async () => {});
    expect(ipc.readMachineConnectors).toHaveBeenCalledTimes(2);
  });
});
