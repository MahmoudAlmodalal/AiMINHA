import { createHmac } from "node:crypto";
import { BlockList, isIP } from "node:net";

function address(value) {
  if (typeof value !== "string") throw new Error("Invalid client address");
  const normalized = value.startsWith("::ffff:") && isIP(value.slice(7)) === 4 ? value.slice(7) : value;
  if (!isIP(normalized)) throw new Error("Invalid client address");
  return normalized;
}

export function trustedNetworks(value = "") {
  const networks = new BlockList();
  for (const entry of value.split(",").filter(part => part.trim())) {
    const [raw, prefix, extra] = entry.trim().split("/");
    const ip = address(raw);
    const type = isIP(ip) === 4 ? "ipv4" : "ipv6";
    if (extra !== undefined || (prefix !== undefined && (!/^[0-9]+$/.test(prefix) || Number(prefix) === 0))) {
      throw new Error("Configure explicit trusted upstream CIDRs");
    }
    if (prefix === undefined) networks.addAddress(ip, type);
    else networks.addSubnet(ip, Number(prefix), type);
  }
  return networks;
}

export function resolveClientAddress(peer, forwarded, trusted) {
  let current = address(peer);
  const isTrusted = value => trusted.check(value, isIP(value) === 4 ? "ipv4" : "ipv6");
  if (!isTrusted(current) || forwarded === undefined) return current;
  if (typeof forwarded !== "string" || forwarded.length > 2048) throw new Error("Invalid forwarding chain");
  const chain = forwarded.split(",");
  if (chain.length > 16) throw new Error("Invalid forwarding chain");
  for (const hop of chain.reverse()) {
    if (!isTrusted(current)) break;
    current = address(hop.trim());
  }
  return current;
}

export function stampIngress(request, secret, trusted, now = Date.now()) {
  const ip = resolveClientAddress(request.socket.remoteAddress, request.headers["x-forwarded-for"], trusted);
  const stamp = String(Math.floor(now / 1000));
  request.headers["x-minhaai-client-ip"] = ip;
  request.headers["x-minhaai-ingress-ts"] = stamp;
  request.headers["x-minhaai-ingress-proof"] = createHmac("sha256", secret).update(`${stamp}:${ip}`).digest("hex");
  request.headers["x-forwarded-for"] = ip;
  delete request.headers.forwarded;
  delete request.headers["x-real-ip"];
}
