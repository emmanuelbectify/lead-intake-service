import type { Pool, PoolClient } from 'pg';
import type { Lead, LeadStatus, LeadTier } from '../domain.js';
import type { LeadChanges } from '../leads/applyUpdate.js';
import { decodeCursor, emptyStats, encodeCursor, type LeadRepository, type LeadStats, type ListOptions, type Page } from './leadRepository.js';

interface LeadRow {
  id: string;
  tenant_id: string;
  call_id: string;
  caller_phone: string;
  duration_sec: number;
  extracted: Lead['extracted'];
  score: number;
  tier: LeadTier;
  reasons: string[];
  status: LeadStatus;
  callback_at: Date | null;
  notes: Lead['notes'];
  created_at: Date;
  updated_at: Date;
}

const toLead = (row: LeadRow): Lead => ({
  id: row.id,
  tenantId: row.tenant_id,
  callId: row.call_id,
  callerPhone: row.caller_phone,
  durationSec: row.duration_sec,
  extracted: row.extracted,
  qualification: { score: row.score, tier: row.tier, reasons: row.reasons },
  status: row.status,
  callbackAt: row.callback_at ? row.callback_at.toISOString() : null,
  notes: row.notes,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

/**
 * Postgres implementation. Each operation runs in a transaction that sets `app.tenant_id`,
 * which the Row-Level Security policies in db/migrations read. Even a query that forgot its
 * WHERE clause could not touch another tenant's rows, as long as the app connects with the
 * non-owner `app_user` role. The explicit `tenant_id = $1` filters stay for index use and clarity.
 */
export class PostgresLeadRepository implements LeadRepository {
  constructor(private readonly pool: Pool) {}

  private async withTenant<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async saveIfNew(lead: Lead): Promise<{ created: boolean }> {
    return this.withTenant(lead.tenantId, async (client) => {
      const result = await client.query(
        `INSERT INTO leads (id, tenant_id, call_id, caller_phone, duration_sec, extracted, score, tier, reasons,
                            status, callback_at, notes, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (tenant_id, call_id) DO NOTHING`,
        [
          lead.id,
          lead.tenantId,
          lead.callId,
          lead.callerPhone,
          lead.durationSec,
          JSON.stringify(lead.extracted),
          lead.qualification.score,
          lead.qualification.tier,
          lead.qualification.reasons,
          lead.status,
          lead.callbackAt,
          JSON.stringify(lead.notes),
          lead.createdAt,
          lead.updatedAt,
        ],
      );
      return { created: result.rowCount === 1 };
    });
  }

  async listByTenant(tenantId: string, { limit, cursor, tier, status }: ListOptions): Promise<Page<Lead>> {
    const after = cursor ? decodeCursor(cursor) : null;
    return this.withTenant(tenantId, async (client) => {
      const params: unknown[] = [tenantId];
      const where = ['tenant_id = $1'];
      if (tier) {
        params.push(tier);
        where.push(`tier = $${params.length}`);
      }
      if (status) {
        params.push(status);
        where.push(`status = $${params.length}`);
      }
      if (after) {
        params.push(after.createdAt, after.id);
        where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
      }
      params.push(limit + 1);
      const { rows } = await client.query<LeadRow>(
        `SELECT * FROM leads WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
        params,
      );
      const items = rows.slice(0, limit).map(toLead);
      const last = items.at(-1);
      return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
    });
  }

  async findById(tenantId: string, id: string): Promise<Lead | null> {
    return this.withTenant(tenantId, async (client) => {
      const { rows } = await client.query<LeadRow>('SELECT * FROM leads WHERE tenant_id = $1 AND id = $2', [tenantId, id]);
      return rows[0] ? toLead(rows[0]) : null;
    });
  }

  async update(tenantId: string, id: string, mutate: (lead: Lead) => LeadChanges): Promise<Lead | null> {
    return this.withTenant(tenantId, async (client) => {
      // FOR UPDATE locks the row until COMMIT: a second request waits here and then sees our changes.
      const current = await client.query<LeadRow>('SELECT * FROM leads WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, id]);
      if (!current.rows[0]) return null;
      const changes = mutate(toLead(current.rows[0])); // a LeadRuleError here rolls back the transaction
      const { rows } = await client.query<LeadRow>(
        `UPDATE leads SET status = $3, callback_at = $4, notes = $5, updated_at = $6
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, id, changes.status, changes.callbackAt, JSON.stringify(changes.notes), changes.updatedAt],
      );
      return rows[0] ? toLead(rows[0]) : null;
    });
  }

  async stats(tenantId: string): Promise<LeadStats> {
    return this.withTenant(tenantId, async (client) => {
      const counts = await client.query<{ tier: LeadTier; status: LeadStatus; n: number }>(
        'SELECT tier, status, count(*)::int AS n FROM leads WHERE tenant_id = $1 GROUP BY tier, status',
        [tenantId],
      );
      const stats = emptyStats();
      for (const row of counts.rows) {
        stats.total += row.n;
        stats.byTier[row.tier] += row.n;
        stats.byStatus[row.status] += row.n;
      }
      const upcoming = await client.query<LeadRow>(
        `SELECT * FROM leads
         WHERE tenant_id = $1 AND status = 'callback_scheduled'
         ORDER BY callback_at ASC LIMIT 5`,
        [tenantId],
      );
      return { ...stats, upcomingCallbacks: upcoming.rows.map(toLead) };
    });
  }
}
