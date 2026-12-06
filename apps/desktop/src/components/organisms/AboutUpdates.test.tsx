import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { UpdateStatus } from "@/store/updates";

const mocks = vi.hoisted(() => ({
  status: { kind: "idle" } as UpdateStatus,
  check: vi.fn(),
  requestInstall: vi.fn(),
  update: vi.fn(),
  checkUpdates: true,
}));
vi.mock("@/store/updates", () => ({
  useUpdates: (sel: (s: { status: UpdateStatus; check: typeof mocks.check }) => unknown) =>
    sel({ status: mocks.status, check: mocks.check }),
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { checkUpdates: boolean; update: typeof mocks.update }) => unknown) =>
    sel({ checkUpdates: mocks.checkUpdates, update: mocks.update }),
}));
vi.mock("@/lib/useInstallUpdate", () => ({
  useInstallUpdate: () => ({ requestInstall: mocks.requestInstall, confirmDialogJsx: null }),
}));

import { AboutUpdates } from "./AboutUpdates";

const UPDATE = { version: "9.0.0", notes: null, installable: true };

describe("AboutUpdates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status = { kind: "idle" };
    mocks.checkUpdates = true;
  });

  it("checks on click", () => {
    render(<AboutUpdates />);
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(mocks.check).toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("turns the automatic check off", () => {
    render(<AboutUpdates />);
    fireEvent.click(screen.getByRole("switch", { name: "Check for updates automatically" }));
    expect(mocks.update).toHaveBeenCalledWith({ checkUpdates: false });
  });

  it.each([
    [{ kind: "checking" }, "Checking for updates…"],
    [{ kind: "upToDate" }, "Atelier is up to date."],
    [{ kind: "error", message: "offline" }, "Update failed: offline"],
    [{ kind: "downloading", update: UPDATE, downloaded: 1, total: 2 }, "Downloading Atelier 9.0.0: 50%"],
    [{ kind: "downloading", update: UPDATE, downloaded: 1, total: null }, "Downloading Atelier 9.0.0…"],
  ] as [UpdateStatus, string][])("reports %o", (status, text) => {
    mocks.status = status;
    render(<AboutUpdates />);
    expect(screen.getByRole("status")).toHaveTextContent(text);
  });

  it("disables the check while one runs", () => {
    mocks.status = { kind: "checking" };
    render(<AboutUpdates />);
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeDisabled();
  });

  it("installs an available version", () => {
    mocks.status = { kind: "available", update: UPDATE };
    render(<AboutUpdates />);
    expect(screen.getByRole("status")).toHaveTextContent("Atelier 9.0.0 is available.");
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    expect(mocks.requestInstall).toHaveBeenCalled();
  });

  it("offers the releases page to a build that cannot update itself", () => {
    mocks.status = { kind: "available", update: { ...UPDATE, installable: false } };
    render(<AboutUpdates />);
    expect(screen.getByRole("button", { name: "Open releases page" })).toBeInTheDocument();
  });
});
