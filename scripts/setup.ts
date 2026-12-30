import { execSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * One-time local setup, run by `npm run setup` after the root `npm install`:
 * installs the dashboard's dependencies, creates .env if needed and builds the dashboard.
 * No Docker or database needed: the default .env keeps leads in memory.
 */

/** Creates .env from .env.example unless one already exists, so local settings are never lost. */
export function ensureEnvFile(dir: string): 'created' | 'kept' {
  const target = join(dir, '.env');
  if (existsSync(target)) return 'kept';
  copyFileSync(join(dir, '.env.example'), target);
  return 'created';
}

function main() {
  const root = resolve(import.meta.dirname, '..');
  const run = (command: string) => execSync(command, { cwd: root, stdio: 'inherit' });

  run('npm --prefix web install');
  const env = ensureEnvFile(root);
  console.log(env === 'created' ? 'Created .env from .env.example' : 'Kept your existing .env');
  run('npm run build:web');
  console.log('\nSetup complete. Start the app with: npm run dev');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
