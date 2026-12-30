import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const scripts: Record<string, string> = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;

/**
 * npm scripts that read settings from the environment, and the file each one runs.
 * They must see the same .env as the server, or they sign webhooks with the wrong secret.
 */
const envScripts = [
  { name: 'dev', file: 'src/server.ts' },
  { name: 'start', file: 'dist/server.js' },
  { name: 'seed', file: 'scripts/seed.ts' },
  { name: 'simulate', file: 'scripts/simulate-call.ts' },
  { name: 'receiver', file: 'scripts/webhook-receiver.ts' },
  { name: 'db:migrate', file: 'scripts/migrate.ts' },
];

/** Runs an npm script's command once (without watch) against a probe file instead of its real file. */
function runWithProbe(name: string, file: string, cwd: string): string {
  const command = scripts[name];
  if (!command?.includes(file)) throw new Error(`Script "${name}" does not run ${file}`);
  // Same extension as the real file: `start` runs plain node on compiled JavaScript.
  const probe = join(cwd, `probe${extname(file)}`);
  writeFileSync(probe, 'console.log(process.env.NPM_SCRIPT_PROBE ?? "unset");');
  const env = { ...process.env };
  delete env.NPM_SCRIPT_PROBE;
  return execSync(command.replace(/\bwatch\s+/, '').replace(file, JSON.stringify(probe)), {
    cwd,
    env: { ...env, PATH: `${join(root, 'node_modules', '.bin')}:${env.PATH ?? ''}` },
    encoding: 'utf8',
  }).trim();
}

describe.each(envScripts)('npm run $name', ({ name, file }) => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('loads variables from .env, as the README setup expects', () => {
    dir = mkdtempSync(join(tmpdir(), 'npm-script-'));
    writeFileSync(join(dir, '.env'), 'NPM_SCRIPT_PROBE=from-dotenv\n');
    expect(runWithProbe(name, file, dir)).toBe('from-dotenv');
  });

  it('still runs when there is no .env file (CI, Docker)', () => {
    dir = mkdtempSync(join(tmpdir(), 'npm-script-'));
    expect(runWithProbe(name, file, dir)).toBe('unset');
  });
});
