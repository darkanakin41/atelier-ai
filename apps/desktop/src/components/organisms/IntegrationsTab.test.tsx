import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Connection } from "@atelier/shared";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockClient = vi.hoisted(() => ({
  getConnections: vi.fn(),
  createConnection: vi.fn(),
  deleteConnection: vi.fn(),
  testConnection: vi.fn(),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { client: typeof mockClient }) => unknown) => sel({ client: mockClient }),
}));

import { IntegrationsTab } from "./IntegrationsTab";

const conn = (over: Partial<Connection> = {}): Connection => ({
  id: "c1",
  name: "Work GitLab",
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  createdAt: "2026-06-08T00:00:00.000Z",
  updatedAt: "2026-06-08T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  mockClient.getConnections.mockReset().mockResolvedValue([]);
  mockClient.createConnection.mockReset().mockResolvedValue(conn());
  mockClient.deleteConnection.mockReset().mockResolvedValue(undefined);
  mockClient.testConnection.mockReset().mockResolvedValue({ ok: true });
});

describe("IntegrationsTab", () => {
  it("renders the empty state when there are no connections", async () => {
    render(<IntegrationsTab />);
    expect(await screen.findByText(/no connections yet/i)).toBeInTheDocument();
  });

  it("tells the user the token needs the read_api scope", async () => {
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);
    expect(screen.getByText("read_api")).toBeInTheDocument();
  });

  it("falls back to empty on a fetch error", async () => {
    mockClient.getConnections.mockRejectedValue(new Error("boom"));
    render(<IntegrationsTab />);
    expect(await screen.findByText(/no connections yet/i)).toBeInTheDocument();
  });

  it("lists fetched connections", async () => {
    mockClient.getConnections.mockResolvedValue([conn(), conn({ id: "c2", name: "Second" })]);
    render(<IntegrationsTab />);
    expect(await screen.findByText("Work GitLab")).toBeInTheDocument();
    expect(screen.getByText("Second")).toBeInTheDocument();
  });

  it("never shows a password value for an existing connection", async () => {
    mockClient.getConnections.mockResolvedValue([conn()]);
    render(<IntegrationsTab />);
    await screen.findByText("Work GitLab");
    const password = document.querySelector('input[type="password"]') as HTMLInputElement;
    // The only password field is the add-form token, which must be empty.
    expect(password.value).toBe("");
  });

  it("Add connection is disabled until name, baseUrl and token are filled", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);

    const add = screen.getByRole("button", { name: /add connection/i });
    expect(add).toBeDisabled();

    await user.type(screen.getByLabelText(/^name$/i), "My GitLab");
    await user.type(screen.getByLabelText(/base url/i), "https://gitlab.example.com");
    expect(add).toBeDisabled();
    await user.type(screen.getByLabelText(/token/i), "glpat-secret");
    expect(add).not.toBeDisabled();
  });

  it("submits createConnection with the token and clears the token field", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);

    await user.type(screen.getByLabelText(/^name$/i), "My GitLab");
    await user.type(screen.getByLabelText(/base url/i), "https://gitlab.example.com");
    await user.type(screen.getByLabelText(/token/i), "glpat-secret");
    await user.click(screen.getByRole("button", { name: /add connection/i }));

    await waitFor(() => expect(mockClient.createConnection).toHaveBeenCalledTimes(1));
    expect(mockClient.createConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "My GitLab",
        provider: "gitlab",
        baseUrl: "https://gitlab.example.com",
        token: "glpat-secret",
      }),
    );
    // refetch after create
    await waitFor(() => expect(mockClient.getConnections).toHaveBeenCalledTimes(2));
    // token cleared
    await waitFor(() =>
      expect((screen.getByLabelText(/token/i) as HTMLInputElement).value).toBe(""),
    );
  });

  it("shows an error and keeps the fields when createConnection fails", async () => {
    const user = userEvent.setup();
    mockClient.createConnection.mockRejectedValue(new Error("backend down"));
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);

    await user.type(screen.getByLabelText(/^name$/i), "My GitLab");
    await user.type(screen.getByLabelText(/base url/i), "https://gitlab.example.com");
    await user.type(screen.getByLabelText(/token/i), "glpat-secret");
    await user.click(screen.getByRole("button", { name: /add connection/i }));

    expect(await screen.findByText("backend down")).toBeInTheDocument();
    // fields preserved so the user can retry
    expect((screen.getByLabelText(/token/i) as HTMLInputElement).value).toBe("glpat-secret");
  });

  it("ignores a failed delete without crashing", async () => {
    const user = userEvent.setup();
    mockClient.getConnections.mockResolvedValue([conn()]);
    mockClient.deleteConnection.mockRejectedValue(new Error("nope"));
    render(<IntegrationsTab />);
    await screen.findByText("Work GitLab");

    await user.click(screen.getByRole("button", { name: /remove work gitlab/i }));
    await waitFor(() => expect(mockClient.deleteConnection).toHaveBeenCalledWith("c1"));
    expect(screen.getByText("Work GitLab")).toBeInTheDocument();
  });

  it("removing a connection calls deleteConnection then refetches", async () => {
    const user = userEvent.setup();
    mockClient.getConnections.mockResolvedValue([conn()]);
    render(<IntegrationsTab />);
    await screen.findByText("Work GitLab");

    await user.click(screen.getByRole("button", { name: /remove work gitlab/i }));
    await waitFor(() => expect(mockClient.deleteConnection).toHaveBeenCalledWith("c1"));
    await waitFor(() => expect(mockClient.getConnections).toHaveBeenCalledTimes(2));
  });
});
