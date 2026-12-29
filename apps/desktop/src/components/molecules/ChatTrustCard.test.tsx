import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatTrustCard } from "./ChatTrustCard";

it("names the folder with its hidden characters, and does nothing before an answer", () => {
  const onTrust = vi.fn();
  const onOpenInTerminal = vi.fn();
  render(<ChatTrustCard agent="OpenCode" folder={"/w/a\u202eb"} host="prod" onTrust={onTrust} onOpenInTerminal={onOpenInTerminal} />);
  expect(screen.getByText("Trust this folder on prod?")).toBeInTheDocument();
  expect(screen.getByText("/w/a<U+202E>b")).toBeInTheDocument();
  expect(screen.getByText(/OpenCode has not started yet/)).toBeInTheDocument();
  expect(onTrust).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open in terminal" }));
  expect(onOpenInTerminal).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Trust and start" }));
  expect(onTrust).toHaveBeenCalledOnce();
});
