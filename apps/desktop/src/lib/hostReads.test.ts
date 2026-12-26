import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HOST_READ_TIMEOUT_MS, queueHostRead } from "./hostReads";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const hang = () => vi.fn(() => new Promise<string>(() => {}));
const answer = (text: string) => vi.fn(() => Promise.resolve(text));

it("asks a host one thing at a time, in order, without holding another host back", async () => {
  let finish!: (text: string) => void;
  const second = answer("second");
  const elsewhere = answer("elsewhere");
  const first = queueHostRead("one-at-a-time", () => new Promise<string>((resolve) => { finish = resolve; }));
  const next = queueHostRead("one-at-a-time", second);
  await expect(queueHostRead("another-host", elsewhere)).resolves.toBe("elsewhere");
  expect(second).not.toHaveBeenCalled();
  finish("first");
  await expect(Promise.all([first, next])).resolves.toEqual(["first", "second"]);
});

it("gives up on a read that hangs, counted from its own start, and goes on after a failure", async () => {
  const results = [hang(), hang()].map((read) => queueHostRead("stuck", read).catch((e: Error) => e.message));
  const last = answer("last");
  const after = queueHostRead("stuck", last);
  await vi.advanceTimersByTimeAsync(HOST_READ_TIMEOUT_MS);
  await expect(results[0]).resolves.toBe("timeout");
  expect(last).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(HOST_READ_TIMEOUT_MS);
  await expect(results[1]).resolves.toBe("timeout");
  await expect(after).resolves.toBe("last");
});
