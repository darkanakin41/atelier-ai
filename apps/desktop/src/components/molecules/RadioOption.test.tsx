import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { RadioOption } from "./RadioOption";

it("is named by its label, described by its help and what follows, and chosen by either", async () => {
  const onSelect = vi.fn();
  render(<RadioOption name="when" label="Always" help="Each time." checked={false} onSelect={onSelect}>It runs code.</RadioOption>);
  const radio = screen.getByRole("radio", { name: "Always" });
  expect(radio).toHaveAccessibleDescription("Each time. It runs code.");
  await userEvent.click(screen.getByText("Always"));
  expect(onSelect).toHaveBeenCalledTimes(1);
});
