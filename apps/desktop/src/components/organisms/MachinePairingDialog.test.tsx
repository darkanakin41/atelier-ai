import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MachinePairingDialog } from "./MachinePairingDialog";

describe("MachinePairingDialog", () => {
  it("renders a labelled name input", () => {
    render(<MachinePairingDialog open onPair={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByLabelText("Machine name")).toBeInTheDocument();
  });

  it("disables Pair until a name is entered", () => {
    render(<MachinePairingDialog open onPair={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("button", { name: /pair this machine/i })).toBeDisabled();
  });

  it("calls onPair with the trimmed name on submit", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockResolvedValue(undefined);
    render(<MachinePairingDialog open onPair={onPair} onSkip={vi.fn()} />);

    await user.type(screen.getByLabelText("Machine name"), "  Work laptop  ");
    await user.click(screen.getByRole("button", { name: /pair this machine/i }));

    expect(onPair).toHaveBeenCalledWith("Work laptop");
  });

  it("submits on Enter in the name field", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockResolvedValue(undefined);
    render(<MachinePairingDialog open onPair={onPair} onSkip={vi.fn()} />);

    await user.type(screen.getByLabelText("Machine name"), "Work laptop{Enter}");

    expect(onPair).toHaveBeenCalledWith("Work laptop");
  });

  it("shows an error message when pairing fails", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockRejectedValue(new Error("network error"));
    render(<MachinePairingDialog open onPair={onPair} onSkip={vi.fn()} />);

    await user.type(screen.getByLabelText("Machine name"), "Work laptop");
    await user.click(screen.getByRole("button", { name: /pair this machine/i }));

    expect(await screen.findByText(/couldn't pair this machine/i)).toBeInTheDocument();
  });

  it("calls onSkip when 'Skip for now' is clicked, without pairing", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn();
    const onSkip = vi.fn();
    render(<MachinePairingDialog open onPair={onPair} onSkip={onSkip} />);

    await user.click(screen.getByRole("button", { name: /skip for now/i }));

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onPair).not.toHaveBeenCalled();
  });

  it("does not render when open is false", () => {
    render(<MachinePairingDialog open={false} onPair={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.queryByLabelText("Machine name")).not.toBeInTheDocument();
  });
});
