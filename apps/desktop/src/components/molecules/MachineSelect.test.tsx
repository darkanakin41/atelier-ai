import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MachineSelect } from "./MachineSelect";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("MachineSelect", () => {
  it("shows this machine when no host is set", () => {
    render(<MachineSelect id="m" hosts={["prod"]} onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("This machine");
  });

  it("shows the selected host", () => {
    render(<MachineSelect id="m" host="prod" hosts={["prod"]} onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("prod");
  });

  it("reports a picked host by alias", async () => {
    const onChange = vi.fn();
    render(<MachineSelect id="m" hosts={["prod", "staging"]} onChange={onChange} />);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("option", { name: "staging" }));
    expect(onChange).toHaveBeenCalledWith("staging");
  });

  it("reports this machine as undefined", async () => {
    const onChange = vi.fn();
    render(<MachineSelect id="m" host="prod" hosts={["prod"]} onChange={onChange} />);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("option", { name: "This machine" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });
});
