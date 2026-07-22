import { describe, it, expect } from "vitest";
import { redact } from "./redact.js";

describe("redact", () => {
  it("redacts an AWS access key", () => {
    expect(redact("key: AKIAIOSFODNN7EXAMPLE")).toBe("key: [redacted:aws-access-key]");
  });

  it("redacts an aws_secret_access_key line", () => {
    expect(redact("aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")).toBe(
      "[redacted:aws-secret-key]",
    );
  });

  it("redacts a GitHub personal access token", () => {
    const token = "ghp_" + "a".repeat(36);
    expect(redact(`token=${token}`)).toBe("token=[redacted:github-token]");
  });

  it("redacts a GitLab personal access token", () => {
    const token = "glpat-" + "a".repeat(20);
    expect(redact(`token=${token}`)).toBe("token=[redacted:gitlab-token]");
  });

  it("redacts a PEM private key block", () => {
    const pem = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEowIBAAKCAQEA...",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");
    expect(redact(pem)).toBe("[redacted:private-key]");
  });

  it("redacts a JWT", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(redact(`Authorization: Bearer ${jwt}`)).toBe("Authorization: Bearer [redacted:jwt]");
  });

  it("redacts a Slack token", () => {
    expect(redact("xoxb-123456789012-abcdefghij")).toBe("[redacted:slack-token]");
  });

  it("redacts a generic .env-style secret while keeping the key name visible", () => {
    expect(redact("MY_API_KEY=sk-abc123def456")).toBe("MY_API_KEY=[redacted:generic]");
  });

  it("redacts a generic export-prefixed secret", () => {
    expect(redact("export DB_PASSWORD=hunter2")).toBe("export DB_PASSWORD=[redacted:generic]");
  });

  it("redacts multiple distinct secrets in the same chunk", () => {
    const input = "AKIAIOSFODNN7EXAMPLE and MY_TOKEN=abc123";
    expect(redact(input)).toBe("[redacted:aws-access-key] and MY_TOKEN=[redacted:generic]");
  });

  it("leaves plain text untouched", () => {
    expect(redact("just a normal log line")).toBe("just a normal log line");
  });

  it("returns an empty string for empty input", () => {
    expect(redact("")).toBe("");
  });

  it("does not redact a random UUID", () => {
    const uuid = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    expect(redact(`request id: ${uuid}`)).toBe(`request id: ${uuid}`);
  });

  it("does not redact a base64-encoded value that isn't a JWT", () => {
    const value = "config=Zm9vYmFyYmF6cXV1eA==";
    expect(redact(value)).toBe(value);
  });

  it("does not redact a normal PORT env line", () => {
    expect(redact("PORT=3000")).toBe("PORT=3000");
  });

  it("skips the full pattern pass when the prefilter finds no match", () => {
    const input = "nothing suspicious here, just chatter";
    expect(redact(input)).toBe(input);
  });
});
