import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Lead } from '../src/domain.js';
import { applyLeadUpdate } from '../src/leads/applyUpdate.js';
import { PostgresLeadRepository } from '../src/repository/postgresLeadRepository.js';
import { sampleExtracted } from './fixtures.js';

/**
 * Runs against a real PostgreSQL started inside the test, applying the actual migration.
 * The app connects as the least-privilege `app_user`, exactly like production, so these tests
 * prove that Row-Level Security isolates tenants at the database level, not just in app code.
 */
const PORT = 54329;
// Let embedded-postgres create the directory itself so it gets the right owner and permissions.
const dataDir = join(tmpdir(), `lead-intake-pg-${process.pid}`);
const server = new EmbeddedPostgres({ databaseDir: dataDir, port: PORT, user: 'postgres', password: 'postgres', persistent: false });

let admin: pg.Pool;
let appPool: pg.Pool;
let repo: PostgresLeadRepository;

let counter = 0;
const makeLead = (tenantId: string, callId: string, createdAt = new Date(Date.UTC(2026, 11, 29, 17, 0, counter++)).toISOString()): Lead => ({
  id: crypto.randomUUID(),
  tenantId,
  callId,
  callerPhone: '+19155550123',
  durationSec: 190,
  extracted: sampleExtracted,
  qualification: { score: 80, tier: 'hot', reasons: ['Asked for an appointment'] },
  status: 'new',
  callbackAt: null,
  notes: [],
  createdAt,
  updatedAt: createdAt,
});

beforeAll(async () => {
  await server.initialise();
  await server.start();
  await server.createDatabase('leads_test');

  admin = new pg.Pool({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'leads_test' });
  const migrations = join(__dirname, '..', 'db', 'migrations');
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(readFileSync(join(migrations, file), 'utf8'));
  }

  appPool = new pg.Pool({ host: 'localhost', port: PORT, user: 'app_user', password: 'app_user', database: 'leads_test' });
  repo = new PostgresLeadRepository(appPool);
}, 120_000);

/**
 * pool.end() resolves before its connections have finished closing. Stopping the server then
 * kills them mid-close (57P01), which Vitest reports as unhandled errors. Wait until Postgres
 * itself says they are gone.
 */
