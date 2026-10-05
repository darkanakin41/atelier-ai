import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockOpenDialog } = vi.hoisted(() => ({ mockOpenDialog: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

import { IdentityFileField } from "./IdentityFileField";

beforeEach(() => {
  mockOpenDialog.mockReset();
});

describe("IdentityFileField", () => {
  it("reports typed changes and validates the value on blur", async () => {
    const onChange = vi.fn();
    const onValidate = vi.fn();
    const user = userEvent.setup();
    render(<IdentityFileField value="/keys/id" onChange={onChange} onValidate={onValidate} />);
    await user.type(screen.getByLabelText("Identity file"), "x");
    expect(onChange).toHaveBeenCalledWith("/keys/idx");
    await user.tab();
    expect(onValidate).toHaveBeenCalledWith("/keys/id");
  });

  it("fills and validates the picked file", async () => {
    mockOpenDialog.mockResolvedValue("C:\\keys\\id_ed25519");
    const onChange = vi.fn();
    const onValidate = vi.fn();
    const user = userEvent.setup();
    render(<IdentityFileField value="" onChange={onChange} onValidate={onValidate} />);
    await user.click(screen.getByRole("button", { name: /Browse/ }));
    expect(onChange).toHaveBeenCalledWith("C:\\keys\\id_ed25519");
    expect(onValidate).toHaveBeenCalledWith("C:\\keys\\id_ed25519");
  });

  it("does nothing when the picker is cancelled", async () => {
    mockOpenDialog.mockResolvedValue(null);
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<IdentityFileField value="" onChange={onChange} onValidate={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Browse/ }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows an error", () => {
    render(<IdentityFileField value="" onChange={vi.fn()} onValidate={vi.fn()} error="No such file: /k" />);
    expect(screen.getByText("No such file: /k")).toBeInTheDocument();
  });
});
