import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("./GitLabBoardForm", () => ({
  GitLabBoardForm: () => <div data-testid="gitlab-form" />,
}));
vi.mock("./JiraBoardForm", () => ({
  JiraBoardForm: () => <div data-testid="jira-form" />,
}));
vi.mock("./GitHubBoardForm", () => ({
  GitHubBoardForm: () => <div data-testid="github-form" />,
}));

import { QueryForm } from "./QueryForm";

describe("QueryForm", () => {
  it("dispatches to GitLabBoardForm for the gitlab provider", () => {
    render(<QueryForm provider="gitlab" value={{}} onChange={() => {}} />);
    expect(screen.getByTestId("gitlab-form")).toBeInTheDocument();
    expect(screen.queryByTestId("jira-form")).not.toBeInTheDocument();
    expect(screen.queryByTestId("github-form")).not.toBeInTheDocument();
  });

  it("dispatches to JiraBoardForm for the jira provider", () => {
    render(<QueryForm provider="jira" value={{}} onChange={() => {}} />);
    expect(screen.getByTestId("jira-form")).toBeInTheDocument();
    expect(screen.queryByTestId("gitlab-form")).not.toBeInTheDocument();
    expect(screen.queryByTestId("github-form")).not.toBeInTheDocument();
  });

  it("dispatches to GitHubBoardForm for the github provider", () => {
    render(<QueryForm provider="github" value={{}} onChange={() => {}} />);
    expect(screen.getByTestId("github-form")).toBeInTheDocument();
    expect(screen.queryByTestId("gitlab-form")).not.toBeInTheDocument();
    expect(screen.queryByTestId("jira-form")).not.toBeInTheDocument();
  });
});
