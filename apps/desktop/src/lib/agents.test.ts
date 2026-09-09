import { describe, it, expect } from "vitest";
import { AGENTS, agentBinaryName, buildChatCommand, buildCommand, buildSshWrapArgs, buildTerminalCommand, remoteBashScript, remoteEnvExports, remotePathArg, resolveLaunchOptions, PWSH_OSC_PROLOGUE, REMOTE_CLEAR_SCREEN } from "./agents";
import { decodeRemoteScript } from "@/test/decodeRemoteScript";

// Every local -Command string is prefixed with the OSC marker prologue (see
// agents.ts) — tests assert on the agent line itself via this wrapper rather
// than duplicating the prologue's exact text.
function wrapLocal(line: string): string {
  return `${PWSH_OSC_PROLOGUE}; ${line}`;
}

describe("agent capabilities", () => {
  it("claude's TUI supports the classifyScreen fallback", () => {
    expect(AGENTS.claude.capabilities.supportsScreenClassifyFallback).toBe(true);
  });

  it("opencode's TUI does not support the classifyScreen fallback", () => {
    expect(AGENTS.opencode.capabilities.supportsScreenClassifyFallback).toBe(false);
  });

  it("claude supports session resume", () => {
    expect(AGENTS.claude.capabilities.supportsSessionResume).toBe(true);
  });

  it("opencode does not support session resume", () => {
    expect(AGENTS.opencode.capabilities.supportsSessionResume).toBe(false);
  });

  it("codex's TUI does not support the classifyScreen fallback", () => {
    expect(AGENTS.codex.capabilities.supportsScreenClassifyFallback).toBe(false);
  });

  it("codex does not support session resume", () => {
    expect(AGENTS.codex.capabilities.supportsSessionResume).toBe(false);
  });

  it("codex does not support model or plan-mode flags", () => {
    expect(AGENTS.codex.capabilities.supportsModel).toBe(false);
    expect(AGENTS.codex.capabilities.supportsPlanMode).toBe(false);
  });

  it("only claude supports chat mode", () => {
    expect(AGENTS.claude.capabilities.supportsChatMode).toBe(true);
    expect(AGENTS.opencode.capabilities.supportsChatMode).toBe(false);
    expect(AGENTS.codex.capabilities.supportsChatMode).toBe(false);
    expect(AGENTS.pi.capabilities.supportsChatMode).toBe(false);
  });
});

describe("buildChatCommand", () => {
  it("wraps claude -p stream-json (with --verbose, required for non-interactive stream-json output) the same way buildCommand wraps the interactive TUI, with the turn's message as a positional prompt", () => {
    const result = buildChatCommand("claude", "/home/user/project", "what's broken?");
    expect(result.command).toBe("pwsh.exe");
    expect(result.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode plan "what\'s broken?"',
    );
    expect(result.cwd).toBe("/home/user/project");
  });

  it("does not include the OSC marker prologue (no screen for a piped subprocess)", () => {
    const result = buildChatCommand("claude", "/p", "hi");
    expect(result.args[3]).not.toContain(PWSH_OSC_PROLOGUE);
    expect(result.args[3]).not.toContain("777;ready");
  });

  it("passes --session-id on first launch, --resume on a subsequent one — one invocation per turn, same session-id across both", () => {
    const first = buildChatCommand("claude", "/p", "hi", { id: "abc-123", resume: false });
    expect(first.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode plan --session-id abc-123 "hi"',
    );
    const resumed = buildChatCommand("claude", "/p", "again", { id: "abc-123", resume: true });
    expect(resumed.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode plan --resume abc-123 "again"',
    );
  });

  it("omits session args when none are given", () => {
    const result = buildChatCommand("claude", "/p", "hi");
    expect(result.args[3]).toBe('claude -p --output-format stream-json --verbose --permission-mode plan "hi"');
  });

  it("throws for an agent that doesn't support chat mode, rather than silently building a bad command", () => {
    expect(() => buildChatCommand("opencode", "/p", "hi")).toThrow(/does not support chat mode/);
  });

  it("always defaults to --permission-mode plan for safety, independent of the terminal tab's own plan-mode toggle — headless -p has no TTY to prompt for permission against, so an ungated tool call just executes silently otherwise (verified live 2026-09-08: an unconfirmed Bash call actually ran)", () => {
    const result = buildChatCommand("claude", "/p", "hi", undefined, { planMode: false, model: "opus" });
    expect(result.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode plan --model opus "hi"',
    );
  });

  it("omits launch flags when none are given, but still defaults to plan mode", () => {
    const result = buildChatCommand("claude", "/p", "hi", undefined, undefined);
    expect(result.args[3]).toBe('claude -p --output-format stream-json --verbose --permission-mode plan "hi"');
  });

  it("tolerates the terminal tab's own plan-mode toggle also being on (redundant duplicate flag, harmless — CLI parsers take the last occurrence)", () => {
    const result = buildChatCommand("claude", "/p", "hi", undefined, { planMode: true });
    expect(result.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode plan --permission-mode plan "hi"',
    );
  });

  it("escalates to --permission-mode acceptEdits (a real mode, not the undocumented no-flag behavior) for an explicitly approved turn", () => {
    const result = buildChatCommand("claude", "/p", "go ahead", { id: "abc-123", resume: true }, undefined, true);
    expect(result.args[3]).toBe(
      'claude -p --output-format stream-json --verbose --permission-mode acceptEdits --resume abc-123 "go ahead"',
    );
  });

  it("never escalates all the way to bypassPermissions — the approved turn is an unconstrained fresh invocation, so non-edit tools stay gated", () => {
    const result = buildChatCommand("claude", "/p", "go ahead", undefined, undefined, true);
    expect(result.args[3]).not.toContain("bypassPermissions");
  });

  it("is not sticky — escalate defaults to false/plan mode when omitted", () => {
    const result = buildChatCommand("claude", "/p", "hi");
    expect(result.args[3]).toContain("--permission-mode plan");
    expect(result.args[3]).not.toContain("acceptEdits");
  });

  it("wraps the line as the agent's final pwsh arg, keeping the leading -NoLogo/-NoProfile/-Command flags", () => {
    const result = buildChatCommand("claude", "/p", "hi");
    expect(result.args.slice(0, 3)).toEqual(["-NoLogo", "-NoProfile", "-Command"]);
  });

  it("escapes the prompt for pwsh double-quoting, the same way buildCommand's local branch does", () => {
    const chat = buildChatCommand("claude", "/p", 'say "$x" `now`\nplease');
    expect(chat.args[3]).toContain('"say `"`$x`" ``now`` please"');
    const local = buildCommand("claude", "/p", undefined, undefined, undefined, 'say "$x" `now`\nplease');
    expect(local.args[3]).toContain('"say `"`$x`" ``now`` please"');
  });
});

