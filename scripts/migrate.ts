import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

/**
 * Applies every SQL file in db/migrations in name order. Migrations are written to be
 * re-runnable (IF NOT EXISTS), so running this twice is safe. Uses MIGRATION_DATABASE_URL
 * (an admin role), separate from the app's least-privilege DATABASE_URL.
 */
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('Set MIGRATION_DATABASE_URL (or DATABASE_URL) to run migrations');

const dir = join(import.meta.dirname, '..', 'db', 'migrations');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await client.query(readFileSync(join(dir, file), 'utf8'));
    console.log(`Applied ${file}`);
  }
} finally {
  await client.end();
}
