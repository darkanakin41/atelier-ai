import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ListRow } from "./ListRow";

describe("ListRow", () => {
  it("renders a div when no onClick is provided", () => {
    render(
      <ListRow data-testid="row" ariaLabel="Read-only row">
        Row
      </ListRow>,
    );
    const row = screen.getByTestId("row");
    expect(row.tagName).toBe("DIV");
    expect(row).toHaveAttribute("aria-label", "Read-only row");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders a button when onClick is provided and calls it on click", async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(
      <ListRow data-testid="row" ariaLabel="Open row" onClick={onClick}>
        Row
      </ListRow>,
    );
    const row = screen.getByRole("button", { name: "Open row" });
    expect(row.tagName).toBe("BUTTON");
    await user.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("defaults to the default density", () => {
    render(<ListRow data-testid="row">Row</ListRow>);
    expect(screen.getByTestId("row")).toHaveClass("h-8");
  });

  it("applies the dense density height", () => {
    render(
      <ListRow data-testid="row" density="dense">
        Row
      </ListRow>,
    );
    expect(screen.getByTestId("row")).toHaveClass("h-6");
  });

  it("applies the comfortable density height", () => {
    render(
      <ListRow data-testid="row" density="comfortable">
        Row
      </ListRow>,
    );
    expect(screen.getByTestId("row")).toHaveClass("h-10");
  });

  it("applies active styling only when active", () => {
    const { rerender } = render(
      <ListRow data-testid="row">Row</ListRow>,
    );
    expect(screen.getByTestId("row")).toHaveClass("text-muted-foreground");
    expect(screen.getByTestId("row")).not.toHaveClass("bg-muted");

    rerender(
      <ListRow data-testid="row" active>
        Row
      </ListRow>,
    );
    expect(screen.getByTestId("row")).toHaveClass("bg-muted");
    expect(screen.getByTestId("row")).toHaveClass("text-foreground");
    expect(screen.getByTestId("row")).not.toHaveClass("text-muted-foreground");
  });

  it("renders leading, children, and trailing, with trailing pushed right", () => {
    render(
      <ListRow leading={<span>lead</span>} trailing={<span>tail</span>}>
        Body
      </ListRow>,
    );
    expect(screen.getByText("lead")).toBeInTheDocument();
    expect(screen.getByText("Body")).toBeInTheDocument();
    expect(screen.getByText("tail")).toBeInTheDocument();
    expect(screen.getByText("tail").parentElement).toHaveClass("ml-auto");
  });

  it("merges custom class names", () => {
    render(
      <ListRow data-testid="row" className="custom-class">
        Row
      </ListRow>,
    );
    expect(screen.getByTestId("row")).toHaveClass("custom-class");
  });
});