describe("agentBinaryName", () => {
  it("returns the whole invocation when it's a single token", () => {
    expect(agentBinaryName("claude")).toBe("claude");
  });

  it("returns only the first token when the invocation has arguments", () => {
    expect(agentBinaryName("opencode")).toBe("opencode");
  });

  it("covers every AgentId, including agents added after this helper (e.g. codex)", () => {
    expect(agentBinaryName("codex")).toBe("codex");
  });

  it("resolves pi's binary name", () => {
    expect(agentBinaryName("pi")).toBe("pi");
  });
});

describe("buildCommand", () => {
  describe("local workspace", () => {
    it("returns native command with cwd set to folder", () => {
      const result = buildCommand("claude", "/home/user/project");
      expect(result.command).toBe("pwsh.exe");
      expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("claude")]);
      expect(result.cwd).toBe("/home/user/project");
    });

    it("prefixes the -Command string with the OSC marker prologue", () => {
      const result = buildCommand("claude", "/p");
      expect(result.args[3].startsWith(PWSH_OSC_PROLOGUE)).toBe(true);
      expect(PWSH_OSC_PROLOGUE).toContain("777;ready");
      expect(PWSH_OSC_PROLOGUE).toContain("]7;file://");
    });
  });

  describe("remote workspace", () => {
    it("runs a fixed, secret-free ssh remote command and delivers the script via stdin", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      expect(result.command).toBe("ssh");
      expect(result.args[0]).toBe("-t");
      expect(result.args[5]).toBe("--");
      expect(result.args[6]).toBe("myserver");
      // The remote command is a fixed, secret-free string — the script (env
      // exports, cd, launch line) never touches argv/ps.
      expect(result.args[7]).toBe("bash -s");
      // -l -i so an rc file like ~/.zshrc — where ssh-agent is registered — is
      // sourced, unlike a plain `bash -s` which never reads it.
      expect(decodeRemoteScript(result)).toContain('exec "$SHELL" -l -i');
      expect(decodeRemoteScript(result)).toContain("claude");
      expect(result.cwd).toBeUndefined();
    });

    it("includes the OSC marker prologue before the agent line", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      const decoded = decodeRemoteScript(result);
      expect(decoded).toContain("777;ready");
      expect(decoded).toContain("PROMPT_COMMAND");
      expect(decoded.indexOf("777;ready")).toBeLessThan(decoded.indexOf("claude"));
    });

    it("clears the screen (not scrollback) after cd and before the ready marker, so the echoed preamble doesn't linger (#458)", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      const decoded = decodeRemoteScript(result);
      expect(decoded).toContain(REMOTE_CLEAR_SCREEN);
      expect(REMOTE_CLEAR_SCREEN).not.toContain("\\033[3J"); // scrollback preserved
      expect(decoded.indexOf(REMOTE_CLEAR_SCREEN)).toBeLessThan(decoded.indexOf("777;ready"));
      expect(decoded).toContain(`&& ${REMOTE_CLEAR_SCREEN} &&`); // gated on cd succeeding, not unconditional
    });

    it("includes a 30-second connection timeout so failures are visible quickly", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      expect(result.args).toContain("-o");
      expect(result.args).toContain("ConnectTimeout=30");
    });

    it("auto-accepts a new host key so the pane never blocks on a host-key prompt", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      expect(result.args).toContain("StrictHostKeyChecking=accept-new");
    });

    it("terminates ssh options with -- so a hostile host is not parsed as an option", () => {
      const result = buildCommand("claude", "/home/user/project", "-oProxyCommand=evil");
      expect(result.args[5]).toBe("--");
      expect(result.args[6]).toBe("-oProxyCommand=evil");
    });

    it("wraps folder in single quotes", () => {
      const result = buildCommand("claude", "/home/user/my project", "myserver");
      expect(decodeRemoteScript(result)).toContain("cd '/home/user/my project'");
    });

    it("escapes single quotes in folder path", () => {
      const result = buildCommand("claude", "/home/user/it's here", "myserver");
      expect(decodeRemoteScript(result)).toContain("cd '/home/user/it'\\''s here'");
    });

    it("neutralizes outer-quote-breaking metacharacters in folder via single-quoting", () => {
      const result = buildCommand("claude", '/home/user/$(touch pwned)"`', "myserver");
      expect(decodeRemoteScript(result)).toContain('cd \'/home/user/$(touch pwned)"`\'');
    });

    it("round-trips a non-ASCII folder path through stdin", () => {
      const result = buildCommand("claude", "/home/プロジェクト/café", "myserver");
      expect(() => decodeRemoteScript(result)).not.toThrow();
      expect(decodeRemoteScript(result)).toContain("cd '/home/プロジェクト/café'");
    });

    it("expands a tilde-relative folder via $HOME instead of quoting it literally", () => {
      const result = buildCommand("claude", "~/projects/api", "myserver");
      expect(decodeRemoteScript(result)).toContain("cd \"$HOME\"/'projects/api'");
    });

    it("injects ATELIER_STATUS_FILE export into the remote script when statusPath given", () => {
      const result = buildCommand("claude", "/srv/app", "myhost", "$HOME/.atelier/status/s1_0.jsonl");
      const decoded = decodeRemoteScript(result);
      expect(decoded).toContain("export ATELIER_STATUS_FILE=$HOME/.atelier/status/s1_0.jsonl");
      expect(decoded).toContain("$HOME"); // not single-quoted
    });

    it("omits the export when no statusPath", () => {
      const decoded = decodeRemoteScript(buildCommand("claude", "/srv/app", "myhost"));
      expect(decoded).not.toContain("ATELIER_STATUS_FILE");
    });

    it("writes the shell's own pid to rootPidPath when given (#447)", () => {
      const result = buildCommand(
        "claude",
        "/srv/app",
        "myhost",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "$HOME/.atelier/pid/s1_0.pid",
      );
      const decoded = decodeRemoteScript(result);
      expect(decoded).toContain('mkdir -p "$(dirname "$HOME/.atelier/pid/s1_0.pid")"');
      expect(decoded).toContain('echo $$ > "$HOME/.atelier/pid/s1_0.pid"');
      expect(decoded).not.toContain("'$HOME"); // not single-quoted — $HOME must expand
    });

    it("omits the pid marker write when no rootPidPath", () => {
      const decoded = decodeRemoteScript(buildCommand("claude", "/srv/app", "myhost"));
      expect(decoded).not.toContain("echo $$");
    });

    it("injects workspace/project env vars as export statements ahead of the cd (#416)", () => {
      const result = buildCommand(
        "claude",
        "/srv/app",
        "myhost",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { FOO: "bar", API_KEY: "it's a secret" },
      );
      const decoded = decodeRemoteScript(result);
      expect(decoded).toContain("export FOO='bar'; ");
      expect(decoded).toContain("export API_KEY='it'\\''s a secret'; ");
      expect(decoded.indexOf("export FOO")).toBeLessThan(decoded.indexOf("cd "));
    });

    it("drops an env key that isn't a valid shell identifier rather than injecting it (#416)", () => {
      const result = buildCommand(
        "claude",
        "/srv/app",
        "myhost",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { "FOO; rm -rf ~": "bar", OK: "yes" },
      );
      const decoded = decodeRemoteScript(result);
      expect(decoded).not.toContain("rm -rf");
      expect(decoded).toContain("export OK='yes'; ");
    });

    it("orders env exports before the ATELIER_STATUS_FILE export", () => {
      const result = buildCommand(
        "claude",
        "/srv/app",
        "myhost",
        "$HOME/.atelier/status/s1_0.jsonl",
        undefined,
        undefined,
        undefined,
        undefined,
        { FOO: "bar" },
      );
      const decoded = decodeRemoteScript(result);
      expect(decoded.indexOf("export FOO")).toBeLessThan(decoded.indexOf("ATELIER_STATUS_FILE"));
    });

  });
});

