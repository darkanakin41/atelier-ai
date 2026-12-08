import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/organisms/SshHostForm", () => ({
  SshHostForm: ({ host, secondaryActions }: { host?: { alias: string }; secondaryActions?: React.ReactNode }) => (
    <div>
      form for {host?.alias}
      {secondaryActions}
    </div>
  ),
}));

import { MachineConnectionTab } from "./MachineConnectionTab";

describe("MachineConnectionTab", () => {
  it("says this machine needs no SSH connection", () => {
    render(<MachineConnectionTab onRemove={vi.fn()} />);
    expect(screen.getByText(/There is no SSH connection to set up/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove machine" })).not.toBeInTheDocument();
  });

  it("edits a host's SSH settings inline and removes it on request", async () => {
    const onRemove = vi.fn();
    render(<MachineConnectionTab host={{ alias: "forge" }} onRemove={onRemove} />);
    expect(screen.getByText("form for forge")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove machine" }));
    expect(onRemove).toHaveBeenCalled();
  });
});
