import type { IWindowsPty } from "@xterm/xterm";

type UserAgentData = {
  platform: string;
  getHighEntropyValues: (hints: string[]) => Promise<{ platformVersion?: string }>;
};

// xterm keeps its own reflow on only for ConPTY builds >= 21376 (whose buffer
// reflows the same way); below that it disables reflow. The webview exposes
// the marketing version, not the build: Client Hints report a platformVersion
// major >= 13 for Windows 11 (every build >= 22000) and lower for Windows 10
// (every build < 21376), so the first build of each is a faithful stand-in.
const WINDOWS_11_FIRST_BUILD = 22000;
const WINDOWS_10_FIRST_BUILD = 10240;
const WINDOWS_11_PLATFORM_MAJOR = 13;

export function windowsPtyFromPlatformVersion(platformVersion: string): IWindowsPty {
  const major = Number.parseInt(platformVersion, 10);
  return {
    backend: "conpty",
    buildNumber: major >= WINDOWS_11_PLATFORM_MAJOR ? WINDOWS_11_FIRST_BUILD : WINDOWS_10_FIRST_BUILD,
  };
}

// Every Windows PTY is a ConPTY (portable-pty), and xterm must be told so:
// otherwise growing the terminal pulls scrollback rows down into the viewport
// while ConPTY treats those rows as blank and keeps repainting by absolute row,
// so the two disagree on which line is which and the history gets overwritten.
export async function detectWindowsPty(
  userAgentData = (navigator as { userAgentData?: UserAgentData }).userAgentData,
): Promise<IWindowsPty | undefined> {
  if (userAgentData?.platform !== "Windows") return undefined;
  const { platformVersion } = await userAgentData.getHighEntropyValues(["platformVersion"]);
  return windowsPtyFromPlatformVersion(platformVersion ?? "");
}
