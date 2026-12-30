import type { Lead, LeadStats, LeadStatus, LeadTier, LeadUpdate, Page } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Small typed client for the tenant API. The API key decides which tenant's data comes back. */
export function createApi(apiKey: string, baseUrl = '') {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${apiKey}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new ApiError(response.status, body?.error?.code ?? 'unknown', body?.error?.message ?? `Request failed (${response.status})`);
    }
    return response.json() as Promise<T>;
  }

  return {
    me: () => request<{ tenantId: string }>('/v1/me'),
    stats: () => request<LeadStats>('/v1/stats'),
    listLeads: (filters: { tier?: LeadTier; status?: LeadStatus; cursor?: string | null; limit?: number }) => {
      const params = new URLSearchParams({ limit: String(filters.limit ?? 50) });
      if (filters.tier) params.set('tier', filters.tier);
      if (filters.status) params.set('status', filters.status);
      if (filters.cursor) params.set('cursor', filters.cursor);
      return request<Page<Lead>>(`/v1/leads?${params}`);
    },
    updateLead: (id: string, update: LeadUpdate) =>
      request<Lead>(`/v1/leads/${id}`, { method: 'PATCH', body: JSON.stringify(update) }),
  };
}

export type Api = ReturnType<typeof createApi>;
