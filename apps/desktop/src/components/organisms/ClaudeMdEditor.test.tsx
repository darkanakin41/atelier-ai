import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { ClaudeMdEditor } from "./ClaudeMdEditor";

const DEFAULT_PROPS = { folder: "/repo" };

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("ClaudeMdEditor", () => {
  it("shows a loading spinner before invoke resolves", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    expect(document.querySelector("svg.animate-spin")).toBeInTheDocument();
  });

  it("calls local_read_file for CLAUDE.md when remoteHost is not provided", async () => {
    mockInvoke.mockResolvedValue("# Hello");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/repo/CLAUDE.md" }),
    );
  });

  it("calls remote_read_file when remoteHost is provided", async () => {
    mockInvoke.mockResolvedValue("# Hello");
    render(<ClaudeMdEditor folder="/srv/app" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_read_file", {
        host: "dev.example.com",
        path: "/srv/app/CLAUDE.md",
      }),
    );
  });

  it("loads existing content into the textarea", async () => {
    mockInvoke.mockResolvedValue("# Existing instructions");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md") as HTMLTextAreaElement);
    expect(textarea.value).toBe("# Existing instructions");
  });

  it("starts with an empty, editable textarea when the file does not exist yet", async () => {
    mockInvoke.mockRejectedValue({ code: "not_found", message: "file not found" });
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md") as HTMLTextAreaElement);
    expect(textarea.value).toBe("");
    expect(screen.queryByText("file not found")).not.toBeInTheDocument();
  });

  it("shows a visible error for a real read failure", async () => {
    mockInvoke.mockRejectedValue({ code: "io_error", message: "permission denied" });
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("permission denied")).toBeInTheDocument());
    expect(screen.queryByLabelText("Edit CLAUDE.md")).not.toBeInTheDocument();
  });

  it("shows saved status once loaded and disables Save with nothing dirty", async () => {
    mockInvoke.mockResolvedValue("# Hello");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("saved")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("marks content as unsaved after editing, then saves on click", async () => {
    mockInvoke.mockResolvedValueOnce("# Hello");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md"));

    await userEvent.type(textarea, "!");
    expect(screen.getByText("unsaved")).toBeInTheDocument();

    mockInvoke.mockResolvedValueOnce(undefined);
    const saveButton = screen.getByRole("button", { name: /save/i });
    expect(saveButton).not.toBeDisabled();
    await userEvent.click(saveButton);

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("write_text_file", {
        path: "/repo/CLAUDE.md",
        content: "# Hello!",
      }),
    );
    await waitFor(() => expect(screen.getByText("saved")).toBeInTheDocument());
  });

  it("saves via remote_write_text_file when remoteHost is provided", async () => {
    mockInvoke.mockResolvedValueOnce("# Hello");
    render(<ClaudeMdEditor folder="/srv/app" remoteHost="dev.example.com" />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md"));
    await userEvent.type(textarea, "!");

    mockInvoke.mockResolvedValueOnce(undefined);
    await userEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_write_text_file", {
        host: "dev.example.com",
        path: "/srv/app/CLAUDE.md",
        content: "# Hello!",
      }),
    );
  });

  it("shows a save-failed indicator and keeps the edit when the write rejects", async () => {
    mockInvoke.mockResolvedValueOnce("# Hello");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md") as HTMLTextAreaElement);
    await userEvent.type(textarea, "!");

    mockInvoke.mockRejectedValueOnce({ code: "io_error", message: "disk full" });
    await userEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(screen.getByText("save failed")).toBeInTheDocument());
    expect(textarea.value).toBe("# Hello!");
  });

  it("ignores a stale save response after switching files mid-save", async () => {
    mockInvoke.mockResolvedValueOnce("claude content");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(
      () => screen.getByLabelText("Edit CLAUDE.md") as HTMLTextAreaElement,
    );
    await userEvent.type(textarea, "!");

    let resolveSave: (() => void) | undefined;
    mockInvoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(screen.getByText("saving…")).toBeInTheDocument();

    mockInvoke.mockResolvedValueOnce("agents content");
    await userEvent.click(screen.getByRole("button", { name: "AGENTS.md" }));
    const agentsTextarea = await waitFor(
      () => screen.getByLabelText("Edit AGENTS.md") as HTMLTextAreaElement,
    );
    await userEvent.type(agentsTextarea, "?");

    // The stale CLAUDE.md save resolves after the user has switched files and
    // made a new, unrelated edit — it must not mark AGENTS.md as saved.
    resolveSave?.();
    await waitFor(() => expect(screen.getByText("unsaved")).toBeInTheDocument());
    expect(agentsTextarea.value).toBe("agents content?");
  });

  it("renders exactly the CLAUDE.md, AGENTS.md and GEMINI.md tabs", async () => {
    mockInvoke.mockResolvedValue("");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByLabelText("Edit CLAUDE.md")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "CLAUDE.md" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AGENTS.md" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "GEMINI.md" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "scratch-memory.md" })).not.toBeInTheDocument();
  });

  it("switches between CLAUDE.md, AGENTS.md and GEMINI.md, reloading content for each", async () => {
    mockInvoke.mockResolvedValueOnce("claude content");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByLabelText("Edit CLAUDE.md")).toBeInTheDocument());

    mockInvoke.mockResolvedValueOnce("agents content");
    await userEvent.click(screen.getByRole("button", { name: "AGENTS.md" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/repo/AGENTS.md" }),
    );
    const textarea = await waitFor(() => screen.getByLabelText("Edit AGENTS.md") as HTMLTextAreaElement);
    expect(textarea.value).toBe("agents content");
  });

  it("supports saving with Ctrl+S", async () => {
    mockInvoke.mockResolvedValueOnce("# Hello");
    render(<ClaudeMdEditor {...DEFAULT_PROPS} />);
    const textarea = await waitFor(() => screen.getByLabelText("Edit CLAUDE.md"));
    await userEvent.type(textarea, "!");

    mockInvoke.mockResolvedValueOnce(undefined);
    await userEvent.type(textarea, "{Control>}s{/Control}");

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("write_text_file", {
        path: "/repo/CLAUDE.md",
        content: "# Hello!",
      }),
    );
  });
});
