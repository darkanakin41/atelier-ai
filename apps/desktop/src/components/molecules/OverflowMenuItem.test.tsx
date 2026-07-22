import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Bookmark } from "lucide-react";
import { OverflowMenuItem } from "./OverflowMenuItem";
import { FLAGGED_COLOR } from "@/lib/flagColors";

describe("OverflowMenuItem", () => {
  it("renders its label", () => {
    render(<OverflowMenuItem icon={Bookmark} label="Flag for follow-up" />);
    expect(screen.getByRole("button", { name: /flag for follow-up/i })).toBeInTheDocument();
  });

  it("uses the muted styling and not the active color when inactive", () => {
    render(<OverflowMenuItem icon={Bookmark} label="Flag for follow-up" />);
    const btn = screen.getByRole("button");
    expect(btn.className).toContain("text-muted-foreground");
    expect(btn.className).not.toContain(FLAGGED_COLOR);
  });

  it("applies the active color when active is true", () => {
    render(<OverflowMenuItem icon={Bookmark} label="Clear follow-up flag" active />);
    expect(screen.getByRole("button").className).toContain(FLAGGED_COLOR);
  });

  it("calls onClick when clicked", () => {
    const onClick = vi.fn();
    render(<OverflowMenuItem icon={Bookmark} label="Reset session" onClick={onClick} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("forwards extra button props (e.g. from an asChild trigger)", () => {
    render(<OverflowMenuItem icon={Bookmark} label="Add handoff note" data-state="closed" />);
    expect(screen.getByRole("button")).toHaveAttribute("data-state", "closed");
  });
});
