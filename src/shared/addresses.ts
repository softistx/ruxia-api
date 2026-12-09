import { BlockList, isIP } from "node:net";

// The addresses an outbound call of the server (an MCP server, a webhook) may
// not reach unless its host is allow-listed or local in development.
// Ranges no outbound call may reach: loopback,
// private, link-local, shared (Tailscale 100.64/10), documentation, multicast
// and reserved addresses.
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 96],
  ["2002::", 16],
  ["2001::", 32],
  ["64:ff9b:1::", 48],
  ["fec0::", 10],
  ["::ffff:0:0:0", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["100::", 64],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

// The IPv4 address an IPv6 one embeds (`::ffff:a.b.c.d`, `64:ff9b::a.b.c.d`),
// as dotted text, or undefined.
function embeddedV4(address: string): string | undefined {
  const text = address.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1] !== undefined) return dotted[1];
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(
    text,
  );
  if (hex?.[1] === undefined || hex[2] === undefined) return undefined;
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

// Whether an IP literal is in a range no server may use. Not an IP: false.
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  if (version === 4) return blocked.check(address, "ipv4");
  const v4 = embeddedV4(address);
  if (v4 !== undefined) return blocked.check(v4, "ipv4");
  return blocked.check(address, "ipv6");
}
