import { render, screen } from "@testing-library/react";
import { Check } from "lucide-react";
import { expect, it, vi } from "vitest";
import { AttentionActionList } from "./AttentionActionList";

it("shows the keys an answer sends in a colour that stays legible on the amber primary button", () => {
  render(<AttentionActionList actions={[{ key: "yes", label: "Yes", meta: "1↵", icon: Check, onClick: vi.fn(), primary: true }]} />);
  expect(screen.getByText("1↵")).toHaveClass("text-muted-foreground");
});
