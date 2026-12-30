import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');

async function waitUntilListening(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server on port ${port} did not start`);
}

/** Starts the real server entry point, sends it a signal once it is listening, and resolves with its exit code. */
async function runServer(port: number, signal: NodeJS.Signals, preload?: string): Promise<number | null> {
  // One node process (not the tsx wrapper, which starts a second one), so signals reach the server itself.
  const args = ['--import', 'tsx', ...(preload ? ['--import', pathToFileURL(preload).href] : []), join(root, 'src', 'server.ts')];
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      LOG_LEVEL: 'silent',
      WEBHOOK_SECRET: 'server-test-secret-123456',
      TENANT_API_KEYS: 'acme-law:key-acme',
      WEB_DIST_DIR: join(tmpdir(), 'no-dashboard-here'),
    },
    stdio: 'ignore',
  });
  const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
  try {
    await waitUntilListening(port);
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
  child.kill(signal);
  return exited;
}

describe('server process', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('exits with code 1 after an uncaught exception, so supervisors see the crash', async () => {
    dir = mkdtempSync(join(tmpdir(), 'server-test-'));
    // The preload turns SIGUSR2 into an exception thrown outside any handler.
    const preload = join(dir, 'crash-on-signal.mjs');
    writeFileSync(preload, "process.on('SIGUSR2', () => setImmediate(() => { throw new Error('simulated crash'); }));");
    expect(await runServer(39_871, 'SIGUSR2', preload)).toBe(1);
  }, 30_000);

  it('exits with code 0 on a normal SIGTERM shutdown', async () => {
    dir = mkdtempSync(join(tmpdir(), 'server-test-'));
    expect(await runServer(39_872, 'SIGTERM')).toBe(0);
  }, 30_000);
});
