import { describe, it, expect } from "vitest";
import { MachineSchema, PairMachineSchema } from "./machine";

const VALID_MACHINE = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  name: "Work laptop",
  hostname: "darka-laptop",
  pairedAt: "2024-01-01T00:00:00.000Z",
  lastSeenAt: null,
  online: false,
};

describe("MachineSchema", () => {
  it("accepts a valid machine", () => {
    expect(() => MachineSchema.parse(VALID_MACHINE)).not.toThrow();
  });

  it("accepts a non-null lastSeenAt", () => {
    expect(() =>
      MachineSchema.parse({ ...VALID_MACHINE, lastSeenAt: "2024-01-01T01:00:00.000Z" }),
    ).not.toThrow();
  });

  it("rejects an invalid UUID for id", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, id: "not-a-uuid" })).toThrow();
  });

  it("rejects an empty name", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, name: "" })).toThrow();
  });

  it("rejects an empty hostname", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, hostname: "" })).toThrow();
  });

  it("rejects a name longer than 255 chars", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, name: "a".repeat(256) })).toThrow();
  });

  it("rejects a hostname longer than 255 chars", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, hostname: "a".repeat(256) })).toThrow();
  });

  it("rejects invalid pairedAt datetime", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, pairedAt: "not-a-date" })).toThrow();
  });

  it("rejects a non-boolean online", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, online: "yes" })).toThrow();
  });

  it("rejects a missing id", () => {
    const { id: _omit, ...withoutId } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutId)).toThrow();
  });

  it("rejects a missing pairedAt", () => {
    const { pairedAt: _omit, ...withoutPairedAt } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutPairedAt)).toThrow();
  });

  it("rejects a missing online", () => {
    const { online: _omit, ...withoutOnline } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutOnline)).toThrow();
  });
});

describe("PairMachineSchema", () => {
  it("accepts a name+hostname payload", () => {
    expect(() =>
      PairMachineSchema.parse({ name: "Work laptop", hostname: "darka-laptop" }),
    ).not.toThrow();
  });

  it("strips an id from the payload (server mints it, extra keys are dropped)", () => {
    const result = PairMachineSchema.safeParse({
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "Work laptop",
      hostname: "darka-laptop",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).not.toHaveProperty("id");
  });

  it("rejects an empty name", () => {
    expect(() => PairMachineSchema.parse({ name: "", hostname: "darka-laptop" })).toThrow();
  });

  it("rejects a missing hostname", () => {
    expect(() => PairMachineSchema.parse({ name: "Work laptop" })).toThrow();
  });

  it("rejects an empty hostname", () => {
    expect(() => PairMachineSchema.parse({ name: "Work laptop", hostname: "" })).toThrow();
  });
});
