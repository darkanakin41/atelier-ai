import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ErrorEvent } from "@sentry/react";

const { mockGetClient } = vi.hoisted(() => ({ mockGetClient: vi.fn() }));

vi.mock("@sentry/react", () => ({
  getClient: mockGetClient,
}));

const { setSentryEnabled, scrubPaths, filterBreadcrumb, scrubEvent } = await import("./telemetry");

beforeEach(() => {
  mockGetClient.mockReset();
});

describe("setSentryEnabled", () => {
  it("sets enabled on the live client options when a client exists", () => {
    const options = { enabled: false };
    mockGetClient.mockReturnValue({ getOptions: () => options });

    setSentryEnabled(true);

    expect(options.enabled).toBe(true);
  });

  it("can disable a previously-enabled client", () => {
    const options = { enabled: true };
    mockGetClient.mockReturnValue({ getOptions: () => options });

    setSentryEnabled(false);

    expect(options.enabled).toBe(false);
  });

  it("does nothing when no client exists yet", () => {
    mockGetClient.mockReturnValue(undefined);
    expect(() => setSentryEnabled(true)).not.toThrow();
  });
});

describe("scrubPaths", () => {
  it("redacts a Windows absolute path", () => {
    expect(scrubPaths("failed to read C:\\Users\\pierre\\repo\\file.txt")).toBe(
      "failed to read <path>",
    );
  });

  it("redacts a Unix home-directory path", () => {
    expect(scrubPaths("open /home/pierre/repo/file.txt failed")).toBe("open <path> failed");
  });

  it("leaves text with no path untouched", () => {
    expect(scrubPaths("connection refused")).toBe("connection refused");
  });

  it("redacts a lowercase /users/ path", () => {
    expect(scrubPaths("at /users/pierre/repo")).toBe("at <path>");
  });

  it("redacts a macOS temp path", () => {
    expect(scrubPaths("wrote /var/folders/ab/tmp123")).toBe("wrote <path>");
  });
});

describe("filterBreadcrumb", () => {
  it.each(["console", "fetch", "xhr"])("drops %s breadcrumbs", (category) => {
    expect(filterBreadcrumb({ category })).toBeNull();
  });

  it("keeps other breadcrumb categories", () => {
    const breadcrumb = { category: "navigation" };
    expect(filterBreadcrumb(breadcrumb)).toBe(breadcrumb);
  });

  it("keeps breadcrumbs with no category", () => {
    const breadcrumb = {};
    expect(filterBreadcrumb(breadcrumb)).toBe(breadcrumb);
  });

  it("scrubs paths from a kept breadcrumb's message", () => {
    const breadcrumb = { category: "ui.click", message: "button#open C:\\Users\\pierre\\repo" };
    expect(filterBreadcrumb(breadcrumb)?.message).toBe("button#open <path>");
  });

  it("leaves a kept breadcrumb with no message untouched", () => {
    const breadcrumb = { category: "navigation" };
    expect(filterBreadcrumb(breadcrumb)).toEqual({ category: "navigation" });
  });
});

describe("scrubEvent", () => {
  it("redacts paths from every exception value", () => {
    const event = {
      exception: {
        values: [{ value: "ENOENT: C:\\Users\\pierre\\file.txt" }, { value: "second /home/pierre/x" }],
      },
    } as ErrorEvent;

    const result = scrubEvent(event);

    expect(result.exception?.values?.[0].value).toBe("ENOENT: <path>");
    expect(result.exception?.values?.[1].value).toBe("second <path>");
  });

  it("redacts paths from the event message", () => {
    const event = { message: "read failed at /Users/pierre/repo" } as ErrorEvent;
    expect(scrubEvent(event).message).toBe("read failed at <path>");
  });

  it("passes through an event with no exception or message", () => {
    const event = {} as ErrorEvent;
    expect(scrubEvent(event)).toEqual({});
  });
});