describe("launch options", () => {
  it("local: no options leaves args byte-for-byte unchanged", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, {});
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("claude")]);
  });

  it("local: model composes a single -Command string", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "sonnet" });
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("claude --model sonnet")]);
  });

  it("local: plan mode adds --permission-mode plan", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe(wrapLocal("claude --permission-mode plan"));
  });

  it("local: extraArgs are appended raw, last, in fixed order", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, {
      model: "opus", planMode: true, extraArgs: "--append-system-prompt foo",
    });
    expect(result.args[3]).toBe(wrapLocal("claude --model opus --permission-mode plan --append-system-prompt foo"));
  });

  it("local: a custom model id passes through", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "claude-opus-4-8" });
    expect(result.args[3]).toBe(wrapLocal("claude --model claude-opus-4-8"));
  });

  it("remote: flags are appended to claude inside the decoded script", () => {
    const result = buildCommand("claude", "/srv", "host", undefined, { model: "sonnet", planMode: true });
    expect(decodeRemoteScript(result)).toContain("claude --model 'sonnet' --permission-mode plan");
  });

  it("remote: a custom model with metacharacters is single-quote-escaped", () => {
    const result = buildCommand("claude", "/srv", "host", undefined, { model: "my model; rm -rf" });
    expect(decodeRemoteScript(result)).toContain("--model 'my model; rm -rf'");
  });

  it("remote: single quotes inside a custom model are escaped", () => {
    const result = buildCommand("claude", "/srv", "host", undefined, { model: "it's" });
    expect(decodeRemoteScript(result)).toContain("--model 'it'\\''s'");
  });

  it("remote: no options leaves the tail line (after the interactive shell handoff) as bare claude", () => {
    const decoded = decodeRemoteScript(buildCommand("claude", "/srv", "host", undefined, {}));
    expect(decoded).toMatch(/exec "\$SHELL" -l -i \|\| exit \$\?\nclaude\n$/);
  });

  it("local: a whitespace-only model produces no --model flag", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "   " });
    expect(result.args[3]).toBe(wrapLocal("claude"));
  });

  it("local: whitespace-only extraArgs produce no trailing token", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { extraArgs: "\t" });
    expect(result.args[3]).toBe(wrapLocal("claude"));
  });

  it("local: an explicit empty-string model (#507 sentinel) produces no --model flag", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "" });
    expect(result.args[3]).toBe(wrapLocal("claude"));
  });
});

