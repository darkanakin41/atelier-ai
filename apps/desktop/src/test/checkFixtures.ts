import type { CheckOutcome, CheckRequest, CheckResult } from "@/lib/projectCheck";

export const makeCheckRequest = (overrides: Partial<CheckRequest> = {}): CheckRequest => ({
  folder: "/a",
  command: "pnpm check",
  timeoutMinutes: 10,
  projectId: "p1",
  name: "ws-a",
  ...overrides,
});

export const makeCheckOutcome = (overrides: Partial<CheckOutcome> = {}): CheckOutcome => ({
  result: "passed",
  exitCode: 0,
  message: null,
  output: "ok\n",
  totalLines: 1,
  durationMs: 112_000,
  workState: "s1",
  ...overrides,
});

export const makeCheckResult = (overrides: Partial<CheckResult> = {}): CheckResult => ({
  result: "passed",
  exitCode: 0,
  output: "ok\n",
  totalLines: 1,
  durationMs: 112_000,
  workState: "s1",
  command: "pnpm check",
  timeoutMinutes: 10,
  finishedAt: Date.now(),
  ...overrides,
});
