// Guard against server-side request forgery: connector base URLs are client-controlled and
// used for server-side fetches, so an attacker could point them at internal-network targets
// (169.254.169.254, 127.0.0.1, ...) and exfiltrate the fetched bodies.
//
// Default behaviour: the guard is ON. It blocks IP-literal loopback/private/link-local targets
// and `localhost`, but allows plain private-DNS hostnames (e.g. gitlab.local.darkanakin41.com)
// so on-prem instances keep working. Set SSRF_ALLOW_PRIVATE=true to bypass the guard entirely
// for local development that points connectors at 127.0.0.1 / localhost.

const LOOPBACK_HOSTNAMES = new Set(["localhost", "ip6-localhost", "ip6-loopback"]);

function isPrivateV4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  return false;
}

function isPrivateV6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "");
  if (h === "::1" || h === "::") return true; // loopback / unspecified
  if (h.startsWith("fe80")) return true; // link-local
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique-local
  if (h.startsWith("::ffff:")) return true; // IPv4-mapped — blocked wholesale to avoid dotted/hex parsing
  return false;
}

export function assertSafeUrl(rawUrl: string): void {
  if (process.env.SSRF_ALLOW_PRIVATE === "true") return;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Connector URL is not a valid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Connector URL scheme not allowed: ${url.protocol}`);
  }

  const host = url.hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(host) || isPrivateV4(host) || isPrivateV6(host)) {
    throw new Error("Connector URL targets a private, loopback or link-local address");
  }
}

// assertSafeUrl only guards the initial URL. Following redirects would let a controlled public
// host 302 to an internal target (169.254.169.254, 127.0.0.1, ...), so we disable redirect
// following: GitLab/Jira APIs don't redirect in normal operation, so a 3xx is treated as an error.
export async function safeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  assertSafeUrl(url);
  const res = await fetch(url, { ...init, redirect: "manual" });
  // Depending on the fetch implementation, a manual-mode redirect surfaces either as the raw
  // 3xx response or as an opaque-redirect filtered response (type "opaqueredirect", status 0).
  const isRedirect =
    res.type === "opaqueredirect" || res.status === 0 || (res.status >= 300 && res.status < 400);
  if (isRedirect) {
    throw new Error("Connector URL responded with a redirect; redirects are not followed");
  }
  return res;
}
