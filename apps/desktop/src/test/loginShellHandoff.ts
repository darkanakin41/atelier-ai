// The exact text `lib/agents.ts` composes to hand a remote session over to the
// user's real interactive login shell. Asserted verbatim by the launch tests
// rather than imported from the module under test, so a change to the handoff
// stays a deliberate change here too.
//
// The login shell is read from the password database instead of `$SHELL`
// because `bash -s` fed from a PTY is interactive and sources ~/.bashrc, where
// some distros (Fedora/RHEL's /etc/bashrc) rewrite SHELL=/bin/bash — the
// handoff then exec'd bash instead of the user's zsh, so the zsh rc that
// exports keyring-backed secrets ran in no remote pane. The `$SHELL` and
// `/bin/sh` fallbacks cover a host without getent (macOS) or with an unset
// SHELL, where a bare `exec -l` would be a silent no-op.
export const LOGIN_SHELL_HANDOFF =
  '{ __atelier_shell=$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f7); exec "${__atelier_shell:-${SHELL:-/bin/sh}}" -l -i || exit $?; }';
