import { describe, it, expect } from "vitest";
import { canLaunchWorkspace, resolveHomeMachine } from "./workspaceMachine";

describe("canLaunchWorkspace", () => {
  it("is launchable when remoteHost is set, regardless of homeMachineId", () => {
    expect(canLaunchWorkspace({ remoteHost: "myserver", homeMachineId: "other" }, "mine")).toBe(true);
  });

  it("is launchable when homeMachineId is null (pre-pairing workspace)", () => {
    expect(canLaunchWorkspace({ homeMachineId: null }, "mine")).toBe(true);
  });

  it("is launchable when homeMachineId matches this machine", () => {
    expect(canLaunchWorkspace({ homeMachineId: "mine" }, "mine")).toBe(true);
  });

  it("is not launchable when homeMachineId is a different machine", () => {
    expect(canLaunchWorkspace({ homeMachineId: "other" }, "mine")).toBe(false);
  });

  it("is not launchable when unpaired (machineId null) and homed elsewhere", () => {
    expect(canLaunchWorkspace({ homeMachineId: "other" }, null)).toBe(false);
  });
});

describe("resolveHomeMachine", () => {
  const machines = [{ id: "m1", name: "Homelab" }, { id: "m2", name: "Laptop" }];

  it("returns undefined when homeMachineId is null", () => {
    expect(resolveHomeMachine(machines, null)).toBeUndefined();
  });

  it("returns undefined when homeMachineId is undefined", () => {
    expect(resolveHomeMachine(machines, undefined)).toBeUndefined();
  });

  it("returns undefined when the id doesn't resolve in the list", () => {
    expect(resolveHomeMachine(machines, "unknown")).toBeUndefined();
  });

  it("returns the matching machine", () => {
    expect(resolveHomeMachine(machines, "m1")).toEqual({ id: "m1", name: "Homelab" });
  });
});
