import { describe, it, expect } from "vitest";
import {
  MachineControlCommandSchema,
  MachineControlEventSchema,
  RelayLaunchRequestSchema,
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

  it("rejects a resize command with zero cols", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "resize", sessionId: uuid1, rows: 24, cols: 0 }),
    ).toThrow();
  });

  it("rejects a resize command with negative rows", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "resize", sessionId: uuid1, rows: -1, cols: 80 }),
    ).toThrow();
  });

  it("rejects a resize command with float cols", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "resize", sessionId: uuid1, rows: 24, cols: 80.5 }),
    ).toThrow();
  });

  it("accepts a killSession command", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "killSession", sessionId: uuid1 }),
    ).not.toThrow();
  });

  it("rejects a killSession command with an invalid sessionId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "killSession", sessionId: "not-a-uuid" }),
    ).toThrow();
  });

  it("rejects a killSession command missing sessionId", () => {
    expect(() => MachineControlCommandSchema.parse({ type: "killSession" })).toThrow();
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

  it("rejects a launchWorkspace command with an invalid requestId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({
        type: "launchWorkspace",
        requestId: "not-a-uuid",
        workspaceId: uuid2,
        requestingMachineId: uuid3,
      }),
    ).toThrow();
  });

  it("rejects a launchWorkspace command with an invalid workspaceId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({
        type: "launchWorkspace",
        requestId: uuid1,
        workspaceId: "not-a-uuid",
        requestingMachineId: uuid3,
      }),
    ).toThrow();
  });

  it("rejects a launchWorkspace command with an invalid requestingMachineId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({
        type: "launchWorkspace",
        requestId: uuid1,
        workspaceId: uuid2,
        requestingMachineId: "not-a-uuid",
      }),
    ).toThrow();
  });

  it("rejects a writeInput command missing sessionId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "writeInput", data: "aGVsbG8=" }),
    ).toThrow();
  });

  it("rejects a writeInput command with an invalid sessionId", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "writeInput", sessionId: "not-a-uuid", data: "aGVsbG8=" }),
    ).toThrow();
  });

  it("rejects a writeInput command with non-string data", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "writeInput", sessionId: uuid1, data: 42 }),
    ).toThrow();
  });

  it("rejects a writeInput command missing data", () => {
    expect(() =>
      MachineControlCommandSchema.parse({ type: "writeInput", sessionId: uuid1 }),
    ).toThrow();
  });
});

describe("MachineControlEventSchema", () => {
  it("accepts a launchAck event", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchAck", requestId: uuid1, sessionId: uuid2 }),
    ).not.toThrow();
  });

  it("rejects a launchAck event missing sessionId", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchAck", requestId: uuid1 }),
    ).toThrow();
  });

  it("rejects a launchAck event with an invalid requestId", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchAck", requestId: "not-a-uuid", sessionId: uuid2 }),
    ).toThrow();
  });

  it("accepts a launchError event", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchError", requestId: uuid1, message: "offline" }),
    ).not.toThrow();
  });

  it("rejects a launchError event missing message", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchError", requestId: uuid1 }),
    ).toThrow();
  });

  it("rejects a launchError event with an invalid requestId", () => {
    expect(() =>
      MachineControlEventSchema.parse({ type: "launchError", requestId: "not-a-uuid", message: "offline" }),
    ).toThrow();
  });

  it("rejects an unknown event type", () => {
    expect(() => MachineControlEventSchema.parse({ type: "bogus" })).toThrow();
  });
});

describe("RelayLaunchRequestSchema", () => {
  it("accepts a valid requestingMachineId", () => {
    expect(() => RelayLaunchRequestSchema.parse({ requestingMachineId: uuid1 })).not.toThrow();
  });

  it("rejects a missing requestingMachineId", () => {
    expect(() => RelayLaunchRequestSchema.parse({})).toThrow();
  });

  it("rejects an invalid UUID", () => {
    expect(() => RelayLaunchRequestSchema.parse({ requestingMachineId: "not-a-uuid" })).toThrow();
  });
});
