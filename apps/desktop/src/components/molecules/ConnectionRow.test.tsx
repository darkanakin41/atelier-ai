import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Connection } from "@atelier/shared";
import { ConnectionRow } from "./ConnectionRow";

const conn: Connection = {
  id: "c1",
  name: "Work GitLab",
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  createdAt: "2026-06-08T00:00:00.000Z",
  updatedAt: "2026-06-08T00:00:00.000Z",
};

describe("ConnectionRow", () => {
  it("renders the name, provider and baseUrl", () => {
    render(<ConnectionRow connection={conn} onTest={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByText("Work GitLab")).toBeInTheDocument();
    expect(screen.getByText("gitlab")).toBeInTheDocument();
    expect(screen.getByText("https://gitlab.example.com")).toBeInTheDocument();
  });

  it("shows OK after a successful test", async () => {
    const user = userEvent.setup();
    const onTest = vi.fn().mockResolvedValue({ ok: true });
    render(<ConnectionRow connection={conn} onTest={onTest} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /test/i }));
    expect(onTest).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("OK")).toBeInTheDocument();
  });

  it("shows the failure message after a failed test", async () => {
    const user = userEvent.setup();
    const onTest = vi.fn().mockResolvedValue({ ok: false, message: "401 Unauthorized" });
    render(<ConnectionRow connection={conn} onTest={onTest} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /test/i }));
    expect(await screen.findByText("401 Unauthorized")).toBeInTheDocument();
  });

  it("falls back to 'Failed' when no message is given", async () => {
    const user = userEvent.setup();
    const onTest = vi.fn().mockResolvedValue({ ok: false });
    render(<ConnectionRow connection={conn} onTest={onTest} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /test/i }));
    expect(await screen.findByText("Failed")).toBeInTheDocument();
  });

  it("disables the Test button while a test is in flight", async () => {
    const user = userEvent.setup();
    let resolve!: (v: { ok: boolean }) => void;
    const onTest = vi.fn(() => new Promise<{ ok: boolean }>((r) => { resolve = r; }));
    render(<ConnectionRow connection={conn} onTest={onTest} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /test/i }));
    expect(screen.getByRole("button", { name: /test/i })).toBeDisabled();
    resolve({ ok: true });
    expect(await screen.findByText("OK")).toBeInTheDocument();
  });

  it("shows a failure when onTest rejects", async () => {
    const user = userEvent.setup();
    const onTest = vi.fn().mockRejectedValue(new Error("network down"));
    render(<ConnectionRow connection={conn} onTest={onTest} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /test/i }));
    expect(await screen.findByText("network down")).toBeInTheDocument();
  });

  it("calls onRemove when the remove button is clicked", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<ConnectionRow connection={conn} onTest={vi.fn()} onRemove={onRemove} />);
    await user.click(screen.getByRole("button", { name: /remove/i }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("never renders the token (Connection has none)", () => {
    render(<ConnectionRow connection={conn} onTest={vi.fn()} onRemove={vi.fn()} />);
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });
});
