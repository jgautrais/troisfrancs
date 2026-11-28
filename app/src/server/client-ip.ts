import { BlockList, isIP } from "node:net";

/** Loopback and the Docker range: the reverse proxy sits next to the app. Other private ranges (VPN clients) are not trusted. */
export const DEFAULT_TRUSTED_PROXIES = ["127.0.0.0/8", "172.16.0.0/12", "::1"];

const strip = (ip: string) => ip.trim().replace(/^::ffff:/i, "");

export function parseTrustedProxies(value: string | undefined): string[] {
  if (value === undefined) return DEFAULT_TRUSTED_PROXIES;
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

function buildList(entries: string[]) {
  const list = new BlockList();
  for (const entry of entries) {
    const [addr, prefix] = entry.split("/");
    const family = isIP(addr) === 6 ? "ipv6" : "ipv4";
    if (!isIP(addr)) throw new Error(`Invalid trusted proxy: ${entry}`);
    if (prefix === undefined) list.addAddress(addr, family);
    else list.addSubnet(addr, Number(prefix), family);
  }
  return list;
}

/**
 * Returns a function giving the real client IP: the connection's own address, unless it belongs to a
 * trusted proxy, in which case `X-Forwarded-For` is read from the right, skipping trusted hops.
 * The header is ignored for any other peer, so a client cannot spoof it.
 */
export function createClientIpResolver(trustedProxies: string[]) {
  const list = buildList(trustedProxies);
  const trusted = (ip: string) => {
    const family = isIP(ip);
    return family !== 0 && list.check(ip, family === 6 ? "ipv6" : "ipv4");
  };
  return (peer: string | undefined, forwardedFor: string | null): string | undefined => {
    if (!peer) return undefined;
    const peerIp = strip(peer);
    if (!trusted(peerIp) || !forwardedFor) return peerIp;
    const hops = forwardedFor.split(",").map(strip).filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!isIP(hops[i])) return peerIp;
      if (!trusted(hops[i])) return hops[i];
    }
    return peerIp;
  };
}