describe("resolveLaunchOptions", () => {
  it("returns defaults when no override", () => {
    expect(resolveLaunchOptions({ model: "opus", planMode: true }, undefined)).toEqual({
      model: "opus", planMode: true, extraArgs: undefined,
    });
  });

  it("override fields win per-field", () => {
    expect(resolveLaunchOptions({ model: "opus", extraArgs: "-a" }, { model: "sonnet" })).toEqual({
      model: "sonnet", planMode: undefined, extraArgs: "-a",
    });
  });

  it("an explicit planMode:false override beats a default of true", () => {
    expect(resolveLaunchOptions({ planMode: true }, { planMode: false }).planMode).toBe(false);
  });

  it("an explicit empty-string model override (#507 sentinel) beats a default model, unlike undefined", () => {
    expect(resolveLaunchOptions({ model: "opus" }, { model: "" }).model).toBe("");
  });

  it("handles both undefined", () => {
    expect(resolveLaunchOptions(undefined, undefined)).toEqual({
      model: undefined, planMode: undefined, extraArgs: undefined,
    });
  });
});

describe("buildTerminalCommand", () => {
  it("returns pwsh for local workspace, wrapped in the OSC marker prologue via -NoExit", () => {
    const result = buildTerminalCommand("/home/user/project");
    expect(result.command).toBe("pwsh.exe");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-NoExit", "-Command", PWSH_OSC_PROLOGUE]);
    expect(result.cwd).toBe("/home/user/project");
  });

  it("uses ssh exec shell for remote workspace", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    expect(result.command).toBe("ssh");
    expect(result.args[0]).toBe("-t");
    expect(result.args[5]).toBe("--");
    expect(result.args[6]).toBe("myserver");
    expect(decodeRemoteScript(result)).toContain("exec");
    expect(result.cwd).toBeUndefined();
  });

  it("includes the OSC marker prologue before exec'ing the remote shell", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    const decoded = decodeRemoteScript(result);
    expect(decoded).toContain("777;ready");
    expect(decoded.indexOf("777;ready")).toBeLessThan(decoded.indexOf("exec"));
  });

  it("clears the screen (not scrollback) after cd and before the ready marker, so the echoed preamble doesn't linger (#458)", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    const decoded = decodeRemoteScript(result);
    expect(decoded).toContain(REMOTE_CLEAR_SCREEN);
    expect(decoded.indexOf(REMOTE_CLEAR_SCREEN)).toBeLessThan(decoded.indexOf("777;ready"));
    expect(decoded).toContain(`&& ${REMOTE_CLEAR_SCREEN} &&`); // gated on cd succeeding, not unconditional
  });

  it("includes a 30-second connection timeout so failures are visible quickly", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    expect(result.args).toContain("-o");
    expect(result.args).toContain("ConnectTimeout=30");
  });

  it("auto-accepts a new host key so the pane never blocks on a host-key prompt", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    expect(result.args).toContain("StrictHostKeyChecking=accept-new");
  });

  it("terminates ssh options with -- so a hostile host is not parsed as an option", () => {
    const result = buildTerminalCommand("/home/user/project", "-oProxyCommand=evil");
    expect(result.args[5]).toBe("--");
    expect(result.args[6]).toBe("-oProxyCommand=evil");
  });

  it("escapes single quotes in remote folder path", () => {
    const result = buildTerminalCommand("/home/user/it's here", "myserver");
    expect(decodeRemoteScript(result)).toContain("cd '/home/user/it'\\''s here'");
  });

  it("neutralizes outer-quote-breaking metacharacters in folder via single-quoting", () => {
    const result = buildTerminalCommand('/home/user/$(touch pwned)"`', "myserver");
    expect(decodeRemoteScript(result)).toContain('cd \'/home/user/$(touch pwned)"`\'');
  });

  it("expands a bare tilde folder via $HOME instead of quoting it literally", () => {
    const result = buildTerminalCommand("~", "myserver");
    expect(decodeRemoteScript(result)).toContain('cd "$HOME"');
  });

  it("expands a tilde-relative folder via $HOME instead of quoting it literally", () => {
    const result = buildTerminalCommand("~/projects", "myserver");
    expect(decodeRemoteScript(result)).toContain("cd \"$HOME\"/'projects'");
  });

  it("injects env vars as export statements ahead of the cd (#416)", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver", { FOO: "bar" });
    const decoded = decodeRemoteScript(result);
    expect(decoded).toContain("export FOO='bar'; ");
    expect(decoded.indexOf("export FOO")).toBeLessThan(decoded.indexOf("cd "));
  });

  it("writes the shell's own pid to rootPidPath when given (#447)", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver", undefined, "$HOME/.atelier/pid/s1_0.pid");
    const decoded = decodeRemoteScript(result);
    expect(decoded).toContain('mkdir -p "$(dirname "$HOME/.atelier/pid/s1_0.pid")"');
    expect(decoded).toContain('echo $$ > "$HOME/.atelier/pid/s1_0.pid"');
  });

  it("omits the pid marker write when no rootPidPath", () => {
    const decoded = decodeRemoteScript(buildTerminalCommand("/home/user/project", "myserver"));
    expect(decoded).not.toContain("echo $$");
  });
});

