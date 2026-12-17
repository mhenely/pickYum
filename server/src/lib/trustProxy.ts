// Number of reverse proxies in front of the server, from TRUST_PROXY_HOPS.
//
// Express uses this to pick the real client address out of
// X-Forwarded-For, which req.ip, the per-IP rate limiters and the audit
// log all depend on. Too low and every visitor shares the proxy's
// address (and one rate limit); too high and a client can forge its
// address. The right value depends on the host, so it's configuration
// and defaults to trusting nothing.
export function trustProxyHops(raw = process.env.TRUST_PROXY_HOPS): number {
  const value = raw?.trim() ?? '';
  return /^\d$/.test(value) ? Number(value) : 0;
}
