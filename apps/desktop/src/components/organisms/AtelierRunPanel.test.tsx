import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { mockRead, mockWrite } = vi.hoisted(() => ({
  mockRead: vi.fn(),
  mockWrite: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/atelierConfig", () => ({
  readAtelierConfig: mockRead,
  writeAtelierConfig: mockWrite,
}));

import { AtelierRunPanel } from "./AtelierRunPanel";

beforeEach(() => {
  mockRead.mockReset();
  mockWrite.mockClear();
  mockRead.mockResolvedValue({});
});

describe("AtelierRunPanel", () => {
  it("shows an empty state when no run command is configured", async () => {
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/repo"));
    expect(await screen.findByText(/no run command configured/i)).toBeInTheDocument();
  });

  it("renders Setup and Run buttons when both are configured", async () => {
    mockRead.mockResolvedValue({ setup: "npm install", run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("renders only the Run button when setup is not configured", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Setup" })).not.toBeInTheDocument();
  });

  it("calls onRun with the run command when the Run button is clicked", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    const onRun = vi.fn();
    render(<AtelierRunPanel folder="/repo" onRun={onRun} />);
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    expect(onRun).toHaveBeenCalledWith("Run", "npm run dev");
  });

  it("calls onRun with the setup command when the Setup button is clicked", async () => {
    mockRead.mockResolvedValue({ setup: "npm install", run: "npm run dev" });
    const onRun = vi.fn();
    render(<AtelierRunPanel folder="/repo" onRun={onRun} />);
    fireEvent.click(await screen.findByRole("button", { name: "Setup" }));
    expect(onRun).toHaveBeenCalledWith("Setup", "npm install");
  });

  it("collapses and expands the section", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    await screen.findByRole("button", { name: "Run" });
    const header = screen.getByRole("button", { name: "Run command" });
    fireEvent.click(header);
    expect(screen.queryByRole("button", { name: "Run" })).not.toBeInTheDocument();
    fireEvent.click(header);
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("enters edit mode, edits both commands, and saves them", async () => {
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /configure/i }));

    const setupInput = screen.getByLabelText(/setup command/i);
    const runInput = screen.getByLabelText(/run command/i);
    fireEvent.change(setupInput, { target: { value: "npm install" } });
    fireEvent.change(runInput, { target: { value: "npm run dev" } });

    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockWrite).toHaveBeenCalledWith("/repo", { setup: "npm install", run: "npm run dev" }),
    );
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("trims whitespace and drops empty commands on save", async () => {
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /configure/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "  npm run dev  " } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockWrite).toHaveBeenCalledWith("/repo", { setup: undefined, run: "npm run dev" }),
    );
  });

  it("shows an error and stays in edit mode when the save fails", async () => {
    mockWrite.mockRejectedValueOnce(new Error("disk full"));
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /configure/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "npm run dev" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/failed to save/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/run command/i)).toBeInTheDocument();
  });

  it("clears a prior save error when the retry succeeds", async () => {
    mockWrite.mockRejectedValueOnce(new Error("disk full"));
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /configure/i }));
    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "npm run dev" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText(/failed to save/i);

    mockWrite.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(screen.queryByText(/failed to save/i)).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("clears the save error when Cancel is clicked and discard is confirmed", async () => {
    mockWrite.mockRejectedValueOnce(new Error("disk full"));
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /configure/i }));
    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "npm run dev" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText(/failed to save/i);

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByText(/failed to save/i)).not.toBeInTheDocument());
  });

  it("cancels editing without saving once discard is confirmed", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "make dev" } });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));

    expect(mockWrite).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("clicking Cancel with unsaved edits opens a confirmation dialog instead of discarding immediately", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "make dev" } });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByLabelText(/run command/i)).toBeInTheDocument();
  });

  it("cancelling the discard confirmation keeps the edits", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "make dev" } });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));

    expect((screen.getByLabelText(/run command/i) as HTMLInputElement).value).toBe("make dev");
  });

  it("clicking Cancel with no unsaved edits discards immediately without a confirmation dialog", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("shows Edit… instead of Configure… once a command exists", async () => {
    mockRead.mockResolvedValue({ run: "npm run dev" });
    render(<AtelierRunPanel folder="/repo" onRun={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /edit/i })).toBeInTheDocument();
  });

  it("reloads config when folder changes", async () => {
    const { rerender } = render(<AtelierRunPanel folder="/repo-a" onRun={vi.fn()} />);
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/repo-a"));
    rerender(<AtelierRunPanel folder="/repo-b" onRun={vi.fn()} />);
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/repo-b"));
  });
});
