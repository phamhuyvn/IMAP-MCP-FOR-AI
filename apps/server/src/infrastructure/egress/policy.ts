import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppError } from '../../shared/errors';
import { isBlockedAddress, normalizeHost } from './address';

export interface DialTarget {
  /** The verified IP address the socket must connect to. */
  address: string;
  /** TLS SNI and certificate name; false for IP literals. */
  servername: string | false;
  port: number;
}

export interface NetworkRules {
  resolve(host: string): Promise<string[]>;
  isBlocked(address: string): boolean;
}

/** The only rules production ever uses. Tests inject their own to reach a local fixture. */
export const publicNetworkRules: NetworkRules = {
  resolve: async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address),
  isBlocked: isBlockedAddress,
};

export interface AllowList {
  hosts(): string[];
  ports(): number[];
}

export class EgressPolicy {
  constructor(
    private readonly allow: AllowList,
    private readonly rules: NetworkRules = publicNetworkRules,
    private readonly resolveTimeoutMs = 5000,
  ) {}

  /** Call before every dial: resolves once, validates every answer and pins one address. */
  async resolve(host: string, port: number): Promise<DialTarget> {
    const name = normalizeHost(host);
    if (!this.allow.ports().includes(port)) throw new AppError('HOST_BLOCKED', 'Port is not allowed');
    if (!this.allow.hosts().includes(name)) {
      throw new AppError('HOST_BLOCKED', 'Host is not on the allow list. Ask an administrator to add it');
    }
    const literal = isIP(name) !== 0;
    const addresses = literal ? [name] : await this.lookup(name);
    if (addresses.length === 0 || addresses.some((address) => this.rules.isBlocked(address))) {
      throw new AppError('HOST_BLOCKED', 'Host resolves to a network address that is not allowed');
    }
    return { address: addresses[0]!, servername: literal ? false : name, port };
  }

  private async lookup(name: string): Promise<string[]> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('dns timeout')), this.resolveTimeoutMs);
    });
    try {
      return await Promise.race([this.rules.resolve(name), timeout]);
    } catch {
      throw new AppError('PROVIDER_UNAVAILABLE', 'Host name could not be resolved');
    } finally {
      clearTimeout(timer);
    }
  }
}
