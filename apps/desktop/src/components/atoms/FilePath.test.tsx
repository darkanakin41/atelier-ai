import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FilePath } from "./FilePath";

describe("FilePath", () => {
  it("shows the name first, and lets only the directory give up its room", () => {
    render(<FilePath path="src/Billing/WebhookController.php" />);
    const name = screen.getByText("WebhookController.php");
    const directory = screen.getByText("src/Billing");
    expect(name.compareDocumentPosition(directory)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(directory).toHaveClass("shrink-[9999]", "min-w-0");
    expect(name).not.toHaveClass("shrink-[9999]");
    expect(screen.getByTitle("src/Billing/WebhookController.php")).toBeInTheDocument();
  });

  it("shows a file at the root by its name alone", () => {
    render(<FilePath path="README.md" />);
    expect(screen.getByTitle("README.md")).toHaveTextContent(/^README\.md$/);
  });
});