describe("remotePathArg", () => {
  it("expands a bare tilde via $HOME", () => {
    expect(remotePathArg("~")).toBe('"$HOME"');
  });

  it("expands a tilde-relative path via $HOME plus the escaped remainder", () => {
    expect(remotePathArg("~/projects/api")).toBe("\"$HOME\"/'projects/api'");
  });

  it("escapes a single quote in the remainder after a tilde", () => {
    expect(remotePathArg("~/it's")).toBe("\"$HOME\"/'it'\\''s'");
  });

  it("quotes an absolute path unchanged, without expanding it", () => {
    expect(remotePathArg("/srv/app")).toBe("'/srv/app'");
  });

  it("does not treat a mid-string or ~user tilde as home-relative", () => {
    expect(remotePathArg("/srv/~backup")).toBe("'/srv/~backup'");
    expect(remotePathArg("~user/foo")).toBe("'~user/foo'");
  });
});

describe("remoteEnvExports", () => {
  it("returns an empty string for undefined or empty env", () => {
    expect(remoteEnvExports(undefined)).toBe("");
    expect(remoteEnvExports({})).toBe("");
  });

  it("builds one export statement per var, single-quoted", () => {
    expect(remoteEnvExports({ FOO: "bar" })).toBe("export FOO='bar'; ");
  });

  it("escapes single quotes in the value", () => {
    expect(remoteEnvExports({ FOO: "it's" })).toBe("export FOO='it'\\''s'; ");
  });

  it("preserves insertion order across multiple vars", () => {
    expect(remoteEnvExports({ A: "1", B: "2" })).toBe("export A='1'; export B='2'; ");
  });

  it("drops a key that isn't a valid shell identifier", () => {
    expect(remoteEnvExports({ "FOO BAR": "x", "1FOO": "x", "FOO;rm": "x" })).toBe("");
  });

  it("allows underscores and leading underscore in keys", () => {
    expect(remoteEnvExports({ _FOO_BAR: "x" })).toBe("export _FOO_BAR='x'; ");
  });
});

