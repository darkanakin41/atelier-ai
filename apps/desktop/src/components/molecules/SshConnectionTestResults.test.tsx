import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SshConnectionTestResults } from "./SshConnectionTestResults";

describe("SshConnectionTestResults", () => {
  it("shows each check's status and its detail, omitting detail for skipped checks", () => {
    render(
      <SshConnectionTestResults
        rows={[
          { id: "connection", label: "SSH connection", outcome: { status: "fail", detail: "Connection timed out" } },
          { id: "agent", label: "claude on PATH", outcome: { status: "skipped" } },
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("SSH connection failed");
    expect(items[0]).toHaveTextContent("Connection timed out");
    expect(items[1].textContent).toBe("claude on PATH skipped");
  });
});
