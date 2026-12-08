import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useMachineQuery } from "./useMachineQuery";

const REPORT = { os: "Fedora 45" };

describe("useMachineQuery", () => {
  it("loads the data for the machine", async () => {
    const fetcher = vi.fn().mockResolvedValue(REPORT);
    const { result } = renderHook(() => useMachineQuery("forge", fetcher));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual(REPORT);
    expect(fetcher).toHaveBeenCalledWith("forge");
  });

  it("keeps the first line of the error when the read fails", async () => {
    const fetcher = vi.fn().mockRejectedValue("ssh: connect to host nas port 22: Connection refused\ndetail");
    const { result } = renderHook(() => useMachineQuery("nas", fetcher));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("ssh: connect to host nas port 22: Connection refused");
  });

  it("drops the answer for a machine that is no longer shown", async () => {
    let resolveForge: (value: unknown) => void = () => {};
    const fetcher = vi.fn((host: string | undefined) =>
      host === "forge" ? new Promise((r) => (resolveForge = r)) : Promise.resolve(REPORT),
    );
    const { result, rerender } = renderHook(({ host }) => useMachineQuery(host, fetcher), {
      initialProps: { host: "forge" as string | undefined },
    });
    rerender({ host: undefined });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    act(() => resolveForge({ os: "Ubuntu" }));
    await Promise.resolve();
    expect(result.current.data).toEqual(REPORT);
  });

  it("reads again on reload", async () => {
    const fetcher = vi.fn().mockResolvedValue(REPORT);
    const { result } = renderHook(() => useMachineQuery(undefined, fetcher));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});
