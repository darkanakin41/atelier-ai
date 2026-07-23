/**
 * Races `p` against a timeout. If `p` settles first, its outcome wins and the
 * timer is cleared. Otherwise the returned promise rejects after `ms` — `p`
 * is left to settle later on its own; there is no way to cancel it.
 */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([p.finally(() => clearTimeout(timer)), timeout]);
}
