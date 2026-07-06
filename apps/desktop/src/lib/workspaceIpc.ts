export function localOrRemote<T extends Record<string, unknown>>(
  remoteHost: string | undefined,
  localCmd: string,
  remoteCmd: string,
  args: T,
): readonly [string, T & { host?: string }] {
  return remoteHost
    ? ([remoteCmd, { ...args, host: remoteHost }] as const)
    : ([localCmd, args] as const);
}
