import { z } from 'zod';
import type { Lead, LeadStatus, LeadTier } from '../domain.js';
import type { LeadChanges } from '../leads/applyUpdate.js';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ListOptions {
  limit: number;
  cursor?: string | null;
  tier?: LeadTier;
  status?: LeadStatus;
}

export interface LeadStats {
  total: number;
  byTier: Record<LeadTier, number>;
  byStatus: Record<LeadStatus, number>;
  /** Next 5 scheduled callbacks, soonest first. Overdue ones come first, so missed callbacks stay visible. */
  upcomingCallbacks: Lead[];
}

/**
 * Every method takes the tenant explicitly. There is no way to read or change leads without
 * saying whose leads they are: the first layer of tenant isolation (Postgres RLS is the second).
 */
export interface LeadRepository {
  /** Inserts the lead unless one already exists for this tenant and call. */
  saveIfNew(lead: Lead): Promise<{ created: boolean }>;
  /** Newest first, cursor-paginated, optionally filtered. */
  listByTenant(tenantId: string, options: ListOptions): Promise<Page<Lead>>;
  findById(tenantId: string, id: string): Promise<Lead | null>;
  /**
   * Reads the lead, lets `mutate` compute the changes, and writes them as one atomic step, so two
   * requests at the same moment can't overwrite each other (no lost notes). If `mutate` throws,
   * nothing is written. Returns the updated lead, or null if not found for this tenant.
   */
  update(tenantId: string, id: string, mutate: (lead: Lead) => LeadChanges): Promise<Lead | null>;
  stats(tenantId: string): Promise<LeadStats>;
}

/** Cursor = base64 of `createdAt|id`, stable even when new leads arrive between pages. */
export function encodeCursor(lead: Pick<Lead, 'createdAt' | 'id'>): string {
  return Buffer.from(`${lead.createdAt}|${lead.id}`).toString('base64url');
}

/** Returns null for anything that isn't a cursor we issued: a valid timestamp and a UUID. */
export function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt)) || !z.uuid().safeParse(id).success) return null;
  return { createdAt, id };
}

export const emptyStats = (): Omit<LeadStats, 'upcomingCallbacks'> => ({
  total: 0,
  byTier: { hot: 0, warm: 0, cold: 0 },
  byStatus: { new: 0, contacted: 0, callback_scheduled: 0, qualified: 0, won: 0, lost: 0 },
});