async function waitForConnectionsToClose(timeoutMs = 10_000) {
  const client = new pg.Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
  await client.connect();
  try {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const { rows } = await client.query<{ open: number }>(
        "SELECT count(*)::int AS open FROM pg_stat_activity WHERE datname = 'leads_test'",
      );
      if (rows[0]?.open === 0) return;
      if (Date.now() > deadline) throw new Error(`${rows[0]?.open} connections to leads_test still open`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    await client.end();
  }
}

afterAll(async () => {
  await appPool?.end();
  await admin?.end();
  await waitForConnectionsToClose();
  await server.stop();
  rmSync(dataDir, { recursive: true, force: true });
}, 60_000);

beforeEach(async () => {
  await admin.query('TRUNCATE leads');
});

describe('PostgresLeadRepository', () => {
  it('saves a lead once per tenant and call (idempotent inserts)', async () => {
    expect(await repo.saveIfNew(makeLead('acme-law', 'call_1'))).toEqual({ created: true });
    expect(await repo.saveIfNew(makeLead('acme-law', 'call_1'))).toEqual({ created: false });
    expect((await admin.query('SELECT count(*)::int AS n FROM leads')).rows[0].n).toBe(1);
  });

  it('allows the same call id for different tenants', async () => {
    expect(await repo.saveIfNew(makeLead('acme-law', 'call_1'))).toEqual({ created: true });
    expect(await repo.saveIfNew(makeLead('brightside-realty', 'call_1'))).toEqual({ created: true });
  });

  it('round-trips a lead and pages newest first', async () => {
    for (let i = 1; i <= 3; i++) await repo.saveIfNew(makeLead('acme-law', `call_${i}`));

    const first = await repo.listByTenant('acme-law', { limit: 2 });
    expect(first.items.map((l) => l.callId)).toEqual(['call_3', 'call_2']);
    expect(first.items[0]?.extracted).toEqual(sampleExtracted);

    const second = await repo.listByTenant('acme-law', { limit: 2, cursor: first.nextCursor });
    expect(second.items.map((l) => l.callId)).toEqual(['call_1']);
    expect(second.nextCursor).toBeNull();
  });
});

describe('lead workflow in Postgres', () => {
  it('updates status, callback and notes, and reports stats', async () => {
    const lead = makeLead('acme-law', 'call_1');
    await repo.saveIfNew(lead);
    const updated = await repo.update('acme-law', lead.id, () => ({
      status: 'callback_scheduled',
      callbackAt: '2030-01-02T16:00:00.000Z',
      notes: [{ id: 'n1', text: 'Call after 4pm', createdAt: '2026-12-29T18:00:00.000Z' }],
      updatedAt: '2026-12-29T18:00:00.000Z',
    }));
    expect(updated).toMatchObject({ status: 'callback_scheduled', callbackAt: '2030-01-02T16:00:00.000Z' });
    expect(updated?.notes[0]?.text).toBe('Call after 4pm');

    const stats = await repo.stats('acme-law');
    expect(stats.total).toBe(1);
    expect(stats.byStatus.callback_scheduled).toBe(1);
    expect(stats.upcomingCallbacks.map((l) => l.id)).toEqual([lead.id]);
  });

  it('filters by tier and status', async () => {
    await repo.saveIfNew(makeLead('acme-law', 'call_1'));
    expect((await repo.listByTenant('acme-law', { limit: 10, tier: 'hot' })).items).toHaveLength(1);
    expect((await repo.listByTenant('acme-law', { limit: 10, status: 'won' })).items).toHaveLength(0);
  });

  it("returns null when updating another tenant's lead", async () => {
    const lead = makeLead('acme-law', 'call_1');
    await repo.saveIfNew(lead);
    const result = await repo.update('brightside-realty', lead.id, () => ({ status: 'lost', callbackAt: null, notes: [], updatedAt: new Date().toISOString() }));
    expect(result).toBeNull();
    expect((await repo.findById('acme-law', lead.id))?.status).toBe('new');
  });

  it('keeps every note when many updates arrive at the same moment (row lock, no lost updates)', async () => {
    const lead = makeLead('acme-law', 'call_race');
    await repo.saveIfNew(lead);
    const notes = Array.from({ length: 10 }, (_, i) => `note ${i}`);
    await Promise.all(notes.map((note) => repo.update('acme-law', lead.id, (current) => applyLeadUpdate(current, { note }))));
    expect((await repo.findById('acme-law', lead.id))!.notes.map((n) => n.text).sort()).toEqual(notes.sort());
  });

  it('writes nothing when a business rule fails', async () => {
    const lead = makeLead('acme-law', 'call_rule');
    await repo.saveIfNew(lead);
    await expect(
      repo.update('acme-law', lead.id, (current) => applyLeadUpdate(current, { note: 'x', callbackAt: '2020-01-01T00:00:00.000Z' })),
    ).rejects.toThrow('must be in the future');
    expect((await repo.findById('acme-law', lead.id))!.notes).toHaveLength(0);
  });
});

describe('Row-Level Security', () => {
  beforeEach(async () => {
    await repo.saveIfNew(makeLead('acme-law', 'call_a'));
    await repo.saveIfNew(makeLead('brightside-realty', 'call_b'));
  });

  /** Runs raw SQL as the app role with a tenant set, bypassing the repository on purpose. */
  const asTenant = async (tenantId: string | null, sql: string, params: unknown[] = []) => {
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const result = await client.query(sql, params);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };

  it('a query with no WHERE clause still only returns the current tenant', async () => {
    const { rows } = await asTenant('acme-law', 'SELECT call_id FROM leads');
    expect(rows).toEqual([{ call_id: 'call_a' }]);
  });

  it('fails closed: with no tenant set, no rows are visible', async () => {
    const { rows } = await asTenant(null, 'SELECT call_id FROM leads');
    expect(rows).toEqual([]);
  });

  it("blocks inserting a row for another tenant", async () => {
    const lead = makeLead('brightside-realty', 'call_x');
    await expect(
      asTenant(
        'acme-law',
        `INSERT INTO leads (id, tenant_id, call_id, caller_phone, duration_sec, extracted, score, tier)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [lead.id, lead.tenantId, lead.callId, lead.callerPhone, lead.durationSec, JSON.stringify(lead.extracted), 80, 'hot'],
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('the app role cannot change scores or extracted data, only workflow columns', async () => {
    await expect(asTenant('acme-law', 'UPDATE leads SET score = 100')).rejects.toThrow(/permission denied/);
  });

  it('a scheduled callback always needs a time (database constraint)', async () => {
    await expect(asTenant('acme-law', "UPDATE leads SET status = 'callback_scheduled'")).rejects.toThrow(/leads_callback_consistency/);
  });

  it('the app role cannot delete leads (least privilege)', async () => {
    await expect(asTenant('acme-law', 'DELETE FROM leads')).rejects.toThrow(/permission denied/);
  });
});