describe("buildSshWrapArgs", () => {
  it("forces a TTY with -t for interactive sessions", () => {
    expect(buildSshWrapArgs("myhost", "claude", { interactive: true })).toEqual([
      "-t",
      "-o",
      "ConnectTimeout=30",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "--",
      "myhost",
      "claude",
    ]);
  });

  it("omits -t for a non-interactive session", () => {
    expect(buildSshWrapArgs("myhost", "tail -f build.log", { interactive: false })).toEqual([
      "-o",
      "ConnectTimeout=30",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "--",
      "myhost",
      "tail -f build.log",
    ]);
  });

  it("defaults to non-interactive (no -t) when opts are omitted", () => {
    expect(buildSshWrapArgs("myhost", "tail -f build.log")).toEqual([
      "-o",
      "ConnectTimeout=30",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "--",
      "myhost",
      "tail -f build.log",
    ]);
  });

  it("keeps -- immediately before the untrusted host so a flag-like host is never parsed as an option", () => {
    const args = buildSshWrapArgs("-oProxyCommand=evil", "claude");
    expect(args[args.length - 2]).toBe("-oProxyCommand=evil");
    expect(args[args.length - 3]).toBe("--");
  });
});

describe("remoteBashScript", () => {
  it("always returns a fixed, secret-free remote command", () => {
    expect(remoteBashScript("export SECRET='x'").remoteCommand).toBe("bash -s");
    expect(remoteBashScript("export SECRET='x'", true, "claude --model x").remoteCommand).toBe("bash -s");
  });

  it("returns the script unchanged (plus trailing newline) when non-interactive with no tail", () => {
    expect(remoteBashScript("cd /srv && echo hi").stdin).toBe("cd /srv && echo hi\n");
  });

  it("hands off to the user's interactive login shell when interactive", () => {
    expect(remoteBashScript("cd /srv", true).stdin).toBe('cd /srv && exec "$SHELL" -l -i || exit $?\n');
  });

  it("appends a tail line for the interactive shell to read after the handoff", () => {
    expect(remoteBashScript("cd /srv", true, "claude --model x").stdin).toBe(
      'cd /srv && exec "$SHELL" -l -i || exit $?\nclaude --model x\n',
    );
  });

  it("appends a tail line even when not interactive", () => {
    expect(remoteBashScript("cd /srv", false, "tail -f build.log").stdin).toBe("cd /srv\ntail -f build.log\n");
  });

  it("makes a failed cd exit bash -s instead of falling through to the tail line (#460)", () => {
    // `|| exit $?` sits between the handoff and the tail line: if `cd` (and
    // so the whole `&&` chain) fails, bash exits before ever reading `tail`
    // — the agent line no longer launches in the wrong directory on a
    // failed cd.
    expect(remoteBashScript("cd /nonexistent", true, "claude --resume abc").stdin).toBe(
      'cd /nonexistent && exec "$SHELL" -l -i || exit $?\nclaude --resume abc\n',
    );
  });

  it("does not add the fail-safe when not interactive, matching the unguarded handoff-free path", () => {
    expect(remoteBashScript("cd /srv", false).stdin).toBe("cd /srv\n");
  });
});

