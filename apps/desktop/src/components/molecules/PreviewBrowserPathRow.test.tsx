import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PreviewBrowserPathRow } from "@/components/molecules/PreviewBrowserPathRow";

const mockOpenDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

describe("PreviewBrowserPathRow", () => {
  it("shows Auto-detected and hides the reset button when no path is set", () => {
    render(<PreviewBrowserPathRow value={undefined} onChange={vi.fn()} />);
    expect(screen.getByText("Auto-detected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset to auto-detect" })).not.toBeInTheDocument();
  });

  it("shows the saved path and a reset button when a path is set", () => {
    render(<PreviewBrowserPathRow value={"C:\\custom\\msedge.exe"} onChange={vi.fn()} />);
    expect(screen.getByText("C:\\custom\\msedge.exe")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset to auto-detect" })).toBeInTheDocument();
  });

  it("sets the full path as a title attribute for hover-inspection when truncated", () => {
    render(<PreviewBrowserPathRow value={"C:\\custom\\msedge.exe"} onChange={vi.fn()} />);
    expect(screen.getByText("C:\\custom\\msedge.exe")).toHaveAttribute("title", "C:\\custom\\msedge.exe");
  });

  it("calls onChange with undefined when reset is clicked", () => {
    const onChange = vi.fn();
    render(<PreviewBrowserPathRow value={"C:\\custom\\msedge.exe"} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset to auto-detect" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("calls onChange with the picked path when the dialog returns one", async () => {
    mockOpenDialog.mockResolvedValueOnce("C:\\picked\\msedge.exe");
    const onChange = vi.fn();
    render(<PreviewBrowserPathRow value={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith("C:\\picked\\msedge.exe"));
    expect(mockOpenDialog).toHaveBeenCalledWith({
      multiple: false,
      filters: [
        { name: "Executable", extensions: ["exe"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
  });

  it("does not call onChange when the dialog is cancelled", async () => {
    mockOpenDialog.mockResolvedValueOnce(null);
    const onChange = vi.fn();
    render(<PreviewBrowserPathRow value={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    await vi.waitFor(() => expect(mockOpenDialog).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });
});
