import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/RemoteFolderPicker", () => ({
  RemoteFolderPicker: ({ host, value, onChange }: { host: string; value: string; onChange: (v: string) => void }) => (
    <input id="remote-folder" aria-label={`Folder on ${host}`} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import { RemoteFolderForm } from "./RemoteFolderForm";

function setup(value: string) {
  const props = { onChange: vi.fn(), onSubmit: vi.fn(), onCancel: vi.fn() };
  render(<RemoteFolderForm host="prod" value={value} submitLabel="Add" {...props} />);
  return props;
}

describe("RemoteFolderForm", () => {
  it("disables submit until a folder is picked", () => {
    setup("");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("submits and cancels through its callbacks", async () => {
    const user = userEvent.setup();
    const props = setup("/srv/api");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onSubmit).toHaveBeenCalledOnce();
    expect(props.onCancel).toHaveBeenCalledOnce();
  });

  it("forwards folder edits", async () => {
    const user = userEvent.setup();
    const props = setup("");
    await user.type(screen.getByRole("textbox", { name: "Folder on prod" }), "/");
    expect(props.onChange).toHaveBeenCalledWith("/");
  });
});