describe("buildCommand initial prompt", () => {
  it("appends a pwsh-double-quoted positional prompt to the local command", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, "do the thing");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal('claude "do the thing"')]);
  });

  it("appends the prompt after launch flags locally", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "sonnet" }, "do it");
    expect(result.args[3]).toBe(wrapLocal('claude --model sonnet "do it"'));
  });

  it("escapes pwsh metacharacters (\" ` $) in the local prompt", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, 'a "b" `c $d');
    expect(result.args[3]).toBe(wrapLocal('claude "a `"b`" ``c `$d"'));
  });

  it("flattens newlines in the local prompt to keep it one shell token", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, "line1\nline2");
    expect(result.args[3]).toBe(wrapLocal('claude "line1 line2"'));
  });

  it("appends a bash-single-quoted positional prompt to the remote command", () => {
    const result = buildCommand("claude", "/p", "host", undefined, undefined, "do it");
    expect(decodeRemoteScript(result)).toContain("claude 'do it'");
  });

  it("escapes single quotes in the remote prompt", () => {
    const result = buildCommand("claude", "/p", "host", undefined, undefined, "it's done");
    expect(decodeRemoteScript(result)).toContain("claude 'it'\\''s done'");
  });

  it("leaves the command unchanged when no prompt is given", () => {
    expect(buildCommand("claude", "/p").args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("claude")]);
    expect(decodeRemoteScript(buildCommand("claude", "/p", "host"))).not.toContain("claude ''");
  });

  it("treats a whitespace-only prompt as no prompt", () => {
    expect(buildCommand("claude", "/p", undefined, undefined, undefined, "   ").args).toEqual([
      "-NoLogo",
      "-NoProfile",
      "-Command",
      wrapLocal("claude"),
    ]);
  });

  it("flattens CRLF newlines in the local prompt", () => {
    expect(buildCommand("claude", "/p", undefined, undefined, undefined, "a\r\nb").args[3]).toBe(wrapLocal('claude "a b"'));
  });

  it("flattens newlines in the remote prompt", () => {
    const decoded = decodeRemoteScript(buildCommand("claude", "/p", "host", undefined, undefined, "a\nb"));
    expect(decoded).toContain("claude 'a b'");
  });
});

describe("buildCommand combinedContext (multi-root)", () => {
  it("prepends the combined context ahead of the initial prompt locally", () => {
    const result = buildCommand(
      "claude",
      "/p",
      undefined,
      undefined,
      undefined,
      "do the thing",
      undefined,
      "## Context from /repo/backend\n\nbackend rules",
    );
    // buildCommand flattens the composed prompt to one shell token, same as
    // it already does for a plain multi-line initialPrompt — each newline
    // (including the blank-line separator) becomes a single space.
    expect(result.args[3]).toBe(
      wrapLocal('claude "## Context from /repo/backend  backend rules  do the thing"'),
    );
  });

  it("uses the combined context alone when there is no initial prompt", () => {
    const result = buildCommand(
      "claude",
      "/p",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "## Context from /repo/backend\n\nbackend rules",
    );
    expect(result.args[3]).toBe(wrapLocal('claude "## Context from /repo/backend  backend rules"'));
  });

  it("prepends the combined context on the remote (bash) path too", () => {
    const result = buildCommand(
      "claude",
      "/p",
      "host",
      undefined,
      undefined,
      "do the thing",
      undefined,
      "ctx",
    );
    expect(decodeRemoteScript(result)).toContain("claude 'ctx  do the thing'");
  });

  it("is unchanged (no combinedContext, no behavior change) when omitted — regression check for existing single-folder workspaces", () => {
    const withoutContext = buildCommand("claude", "/p", undefined, undefined, undefined, "do the thing");
    const explicitlyUndefined = buildCommand("claude", "/p", undefined, undefined, undefined, "do the thing", undefined, undefined);
    expect(withoutContext).toEqual(explicitlyUndefined);
    expect(withoutContext.args[3]).toBe(wrapLocal('claude "do the thing"'));
  });

  it("treats a whitespace-only combinedContext as absent", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, "do the thing", undefined, "   ");
    expect(result.args[3]).toBe(wrapLocal('claude "do the thing"'));
  });
});

describe("opencode agent", () => {
  it("local: bare launch runs opencode tui", () => {
    const result = buildCommand("opencode", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("opencode tui")]);
  });

  it("local: model flag composes onto opencode tui", () => {
    const result = buildCommand("opencode", "/p", undefined, undefined, { model: "anthropic/claude-sonnet-4-20250514" });
    expect(result.args[3]).toBe(wrapLocal("opencode tui --model anthropic/claude-sonnet-4-20250514"));
  });

  it("local: plan mode is silently dropped (opencode has no equivalent)", () => {
    const result = buildCommand("opencode", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe(wrapLocal("opencode tui"));
  });

  it("remote: opencode launches through the same ssh path as claude", () => {
    const result = buildCommand("opencode", "/srv", "host", undefined, { model: "openai/gpt-5" });
    expect(result.command).toBe("ssh");
    expect(decodeRemoteScript(result)).toContain("opencode tui --model 'openai/gpt-5'");
  });
});

