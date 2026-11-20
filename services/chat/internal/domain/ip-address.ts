/**
 * Which network addresses the link-preview fetcher may connect to (FR-5.16, D-178).
 *
 * The fetcher runs on Lambda, outside any VPC (AGENTS rule 1), so the places an
 * attacker could point it at are: the Lambda's own link-local services (the
 * credentials endpoint at `169.254.170.2`, the runtime API on loopback), the AWS
 * metadata address, and anything private the function's network can route to.
 * Instead of listing what is forbidden and missing a range, this is an
 * **allow-list**: an address is connectable only if it is global unicast and in no
 * special-purpose block. Anything that does not parse is refused (fail closed).
 *
 * Pure: it never resolves a name and never connects. The caller resolves, asks
 * here about **every** address the name gave, and connects to the very address it
 * asked about — never to the name again — which is what makes a DNS-rebinding
 * answer harmless (`adapters/outbound/link-preview/safe-fetcher.ts`).
 */

type Octets = readonly [number, number, number, number];

/** Strict dotted-quad: four decimal parts, 0-255, no leading zeros (`010` is octal to some stacks), nothing else. */
export const parseIpv4 = (text: string): Octets | null => {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets as unknown as Octets;
};

/** Eight 16-bit groups, or null. Accepts `::` compression and a trailing dotted quad; refuses zone ids (`%`). */
export const parseIpv6 = (text: string): readonly number[] | null => {
  if (text.includes('%') || text.length === 0 || text.length > 45) return null;
  let address = text;

  // A trailing dotted quad (`::ffff:1.2.3.4`) is two groups.
  const lastColon = address.lastIndexOf(':');
  if (lastColon === -1) return null;
  const tail = address.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (v4 === null) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    address = `${address.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const groups: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
      groups.push(parseInt(group, 16));
    }
    return groups;
  };

  const head = parseGroups(halves[0] ?? '');
  if (head === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const rest = parseGroups(halves[1] ?? '');
  if (rest === null) return null;
  const missing = 8 - head.length - rest.length;
  // `::` must stand for at least one group.
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
};

const inV4 = (o: Octets, a: number, b: number, c: number, d: number, prefix: number): boolean => {
  const value = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const base = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0 === (base & mask) >>> 0;
};

/** IANA special-purpose and non-unicast IPv4 blocks. Everything else is public. */
const isPublicIpv4 = (o: Octets): boolean =>
  !(
    inV4(o, 0, 0, 0, 0, 8) || // "this network"
    inV4(o, 10, 0, 0, 0, 8) || // private
    inV4(o, 100, 64, 0, 0, 10) || // carrier-grade NAT
    inV4(o, 127, 0, 0, 0, 8) || // loopback
    inV4(o, 169, 254, 0, 0, 16) || // link-local: instance metadata, ECS/Lambda credential endpoints
    inV4(o, 172, 16, 0, 0, 12) || // private
    inV4(o, 192, 0, 0, 0, 24) || // IETF protocol assignments
    inV4(o, 192, 0, 2, 0, 24) || // documentation
    inV4(o, 192, 88, 99, 0, 24) || // 6to4 relay (deprecated)
    inV4(o, 192, 168, 0, 0, 16) || // private
    inV4(o, 198, 18, 0, 0, 15) || // benchmarking
    inV4(o, 198, 51, 100, 0, 24) || // documentation
    inV4(o, 203, 0, 113, 0, 24) || // documentation
    inV4(o, 224, 0, 0, 0, 4) || // multicast
    inV4(o, 240, 0, 0, 0, 4) // reserved, and 255.255.255.255
  );

const startsWith = (groups: readonly number[], prefix: readonly number[]): boolean =>
  prefix.every((group, index) => groups[index] === group);

const isPublicIpv6 = (g: readonly number[]): boolean => {
  const first = g[0] ?? 0;

  // IPv4 carried inside an IPv6 address is judged as the IPv4 address it carries.
  //   ::ffff:a.b.c.d  (v4-mapped)    ::a.b.c.d  (v4-compatible, deprecated)
  //   64:ff9b::a.b.c.d (NAT64, RFC 6052)
  const embedded = (hi: number, lo: number): Octets => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
  const zerosThenFive = g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff;
  if (zerosThenFive) return isPublicIpv4(embedded(g[6] ?? 0, g[7] ?? 0));
  if (g.slice(0, 6).every((group) => group === 0)) return false; // ::, ::1 and v4-compatible: never a destination
  if (startsWith(g, [0x64, 0xff9b, 0, 0, 0, 0])) return isPublicIpv4(embedded(g[6] ?? 0, g[7] ?? 0));

  // Global unicast only: 2000::/3. That alone excludes ::/8, fc00::/7 (unique local),
  // fe80::/10 (link-local), fec0::/10, ff00::/8 (multicast) and every other block.
  if ((first & 0xe000) !== 0x2000) return false;

  // ...minus the special-purpose blocks inside it.
  if (first === 0x2001 && ((g[1] ?? 0) & 0xfe00) === 0) return false; // 2001::/23: IETF assignments, Teredo (2001::/32)
  if (first === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (first === 0x2002) return false; // 6to4: carries an arbitrary IPv4
  if (first === 0x3fff && ((g[1] ?? 0) & 0xf000) === 0) return false; // documentation 3fff::/20
  return true;
};

/** True only for an address a public web server can have. Anything unparsable is false. */
export const isPublicAddress = (address: string): boolean => {
  // `[::1]` as a URL host carries brackets; an address from DNS never does.
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const v4 = parseIpv4(bare);
  if (v4 !== null) return isPublicIpv4(v4);
  const v6 = parseIpv6(bare);
  return v6 !== null && isPublicIpv6(v6);
};

/** Is `host` (as `URL.hostname` spells it) a literal address rather than a name? */
export const isIpLiteral = (host: string): boolean => {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  return parseIpv4(bare) !== null || parseIpv6(bare) !== null || bare.includes(':');
};
