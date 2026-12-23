import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ flushLayoutPersist: vi.fn(), flush: vi.fn() }));
vi.mock("@/store/settings", () => ({ useSettings: { getState: () => ({ flushLayoutPersist: mocks.flushLayoutPersist }) } }));
vi.mock("@/store/diffReviews", () => ({ useDiffReviews: { getState: () => ({ flush: mocks.flush }) } }));

import { flushPendingWrites } from "./flushPendingWrites";

describe("flushPendingWrites", () => {
  it("resolves only once every store has written", async () => {
    let finishReviews!: () => void;
    mocks.flushLayoutPersist.mockResolvedValue(undefined);
    mocks.flush.mockReturnValue(new Promise<void>((resolve) => { finishReviews = resolve; }));
    const done = vi.fn();
    const flushed = flushPendingWrites().then(done);
    await new Promise((resolve) => setTimeout(resolve));
    expect(mocks.flushLayoutPersist).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
    finishReviews();
    await flushed;
    expect(done).toHaveBeenCalledOnce();
  });
});
