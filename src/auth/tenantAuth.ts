import { createHash, timingSafeEqual } from 'node:crypto';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/**
 * Maps API keys to tenants. Only hashes are kept in memory, and lookups compare in constant
 * time. In production keys would live hashed in the database with rotation and scopes.
 */
export class TenantAuthenticator {
  private readonly entries: Array<{ tenantId: string; keyHash: Buffer }>;

  constructor(pairs: Array<{ tenantId: string; apiKey: string }>) {
    this.entries = pairs.map(({ tenantId, apiKey }) => ({ tenantId, keyHash: sha256(apiKey) }));
  }

  /** Parses `tenantA:key1,tenantB:key2`. */
  static fromConfig(value: string): TenantAuthenticator {
    const pairs = value
      .split(',')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const [tenantId, apiKey] = pair.split(':');
        if (!tenantId || !apiKey) throw new Error(`Invalid TENANT_API_KEYS entry: "${pair}"`);
        return { tenantId, apiKey };
      });
    return new TenantAuthenticator(pairs);
  }

  /** Returns the tenant for a `Bearer <key>` header, or null. */
  authenticate(authorization: string | undefined): string | null {
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) return null;
    const provided = sha256(match[1]);
    let tenantId: string | null = null;
    for (const entry of this.entries) {
      // Check every entry so timing doesn't reveal which tenant matched.
      if (timingSafeEqual(entry.keyHash, provided)) tenantId = entry.tenantId;
    }
    return tenantId;
  }
}
