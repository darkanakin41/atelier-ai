import { describe, it, expect } from "vitest";
import { classifyRemoteLsError, describeRemoteLsError } from "./remoteLsError";

describe("classifyRemoteLsError", () => {
  it("recognises the backend's folder permission-denied message", () => {
    expect(classifyRemoteLsError("Can't read this folder — permission denied on prod.")).toBe("permission-denied");
  });

  it("recognises a missing path from find's stderr", () => {
    expect(classifyRemoteLsError("find: '/nope': No such file or directory")).toBe("not-found");
  });

  it("treats an ssh auth failure as unreachable, not a folder permission error", () => {
    expect(classifyRemoteLsError("prod: Permission denied (publickey).")).toBe("unreachable");
  });

  it("falls back to unreachable for anything else", () => {
    expect(classifyRemoteLsError("ssh: connect to host prod port 22: Connection refused")).toBe("unreachable");
  });
});

describe("describeRemoteLsError", () => {
  it("names the missing path and host", () => {
    expect(describeRemoteLsError("not-found", "prod", "~/gone")).toBe("~/gone doesn't exist on prod.");
  });

  it("explains a permission error", () => {
    expect(describeRemoteLsError("permission-denied", "prod", "/root")).toBe(
      "Permission denied — you can't list this folder as this user.",
    );
  });

  it("names the unreachable host", () => {
    expect(describeRemoteLsError("unreachable", "prod", "~")).toBe("Can't reach prod.");
  });
});
