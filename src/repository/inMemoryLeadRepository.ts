import type { Lead } from '../domain.js';
import type { LeadChanges } from '../leads/applyUpdate.js';
import { decodeCursor, emptyStats, encodeCursor, type LeadRepository, type LeadStats, type ListOptions, type Page } from './leadRepository.js';

const newestFirst = (a: Lead, b: Lead) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/** In-memory implementation for local development and tests. Same contract as Postgres. */
export class InMemoryLeadRepository implements LeadRepository {
  private readonly leads = new Map<string, Lead>();

  private forTenant(tenantId: string): Lead[] {
    return [...this.leads.values()].filter((l) => l.tenantId === tenantId);
  }

  async saveIfNew(lead: Lead): Promise<{ created: boolean }> {
    const key = `${lead.tenantId}:${lead.callId}`;
    if (this.leads.has(key)) return { created: false };
    this.leads.set(key, structuredClone(lead));
    return { created: true };
  }

  async listByTenant(tenantId: string, { limit, cursor, tier, status }: ListOptions): Promise<Page<Lead>> {
    const after = cursor ? decodeCursor(cursor) : null;
    const all = this.forTenant(tenantId)
      .filter((l) => (!tier || l.qualification.tier === tier) && (!status || l.status === status))
      .sort(newestFirst)
      .filter((l) => !after || l.createdAt < after.createdAt || (l.createdAt === after.createdAt && l.id < after.id));
    const items = all.slice(0, limit).map((l) => structuredClone(l));
    const last = items.at(-1);
    return { items, nextCursor: all.length > limit && last ? encodeCursor(last) : null };
  }

  async findById(tenantId: string, id: string): Promise<Lead | null> {
    const lead = this.forTenant(tenantId).find((l) => l.id === id);
    return lead ? structuredClone(lead) : null;
  }

  async update(tenantId: string, id: string, mutate: (lead: Lead) => LeadChanges): Promise<Lead | null> {
    const lead = this.forTenant(tenantId).find((l) => l.id === id);
    if (!lead) return null;
    // Read, change and write with no await in between, so concurrent updates can't interleave.
    Object.assign(lead, structuredClone(mutate(structuredClone(lead))));
    return structuredClone(lead);
  }

  async stats(tenantId: string): Promise<LeadStats> {
    const leads = this.forTenant(tenantId);
    const stats = emptyStats();
    for (const lead of leads) {
      stats.total++;
      stats.byTier[lead.qualification.tier]++;
      stats.byStatus[lead.status]++;
    }
    const upcomingCallbacks = leads
      .filter((l) => l.status === 'callback_scheduled' && l.callbackAt)
      .sort((a, b) => a.callbackAt!.localeCompare(b.callbackAt!))
      .slice(0, 5)
      .map((l) => structuredClone(l));
    return { ...stats, upcomingCallbacks };
  }
}