describe("codex agent", () => {
  it("local: bare launch runs codex", () => {
    const result = buildCommand("codex", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("codex")]);
  });

  it("local: model and plan-mode flags are both silently dropped (unsupported)", () => {
    const result = buildCommand("codex", "/p", undefined, undefined, { model: "o3", planMode: true });
    expect(result.args[3]).toBe(wrapLocal("codex"));
  });

  it("remote: codex launches through the same ssh path as claude", () => {
    const result = buildCommand("codex", "/srv", "host");
    expect(result.command).toBe("ssh");
    expect(decodeRemoteScript(result)).toContain("codex");
  });

  it("never adds --session-id/--resume for codex", () => {
    const result = buildCommand("codex", "/p", undefined, undefined, undefined, undefined, {
      id: "66666666-6666-6666-6666-666666666666",
      resume: false,
    });
    expect(result.args[3]).toBe(wrapLocal("codex"));
  });
});

describe("pi agent", () => {
  it("local: bare launch runs pi", () => {
    const result = buildCommand("pi", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("pi")]);
  });

  it("local: model flag composes onto pi", () => {
    const result = buildCommand("pi", "/p", undefined, undefined, { model: "anthropic/claude-sonnet-4-20250514" });
    expect(result.args[3]).toBe(wrapLocal("pi --model anthropic/claude-sonnet-4-20250514"));
  });

  it("local: plan mode is silently dropped (pi has no equivalent)", () => {
    const result = buildCommand("pi", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe(wrapLocal("pi"));
  });

  it("remote: pi launches through the same ssh path as claude", () => {
    const result = buildCommand("pi", "/srv", "host", undefined, { model: "openai/gpt-5" });
    expect(result.command).toBe("ssh");
    expect(decodeRemoteScript(result)).toContain("pi --model 'openai/gpt-5'");
  });

  it("has no supportsSessionResume (Claude-only assign/resume path doesn't apply)", () => {
    expect(AGENTS.pi.capabilities.supportsSessionResume).toBe(false);
  });

  it("does not support the classifyScreen fallback (unverified TUI chrome)", () => {
    expect(AGENTS.pi.capabilities.supportsScreenClassifyFallback).toBe(false);
  });

  it("exposes --session as its discover-mode resume flag", () => {
    expect(AGENTS.pi.capabilities.discoverSessionFlag).toBe("--session");
  });
});

describe("buildCommand claudeSession", () => {
  it("adds no session flag when claudeSession is not provided", () => {
    const result = buildCommand("claude", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", wrapLocal("claude")]);
  });

  it("adds --session-id on first launch (resume: false)", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, undefined, {
      id: "11111111-1111-1111-1111-111111111111",
      resume: false,
    });
    expect(result.args[3]).toBe(wrapLocal("claude --session-id 11111111-1111-1111-1111-111111111111"));
  });

  it("adds --resume when relaunching an already-started session", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, undefined, undefined, {
      id: "11111111-1111-1111-1111-111111111111",
      resume: true,
    });
    expect(result.args[3]).toBe(wrapLocal("claude --resume 11111111-1111-1111-1111-111111111111"));
  });

  it("combines the session flag with launch options and an initial prompt", () => {
    const result = buildCommand(
      "claude", "/p", undefined, undefined, { model: "sonnet" }, "do it",
      { id: "22222222-2222-2222-2222-222222222222", resume: true },
    );
    expect(result.args[3]).toBe(wrapLocal('claude --resume 22222222-2222-2222-2222-222222222222 --model sonnet "do it"'));
  });

  it("combines the session flag with launch options but no prompt (local)", () => {
    const result = buildCommand(
      "claude", "/p", undefined, undefined, { model: "sonnet" }, undefined,
      { id: "44444444-4444-4444-4444-444444444444", resume: false },
    );
    expect(result.args[3]).toBe(wrapLocal("claude --session-id 44444444-4444-4444-4444-444444444444 --model sonnet"));
  });

  it("adds --resume on the remote (ssh) path", () => {
    const result = buildCommand("claude", "/home/user/project", "myserver", undefined, undefined, undefined, {
      id: "33333333-3333-3333-3333-333333333333",
      resume: true,
    });
    expect(decodeRemoteScript(result)).toContain(
      "claude --resume '33333333-3333-3333-3333-333333333333'",
    );
  });

  it("never adds --session-id/--resume for an agent without supportsSessionResume", () => {
    const result = buildCommand("opencode", "/p", undefined, undefined, undefined, undefined, {
      id: "55555555-5555-5555-5555-555555555555",
      resume: false,
    });
    expect(result.args[3]).toBe(wrapLocal("opencode tui"));
  });
});
