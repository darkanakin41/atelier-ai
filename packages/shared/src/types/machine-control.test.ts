import { describe, it, expect } from "vitest";
import {
  MachineControlCommandSchema,
  MachineControlEventSchema,
} from "./machine-control";

const uuid1 = "550e8400-e29b-41d4-a716-446655440000";
const uuid2 = "660e8400-e29b-41d4-a716-446655440001";
const uuid3 = "770e8400-e29b-41d4-a716-446655440002";

describe("MachineControlCommandSchema", () => {
  it("accepts a launchWorkspace command", () => {
    expect(() =>
      MachineControlCommandSchema.parse({
        type: "launchWorkspace",
        requestId: uuid1,
        workspaceId: uuid2,
        requestingMachineId: uuid3,
      }),
    ).not.toThrow();
  });

  it("accepts a writeInput command", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "writeInput", sessionId: uuid1, data: "aGVsbG8=" }),
    ).not.toThrow();
  });

  it("accepts a resize command", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "resize", sessionId: uuid1, rows: 24, cols: 80 }),
    ).not.toThrow();
  });

  it("rejects a resize command with zero rows", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "resize", sessionId: uuid1, rows: 0, cols: 80 }),
    ).toThrow();
  });

  it("accepts a killSession command", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "killSession", sessionId: uuid1 }),
    ).not.toThrow();
  });

  it("rejects an unknown command type", () => {
    expect(() => MachineControlCommandSchema.parse({ type: "bogus" })).toThrow();
  });

  it("rejects a launchWorkspace command missing workspaceId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({
        type: "launchWorkspace",
        requestId: uuid1,
        requestingMachineId: uuid3,
      }),
    ).toThrow();
  });
});

describe("MachineControlEventSchema", () => {
  it("accepts a launchAck event", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchAck", requestId: uuid1, sessionId: uuid2 }),
    ).not.toThrow();
  });

  it("accepts a launchError event", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchError", requestId: uuid1, message: "offline" }),
    ).not.toThrow();
  });

  it("rejects an unknown event type", () => {
    expect(() => MachineControlEventSchema.parse({ type: "bogus" })).toThrow();
  });
});
