import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { usePausedGitOperation, type PausedGitOpState } from "./usePausedGitOperation";

const IDLE: PausedGitOpState = { inProgress: false, conflicted: false };

function setup(overrides: Partial<Parameters<typeof usePausedGitOperation>[0]> = {}) {
  const readState = vi.fn().mockResolvedValue(IDLE);
  const continueOp = vi.fn().mockResolvedValue(IDLE);
  const abortOp = vi.fn().mockResolvedValue(undefined);
  const onSettled = vi.fn();
  const view = renderHook(
    (props: { folder: string; remoteHost?: string }) =>
      usePausedGitOperation({
        folder: props.folder,
        remoteHost: props.remoteHost,
        idleState: IDLE,
        readState,
        continueOp,
        abortOp,
        onSettled,
        ...overrides,
      }),
    { initialProps: { folder: "/repo" } },
  );
  return { ...view, readState, continueOp, abortOp, onSettled };
}

describe("usePausedGitOperation", () => {
  it("reads state on mount and reports idle once settled", async () => {
    const { result, readState } = setup();
    expect(result.current.checking).toBe(true);
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.checkFailed).toBe(false);
    expect(result.current.state).toEqual(IDLE);
    expect(readState).toHaveBeenCalledWith("/repo", undefined);
  });

  it("detects and resumes a conflicted operation left in progress from a previous session", async () => {
    const { result } = setup({ readState: vi.fn().mockResolvedValue({ inProgress: true, conflicted: true }) });
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.state).toEqual({ inProgress: true, conflicted: true });
    expect(result.current.conflictRound).toBe(1);
  });

  it("distinguishes a failed state read from idle so a broken check doesn't unlock starting a new operation", async () => {
    const { result } = setup({ readState: vi.fn().mockRejectedValue(new Error("unreachable")) });
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.checkFailed).toBe(true);
    expect(result.current.state).toEqual(IDLE);
  });

  it("retry re-reads state after a failed check", async () => {
    const readState = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(IDLE);
    const { result } = setup({ readState });
    await waitFor(() => expect(result.current.checkFailed).toBe(true));

    act(() => result.current.retry());

    await waitFor(() => expect(result.current.checkFailed).toBe(false));
    expect(readState).toHaveBeenCalledTimes(2);
  });

  it("applyResult sets state, bumps conflictRound on a conflict, and calls onSettled once idle", async () => {
    const { result, onSettled } = setup();
    await waitFor(() => expect(result.current.checking).toBe(false));

    act(() => result.current.applyResult({ inProgress: true, conflicted: true }));
    expect(result.current.state).toEqual({ inProgress: true, conflicted: true });
    expect(result.current.conflictRound).toBe(1);
    expect(onSettled).not.toHaveBeenCalled();

    act(() => result.current.applyResult(IDLE));
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("handleContinue resolves the conflict and settles", async () => {
    const continueOp = vi.fn().mockResolvedValue(IDLE);
    const { result, onSettled } = setup({ continueOp });
    await waitFor(() => expect(result.current.checking).toBe(false));

    await act(() => result.current.handleContinue());

    expect(continueOp).toHaveBeenCalledWith("/repo", undefined);
    expect(result.current.state).toEqual(IDLE);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("handleContinue ignores a second concurrent call while one is already in flight", async () => {
    let resolveContinue!: (state: PausedGitOpState) => void;
    const continueOp = vi.fn().mockReturnValue(new Promise((resolve) => (resolveContinue = resolve)));
    const { result } = setup({ continueOp });
    await waitFor(() => expect(result.current.checking).toBe(false));

    let first!: Promise<void>;
    act(() => {
      first = result.current.handleContinue();
      result.current.handleContinue();
    });
    expect(continueOp).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveContinue(IDLE);
      await first;
    });
  });

  it("handleContinue re-reads real state (not just idle) when the continue call fails", async () => {
    const continueOp = vi.fn().mockRejectedValue(new Error("hook failed"));
    const readState = vi
      .fn()
      .mockResolvedValueOnce(IDLE)
      .mockResolvedValueOnce({ inProgress: true, conflicted: false });
    const { result } = setup({ continueOp, readState });
    await waitFor(() => expect(result.current.checking).toBe(false));

    await act(async () => {
      await expect(result.current.handleContinue()).rejects.toThrow("hook failed");
    });

    expect(result.current.state).toEqual({ inProgress: true, conflicted: false });
  });

  it("handleAbort resets to idle and calls onSettled", async () => {
    const abortOp = vi.fn().mockResolvedValue(undefined);
    const { result, onSettled } = setup({
      abortOp,
      readState: vi.fn().mockResolvedValue({ inProgress: true, conflicted: true }),
    });
    await waitFor(() => expect(result.current.state.inProgress).toBe(true));

    await act(() => result.current.handleAbort());

    expect(abortOp).toHaveBeenCalledWith("/repo", undefined);
    expect(result.current.state).toEqual(IDLE);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("handleAbort ignores a second concurrent call while one is already in flight", async () => {
    let resolveAbort!: () => void;
    const abortOp = vi.fn().mockReturnValue(new Promise<void>((resolve) => (resolveAbort = resolve)));
    const { result } = setup({ abortOp });
    await waitFor(() => expect(result.current.checking).toBe(false));

    let first!: Promise<void>;
    act(() => {
      first = result.current.handleAbort();
      result.current.handleAbort();
    });
    expect(abortOp).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAbort();
      await first;
    });
  });
});
