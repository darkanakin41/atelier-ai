import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/RemoteFolderPicker", () => ({
  RemoteFolderPicker: ({ host, onSelect }: { host: string; onSelect: (v: string) => void }) => (
    <button type="button" onClick={() => onSelect("/srv/api")}>
      Use folder on {host}
    </button>
  ),
}));

import { RemoteFolderForm } from "./RemoteFolderForm";

function setup() {
  const props = { onSelect: vi.fn(), onCancel: vi.fn() };
  render(<RemoteFolderForm host="prod" {...props} />);
  return props;
}

describe("RemoteFolderForm", () => {
  it("forwards the picked folder", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("button", { name: "Use folder on prod" }));
    expect(props.onSelect).toHaveBeenCalledWith("/srv/api");
  });

  it("cancels through its callback", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancel).toHaveBeenCalledOnce();
    expect(props.onSelect).not.toHaveBeenCalled();
  });
});
