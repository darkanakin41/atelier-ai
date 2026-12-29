import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatSettings } from "./ChatSettings";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const options = {
  modes: [
    { value: "default", name: "Ask first", description: "Asks" },
    { value: "bypassPermissions", name: "Bypass permissions", description: "Never asks" },
  ],
  models: [
    { value: "default", name: "Default", description: "", resolved: "claude-opus", efforts: ["low", "high"] },
    { value: "opus", name: "Opus", description: "", resolved: "claude-opus", efforts: ["low", "high"] },
    { value: "haiku", name: "Haiku", description: "", resolved: "claude-haiku", efforts: [] },
  ],
};
const chat = { options, mode: "default", model: "claude-opus", effort: "high" };
const onChange = vi.fn();
const pick = async (menu: RegExp, option: RegExp) => {
  await userEvent.click(screen.getByRole("combobox", { name: menu }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

beforeEach(() => onChange.mockReset());

it("shows what Claude runs with, and changes the model and the effort", async () => {
  render(<ChatSettings agent="Claude" chat={chat} visible onChange={onChange} />);
  expect(screen.getAllByRole("combobox").map((c) => c.getAttribute("aria-label"))).toEqual([
    "Permission mode: Ask first", "Model: Opus", "Effort: High effort",
  ]);
  await pick(/Model/, /Haiku/);
  await pick(/Effort/, /Low/);
  expect(onChange.mock.calls).toEqual([[{ type: "model", value: "haiku" }], [{ type: "effort", value: "low" }]]);
});

it("asks before it bypasses permissions", async () => {
  render(<ChatSettings agent="Claude" chat={chat} visible onChange={onChange} />);
  await pick(/mode/, /Bypass/);
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(onChange).not.toHaveBeenCalled();
  await pick(/mode/, /Bypass/);
  await userEvent.click(await screen.findByRole("button", { name: "Bypass permissions" }));
  expect(onChange).toHaveBeenCalledWith({ type: "mode", value: "bypassPermissions" });
});

it("names a model that is not in the list, without an effort, and shows nothing before Claude reports", () => {
  const { rerender, container } = render(<ChatSettings agent="Claude" chat={{ ...chat, model: "custom-1" }} visible onChange={onChange} />);
  expect(screen.getByRole("combobox", { name: "Model: custom-1" })).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: /Effort/ })).not.toBeInTheDocument();
  rerender(<ChatSettings agent="Claude" chat={{}} visible onChange={onChange} />);
  expect(container).toBeEmptyDOMElement();
});
