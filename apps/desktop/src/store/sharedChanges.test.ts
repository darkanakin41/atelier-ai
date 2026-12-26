import { beforeEach, describe, expect, it, vi } from "vitest";
import { HOST_READ_TIMEOUT_MS, queueHostRead } from "@/lib/hostReads";
import { folderPair, type SharedChanges } from "@/lib/sharedChanges";
import { useSharedChanges } from "./sharedChanges";

const { mockRead } = vi.hoisted(() => ({ mockRead: vi.fn() }));
vi.mock("@/lib/sharedChanges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sharedChanges")>()),
  readSharedChanges: mockRead,
}));

const pairs = ["/b", "/c", "/d"].map((folder) => folderPair("/a", folder));
const [pair] = pairs;
const file = { leftPath: "a.ts", rightPath: "a.ts", overlaps: true };
const changes: SharedChanges = { base: "0", leftBranch: "main", rightBranch: "feat", files: [file] };

let answers: { resolve: (changes: SharedChanges | null) => void; reject: (e: Error) => void }[];
const settle = async (index: number, result: SharedChanges | null | Error) => {
  if (result instanceof Error) answers[index].reject(result);
  else answers[index].resolve(result);
  await new Promise((resolve) => setTimeout(resolve));
};

beforeEach(() => {
  answers = [];
  mockRead.mockReset();
  mockRead.mockImplementation(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
  useSharedChanges.setState({ byPair: {}, ignored: {}, dismissed: {} });
});

const { check, dismiss, ignoreFile } = useSharedChanges.getState();

describe("check", () => {
  it("reads at most two pairs at a time, each once", async () => {
    check([...pairs, ...pairs.slice(2)]);
    expect(mockRead).toHaveBeenCalledTimes(2);
    await settle(0, changes);
    expect(mockRead).toHaveBeenCalledTimes(3);
    await settle(1, null);
    await settle(2, changes);
    expect(mockRead).toHaveBeenCalledTimes(3);
    expect(Object.keys(useSharedChanges.getState().byPair)).toEqual([pairs[0].key, pairs[2].key]);
  });

  it("reads one pair of a host at a time, which holds no local pair back", async () => {
    const [first, second] = ["/b", "/c"].map((folder) => folderPair("/a", folder, "host-queue"));
    check([first, second, ...pairs]);
    await settle(1, null);
    expect(mockRead.mock.calls.map(([read]) => read)).toEqual([pairs[0], pairs[1], first, pairs[2]]);
    check([second]);
    await settle(2, changes);
    expect(mockRead.mock.calls.slice(4).map(([read]) => read)).toEqual([second]);
    await settle(4, null);
    await settle(0, null);
    await settle(3, null);
    expect(mockRead).toHaveBeenCalledTimes(5);
  });

  it("waits for the other background reads of the host", async () => {
    let finish!: () => void;
    const other = queueHostRead("host-shared", () => new Promise<void>((resolve) => { finish = resolve; }));
    check([folderPair("/a", "/b", "host-shared")]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockRead).not.toHaveBeenCalled();
    finish();
    await other;
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockRead).toHaveBeenCalledOnce();
    await settle(0, null);
  });

  it("keeps the last result when a host hangs, and can check the pair again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    const remote = folderPair("/a", "/b", "host-hangs");
    useSharedChanges.setState({ byPair: { [remote.key]: changes } });
    check([remote]);
    await vi.advanceTimersByTimeAsync(HOST_READ_TIMEOUT_MS);
    expect(useSharedChanges.getState().byPair[remote.key]).toBe(changes);
    check([remote]);
    await vi.advanceTimersByTimeAsync(0);
    expect(mockRead).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOST_READ_TIMEOUT_MS);
    vi.useRealTimers();
    warn.mockRestore();
  });

  it("reads a pair once more when it is asked for during its own check", async () => {
    check([pair]);
    check([pair]);
    check([pair]);
    expect(mockRead).toHaveBeenCalledTimes(1);
    await settle(0, null);
    expect(mockRead).toHaveBeenCalledTimes(2);
    await settle(1, changes);
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(useSharedChanges.getState().byPair[pair.key]).toEqual(changes);
  });

  it("keeps the last result when a check fails, and drops it when the pair is no longer comparable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    useSharedChanges.setState({ byPair: { [pair.key]: changes } });
    check([pair]);
    await settle(0, new Error("offline"));
    expect(useSharedChanges.getState().byPair[pair.key]).toBe(changes);
    check([pair]);
    await settle(1, null);
    expect(useSharedChanges.getState().byPair).toEqual({});
    warn.mockRestore();
  });
});

it("remembers what was shared when the pair was dismissed, and each ignored file", () => {
  useSharedChanges.setState({ byPair: { [pair.key]: changes } });
  dismiss(pair.key);
  ignoreFile(pair.key, file);
  ignoreFile(pair.key, { ...file, rightPath: "b.ts" });
  const { dismissed, ignored } = useSharedChanges.getState();
  expect(dismissed[pair.key]).toHaveLength(1);
  expect(ignored[pair.key]).toHaveLength(2);
});
