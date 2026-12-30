import { createHmac, timingSafeEqual } from 'node:crypto';

/** Reject signatures older than this to block replayed requests. */
export const DEFAULT_TOLERANCE_SEC = 300;

export type SignatureResult =
  | { valid: true }
  | { valid: false; reason: 'missing' | 'malformed' | 'expired' | 'mismatch' };

/**
 * Header format: `t=<unix seconds>,v1=<hex hmac>`, where the HMAC-SHA256 is computed over
 * `${t}.${rawBody}` with the shared webhook secret. Signing the raw bytes (not re-serialized
 * JSON) is what makes the check reliable.
 */
export function signPayload(secret: string, rawBody: string, timestampSec: number): string {
  const digest = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

export function verifySignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec: number = DEFAULT_TOLERANCE_SEC,
): SignatureResult {
  if (!header) return { valid: false, reason: 'missing' };

  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, ...rest] = part.trim().split('=');
      return [key, rest.join('=')];
    }),
  );
  const timestamp = Number(parts.t);
  const provided = parts.v1;
  if (!Number.isInteger(timestamp) || !provided || !/^[0-9a-f]{64}$/.test(provided)) {
    return { valid: false, reason: 'malformed' };
  }
  if (Math.abs(nowSec - timestamp) > toleranceSec) return { valid: false, reason: 'expired' };

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const given = Buffer.from(provided, 'hex');
  // Constant-time comparison so attackers can't learn the signature byte by byte.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { valid: false, reason: 'mismatch' };
  }
  return { valid: true };
}
