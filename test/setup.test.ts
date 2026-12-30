import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureEnvFile } from '../scripts/setup.js';

describe('ensureEnvFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'setup-'));
    writeFileSync(join(dir, '.env.example'), 'WEBHOOK_SECRET=example\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates .env from .env.example when it is missing', () => {
    expect(ensureEnvFile(dir)).toBe('created');
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('WEBHOOK_SECRET=example\n');
  });

  it('never overwrites an existing .env', () => {
    writeFileSync(join(dir, '.env'), 'WEBHOOK_SECRET=mine\n');
    expect(ensureEnvFile(dir)).toBe('kept');
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('WEBHOOK_SECRET=mine\n');
  });
});
