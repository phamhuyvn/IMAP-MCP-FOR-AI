import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import ipaddr from 'ipaddr.js';
import { AppError } from '../../shared/errors';

// Publicly routable addresses that still lead to cloud control planes.
const EXTRA_BLOCKED = new Set(['168.63.129.16']);

/** True unless the address is globally routable unicast. Anything unparseable is blocked. */
export function isBlockedAddress(address: string): boolean {
  if (address.includes('%') || !isIP(address)) return true;
  const parsed = ipaddr.parse(address);
  if (parsed.range() !== 'unicast') return true;
  if (parsed.kind() === 'ipv4') return EXTRA_BLOCKED.has(parsed.toString());
  return !parsed.match(ipaddr.parseCIDR('2000::/3'));
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Canonical hostname or IP literal. Rejects URLs, userinfo, zone ids and numeric IP tricks. */
export function normalizeHost(input: string): string {
  const blocked = () => new AppError('HOST_BLOCKED', 'Host name is not allowed');
  const value = input.trim().toLowerCase();
  if (isIP(value) && !value.includes('%')) return value;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- /\\@:#?%[\]]/.test(value)) throw blocked();
  const ascii = domainToASCII(value).replace(/\.$/, '');
  const labels = ascii.split('.');
  if (!ascii || ascii.length > 253 || labels.length < 2 || !labels.every((label) => LABEL.test(label))) throw blocked();
  // "127.1", "0x7f.0.0.1" and friends are parsed as IPv4 by resolvers.
  if (/^(\d+|0x[0-9a-f]*)$/.test(labels.at(-1)!)) throw blocked();
  return ascii;
}
