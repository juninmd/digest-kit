import { lookup } from "node:dns/promises";

/**
 * `new URL()` already normalizes short-form, hex and octal IPv4 literals to a
 * dotted quad (`127.1` -> `127.0.0.1`), so only the canonical form reaches
 * here. IPv6 literals never normalize to a dotted quad, hence the separate
 * check below instead of relying on the trailing `includes(".")` gate.
 */
function toIpv4Number(hostname: string): number | null {
  const parts = hostname.split(".");
  if (parts.length !== 4) return null;
  let address = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    address = address * 256 + octet;
  }
  return address >>> 0;
}

function isBlockedIpv4(address: number): boolean {
  const a = address >>> 24;
  const b = (address >>> 16) & 0xff;
  const c = (address >>> 8) & 0xff;
  return (
    a === 0 || // 0.0.0.0/8: "this network", routes to the local host on Linux
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, incl. cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) || // IETF protocol assignments + TEST-NET-1
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking; fake-IP/transparent-proxy ranges
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2 documentation
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3 documentation
    a >= 224 // multicast, reserved, broadcast
  );
}

function ipv6Hextets(hostname: string): number[] | null {
  const raw = hostname.toLowerCase();
  if (!raw.includes(":")) return null;
  const halves = raw.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const seen = left.length + right.length;
  if (halves.length === 1 ? seen !== 8 : seen > 7) return null;
  const groups = [...left, ...Array.from({ length: 8 - seen }, () => "0"), ...right];
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    out.push(Number.parseInt(group, 16));
  }
  return out;
}

/**
 * Allowlist instead of a blocklist: only global unicast (2000::/3) is routable
 * on the public internet, so loopback, ULA, link-local and IPv4-mapped forms
 * such as `::ffff:7f00:1` are all rejected without enumerating them. Teredo
 * (2001:0::/32), 6to4 (2002::/16) and documentation (2001:db8::/32) are
 * rejected because they embed or emulate other address spaces.
 */
function isPublicIpv6(hostname: string): boolean {
  const groups = ipv6Hextets(hostname);
  if (!groups) return false;
  const first = groups[0]!;
  const second = groups[1]!;
  if ((first & 0xe000) !== 0x2000) return false;
  if (first === 0x2001 && (second === 0 || second === 0x0db8)) return false;
  if (first === 0x2002) return false;
  return true;
}

export interface SafeExternalUrlOptions {
  /** Portas explícitas permitidas. Padrão: `[443]` (porta HTTPS padrão). */
  allowedPorts?: number[];
}

/**
 * Gate for URLs that come from agent state rather than the static source list.
 * Blocks non-HTTPS and any literal address that points back at the crawler's
 * own network. It does NOT resolve DNS, so a hostname that resolves to a
 * private address (rebinding) still reaches the fetch layer; egress filtering
 * is the control for that.
 */
export function isSafeExternalUrl(
  value: string,
  options: SafeExternalUrlOptions = {},
): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    const port = url.port === "" ? 443 : Number(url.port);
    if (!(options.allowedPorts ?? [443]).includes(port)) return false;
    // A fully-qualified name keeps its trailing dot through URL parsing, and
    // `foo.internal.` resolves exactly like `foo.internal` — without stripping
    // it, every suffix check below is one character away from being bypassed.
    const hostname = url.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".home.arpa") ||
      // Kubernetes: "postgres.apps.svc" resolve pelo search domain do pod.
      hostname.endsWith(".svc") ||
      hostname.endsWith(".lan")
    ) {
      return false;
    }
    if (hostname.includes(":")) return isPublicIpv6(hostname);
    const address = toIpv4Number(hostname);
    if (address !== null) return !isBlockedIpv4(address);
    return hostname.includes(".");
  } catch {
    return false;
  }
}

type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>;

const defaultLookup: LookupFn = (hostname) => lookup(hostname, { all: true, verbatim: true });

/** An address returned by DNS, checked with the same rules as a literal in the URL. */
function isPublicAddress(address: string, family: number): boolean {
  if (family === 6) {
    const v6 = address.toLowerCase();
    // ::ffff:a.b.c.d is an IPv4 address in disguise: judge it as IPv4.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
    if (mapped?.[1]) return isPublicAddress(mapped[1], 4);
    return isPublicIpv6(v6);
  }
  const n = toIpv4Number(address);
  return n !== null && !isBlockedIpv4(n);
}

/**
 * `isSafeExternalUrl` plus DNS: every address the name resolves to must be
 * public. Catches cluster names (`litellm.litellm`, `redis.apps`) and wildcard
 * DNS such as `127.0.0.1.nip.io`, which the literal check cannot see. A name
 * that does not resolve is rejected. Rebinding between this check and the
 * fetch is still possible; egress filtering remains the control for that.
 */
export async function isSafeExternalUrlResolved(
  value: string,
  resolve: LookupFn = defaultLookup,
  options: SafeExternalUrlOptions = {},
): Promise<boolean> {
  if (!isSafeExternalUrl(value, options)) return false;
  const hostname = new URL(value).hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  // Literal addresses were already judged above.
  if (hostname.includes(":") || toIpv4Number(hostname) !== null) return true;
  try {
    const addresses = await resolve(hostname);
    return addresses.length > 0 && addresses.every((a) => isPublicAddress(a.address, a.family));
  } catch {
    return false;
  }
}
