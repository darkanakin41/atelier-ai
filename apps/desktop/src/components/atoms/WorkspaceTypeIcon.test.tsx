import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { WorkspaceTypeIcon } from "./WorkspaceTypeIcon";

describe("WorkspaceTypeIcon", () => {
  it("renders a Kanban icon when type is board", () => {
    const { container } = render(<WorkspaceTypeIcon type="board" />);
    expect(container.querySelector(".lucide-kanban")).toBeInTheDocument();
  });

  it("renders nothing when type is workbench", () => {
    const { container } = render(<WorkspaceTypeIcon type="workbench" />);
    expect(container.firstChild).toBeNull();
  });

  it("passes className through to the rendered icon", () => {
    const { container } = render(<WorkspaceTypeIcon type="board" className="text-blue-500" />);
    const icon = container.querySelector(".lucide-kanban");
    expect(icon).toHaveClass("text-blue-500");
  });
});
