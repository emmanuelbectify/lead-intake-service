import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const devScript: string = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.dev;

/** Runs the `dev` script's command once (without watch) against a probe file instead of the server. */
function runDevCommandWithProbe(cwd: string): string {
  const probe = join(cwd, 'probe.ts');
  writeFileSync(probe, 'console.log(process.env.DEV_SCRIPT_PROBE ?? "unset");');
  const command = devScript.replace(/\bwatch\s+/, '').replace('src/server.ts', JSON.stringify(probe));
  const env = { ...process.env };
  delete env.DEV_SCRIPT_PROBE;
  return execSync(command, {
    cwd,
    env: { ...env, PATH: `${join(root, 'node_modules', '.bin')}:${env.PATH ?? ''}` },
    encoding: 'utf8',
  }).trim();
}

describe('npm run dev', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('loads variables from .env, as the README setup expects', () => {
    dir = mkdtempSync(join(tmpdir(), 'dev-script-'));
    writeFileSync(join(dir, '.env'), 'DEV_SCRIPT_PROBE=from-dotenv\n');
    expect(runDevCommandWithProbe(dir)).toBe('from-dotenv');
  });

  it('still starts when there is no .env file (CI, Docker)', () => {
    dir = mkdtempSync(join(tmpdir(), 'dev-script-'));
    expect(runDevCommandWithProbe(dir)).toBe('unset');
  });
});
