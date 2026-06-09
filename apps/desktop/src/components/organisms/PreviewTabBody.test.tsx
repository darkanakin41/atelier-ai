import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PreviewTabBody } from "./PreviewTabBody";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const baseProps = {
  workspaceId: "ws-1",
  url: "http://localhost:5173",
  detectedUrl: null,
  onOpenUrl: vi.fn(),
  onClose: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PreviewTabBody", () => {
  it("renders the active URL in the URL bar input", () => {
    render(<PreviewTabBody {...baseProps} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("does not show detection banner when detectedUrl is null", () => {
    render(<PreviewTabBody {...baseProps} detectedUrl={null} />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("does not show detection banner when detectedUrl equals url", () => {
    render(<PreviewTabBody {...baseProps} detectedUrl="http://localhost:5173" />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("shows detection banner when detectedUrl differs from url", () => {
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    expect(screen.getByText(/dev server detected/i)).toBeInTheDocument();
    expect(screen.getByText(/localhost:5173/)).toBeInTheDocument();
  });

  it("calls onOpenUrl with detectedUrl when banner Open button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl="http://localhost:5173" onOpenUrl={onOpenUrl} />);
    fireEvent.click(screen.getByRole("button", { name: /open/i }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("calls onOpenUrl when Enter is pressed in the URL input", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewTabBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:3000" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:3000");
  });

  it("calls onClose when the close button is clicked", () => {
    const onClose = vi.fn();
    render(<PreviewTabBody {...baseProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /close preview/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("calls invoke preview_open when a url is provided", () => {
    render(<PreviewTabBody {...baseProps} />);
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({
      id: "ws-1",
      url: "http://localhost:5173",
    }));
  });

  it("calls invoke preview_close on unmount", () => {
    const { unmount } = render(<PreviewTabBody {...baseProps} />);
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", { id: "ws-1" });
  });

  it("pre-fills input with detectedUrl when url is null", () => {
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("pre-fills input with empty string when both url and detectedUrl are null", () => {
    render(<PreviewTabBody {...baseProps} url={null} detectedUrl={null} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("");
  });

  it("calls onOpenUrl with current input value when reload button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewTabBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:8000" } });
    fireEvent.click(screen.getByRole("button", { name: /reload preview/i }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:8000");
  });
});
