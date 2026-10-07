export type SshHostFormValues = {
  alias: string;
  hostname: string;
  user: string;
  port: string;
  identityFile: string;
};

export type SshHostFormErrors = {
  alias?: string;
  hostname?: string;
  user?: string;
  port?: string;
};

// Mirrors `is_valid_ssh_hostname` / `is_valid_ssh_user` in commands/ssh.rs,
// which re-checks every value it reads from the registry.
const HOSTNAME_PATTERN = /^(?!-)[A-Za-z0-9._:-]+$/;
const USER_PATTERN = /^(?!-)[A-Za-z0-9._@-]+$/;

export function validateSshHost(
  values: SshHostFormValues,
  existingAliases: string[],
  editingAlias?: string,
): SshHostFormErrors {
  const errors: SshHostFormErrors = {};
  const alias = values.alias.trim();

  if (!alias) {
    errors.alias = "Alias is required";
  } else if (existingAliases.some((a) => a === alias && a !== editingAlias)) {
    errors.alias = "Alias is already registered";
  }

  const hostname = values.hostname.trim();
  if (!hostname) {
    errors.hostname = "Hostname is required";
  } else if (!HOSTNAME_PATTERN.test(hostname)) {
    errors.hostname = "Hostname can only contain letters, digits, '.', '-', '_' and ':'";
  }

  const user = values.user.trim();
  if (user && !USER_PATTERN.test(user)) {
    errors.user = "User can only contain letters, digits, '.', '-', '_' and '@'";
  }

  if (values.port.trim()) {
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.port = "Port must be between 1 and 65535";
    }
  }

  return errors;
}
