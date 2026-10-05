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
  port?: string;
};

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

  if (!values.hostname.trim()) {
    errors.hostname = "Hostname is required";
  }

  if (values.port.trim()) {
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.port = "Port must be between 1 and 65535";
    }
  }

  return errors;
}
