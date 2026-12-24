import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { AccountRow } from "./AccountRow";

describe("AccountRow", () => {
  it("renders the label and a caption when given", () => {
    render(<AccountRow label="This machine" dot={{ status: "idle" }} caption="Currently logged in" placeholder="Checking…" />);
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("Currently logged in")).toBeInTheDocument();
    expect(screen.getByText("Checking…")).toBeInTheDocument();
  });

  it("renders lines in decreasing emphasis instead of the placeholder", () => {
    render(
      <AccountRow
        label="This machine"
        dot={{ status: "working" }}
        lines={["x@y.z", "Acme", "Jane"]}
        placeholder="Checking…"
      />,
    );
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Jane")).toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
  });

  it("shows the placeholder as a tooltip trigger when an errorTooltip is given", async () => {
    render(<AccountRow label="prod" dot={{ status: "exited" }} placeholder="Connection failed" errorTooltip="timeout" />);
    const el = screen.getByText("Connection failed");
    el.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("timeout");
  });

  it("does not wrap the placeholder in a tooltip when there is no errorTooltip", async () => {
    render(<AccountRow label="prod" dot={{ status: "idle" }} placeholder="Not linked yet" />);
    screen.getByText("Not linked yet").focus();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("renders a badge next to the label", () => {
    render(<AccountRow label="Work" dot={{ tone: "primary" }} placeholder="w@y.z" badge={<span>ACTIVE</span>} />);
    expect(screen.getByText("ACTIVE")).toBeInTheDocument();
  });

  it("renders trailing content and a footnote", () => {
    render(
      <AccountRow
        label="Work"
        dot={{ tone: "primary" }}
        lines={["w@y.z"]}
        trailing={<button>Delete</button>}
        footnote={<span>Last used 2d ago</span>}
      />,
    );
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByText("Last used 2d ago")).toBeInTheDocument();
  });

  it("names the dot after the account's own state, not a session's", () => {
    render(<AccountRow label="work" dot={{ status: "blocked" }} placeholder="Not logged in" />);
    expect(screen.getByRole("img", { name: "Not logged in" })).toBeInTheDocument();
  });
});
