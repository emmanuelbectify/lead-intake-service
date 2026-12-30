import { describe, expect, it } from 'vitest';
import { signPayload, verifySignature } from '../src/webhooks/signature.js';

const secret = 'test-secret-that-is-long-enough';
const body = JSON.stringify({ hello: 'world' });
const now = 1_767_000_000;

describe('verifySignature', () => {
  it('accepts a correctly signed, fresh payload', () => {
    expect(verifySignature(secret, body, signPayload(secret, body, now), now)).toEqual({ valid: true });
  });

  it('rejects a missing header', () => {
    expect(verifySignature(secret, body, undefined, now)).toEqual({ valid: false, reason: 'missing' });
  });

  it('rejects a malformed header', () => {
    expect(verifySignature(secret, body, 'garbage', now)).toEqual({ valid: false, reason: 'malformed' });
  });

  it('rejects an old signature to prevent replay attacks', () => {
    const header = signPayload(secret, body, now - 301);
    expect(verifySignature(secret, body, header, now)).toEqual({ valid: false, reason: 'expired' });
  });

  it('rejects a payload that was changed after signing', () => {
    const header = signPayload(secret, body, now);
    const tampered = JSON.stringify({ hello: 'attacker' });
    expect(verifySignature(secret, tampered, header, now)).toEqual({ valid: false, reason: 'mismatch' });
  });

  it('rejects a signature made with a different secret', () => {
    const header = signPayload('another-secret-entirely-wrong', body, now);
    expect(verifySignature(secret, body, header, now)).toEqual({ valid: false, reason: 'mismatch' });
  });
});
