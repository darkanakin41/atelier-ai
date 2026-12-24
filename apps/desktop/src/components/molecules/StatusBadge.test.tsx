import { describe, it, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { StatusBadge } from "./StatusBadge";
import type { SessionStatus } from "@/lib/sessionStatus";

const STATUSES: SessionStatus[] = ["working", "blocked", "done", "idle", "exited"];

describe("StatusBadge — primary status alone", () => {
  it.each(STATUSES)("renders only the primary dot for %s with no modifiers", (status) => {
    const { container } = render(<StatusBadge status={status} />);
    expect(screen.getByRole("img", { name: status === "blocked" ? "Needs you" : status })).toBeInTheDocument();
    expect(container.querySelector(".lucide-activity")).toBeNull();
    expect(container.querySelector(".lucide-alarm-clock")).toBeNull();
  });
});

describe("StatusBadge — primary + background activity", () => {
  it.each(STATUSES.filter((s) => s !== "working"))(
    "shows the background-activity modifier alongside %s",
    (status) => {
      const { container } = render(<StatusBadge status={status} backgroundActivity={["workflow"]} />);
      expect(screen.getByRole("img", { name: status === "blocked" ? "Needs you" : status })).toBeInTheDocument();
      expect(container.querySelector(".lucide-activity")).toBeInTheDocument();
    },
  );

  it("suppresses the background-activity modifier when status is working (redundant with the pulsing dot)", () => {
    const { container } = render(<StatusBadge status="working" backgroundActivity={["workflow"]} />);
    expect(screen.getByRole("img", { name: "working" })).toBeInTheDocument();
    expect(container.querySelector(".lucide-activity")).toBeNull();
  });

  it("shows nothing extra when backgroundActivity is an empty array", () => {
    const { container } = render(<StatusBadge status="idle" backgroundActivity={[]} />);
    expect(container.querySelector(".lucide-activity")).toBeNull();
  });
});

describe("StatusBadge — primary + scheduled", () => {
  it.each(STATUSES)("shows the scheduled modifier alongside %s, never suppressed", (status) => {
    const { container } = render(<StatusBadge status={status} scheduled />);
    expect(screen.getByRole("img", { name: status === "blocked" ? "Needs you" : status })).toBeInTheDocument();
    expect(container.querySelector(".lucide-alarm-clock")).toBeInTheDocument();
  });

  it("shows nothing extra when scheduled is false", () => {
    const { container } = render(<StatusBadge status="idle" scheduled={false} />);
    expect(container.querySelector(".lucide-alarm-clock")).toBeNull();
  });
});

describe("StatusBadge — primary + both modifiers", () => {
  it("shows both modifiers together for a non-working status", () => {
    const { container } = render(<StatusBadge status="done" backgroundActivity={["monitor", "watch"]} scheduled />);
    expect(screen.getByRole("img", { name: "done" })).toBeInTheDocument();
    expect(container.querySelector(".lucide-activity")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(container.querySelector(".lucide-alarm-clock")).toBeInTheDocument();
  });

  it("shows only the scheduled modifier when working and both are set (activity suppressed)", () => {
    const { container } = render(<StatusBadge status="working" backgroundActivity={["shell"]} scheduled />);
    expect(screen.getByRole("img", { name: "working" })).toBeInTheDocument();
    expect(container.querySelector(".lucide-activity")).toBeNull();
    expect(container.querySelector(".lucide-alarm-clock")).toBeInTheDocument();
  });
});

describe("StatusBadge — size passthrough", () => {
  it("passes size through to the primary dot", () => {
    const { container } = render(<StatusBadge status="idle" size="md" />);
    const dot = screen.getByRole("img", { name: "idle" });
    expect(dot.className).toContain("size-2");
    expect(container.querySelector(".size-2")).toBeInTheDocument();
  });
});

describe("StatusBadge — status tooltip", () => {
  const openTooltip = async (container: HTMLElement) => {
    fireEvent.focus(container.querySelector('[data-badge="status"]') as HTMLElement);
    return screen.findByRole("tooltip");
  };

  it("explains a blocked session", async () => {
    const { container } = render(<StatusBadge status="blocked" />);
    expect(await openTooltip(container)).toHaveTextContent("Needs you");
  });

  it("explains that focusing acknowledges a done session", async () => {
    const { container } = render(<StatusBadge status="done" />);
    expect(await openTooltip(container)).toHaveTextContent("focus the pane to acknowledge");
  });

  it("includes the exit code and renders a clean exit neutrally", async () => {
    const { container } = render(<StatusBadge status="exited" exitCode={0} />);
    expect(screen.getByRole("img", { name: "exited" }).dataset.cleanExit).toBe("true");
    expect(await openTooltip(container)).toHaveTextContent("code 0");
  });
});
