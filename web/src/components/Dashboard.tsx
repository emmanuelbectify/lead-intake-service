import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { Api } from '../lib/api';
import { Filters, type FilterValue } from './Filters';
import { LeadDrawer } from './LeadDrawer';
import { LeadsTable } from './LeadsTable';
import { StatCards } from './StatCards';
import { UpcomingCallbacks } from './UpcomingCallbacks';

const REFRESH_MS = 5000;

interface Props {
  api: Api;
  tenantId: string;
  onSignOut: () => void;
}

export function Dashboard({ api, tenantId, onSignOut }: Props) {
  const [filters, setFilters] = useState<FilterValue>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // New leads show up on their own: both queries refresh every few seconds.
  const leads = useQuery({ queryKey: ['leads', filters], queryFn: () => api.listLeads(filters), refetchInterval: REFRESH_MS });
  const stats = useQuery({ queryKey: ['stats'], queryFn: () => api.stats(), refetchInterval: REFRESH_MS });

  const items = leads.data?.items ?? [];
  const selected =
    items.find((l) => l.id === selectedId) ?? stats.data?.upcomingCallbacks.find((l) => l.id === selectedId) ?? null;
  const close = useCallback(() => setSelectedId(null), []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>◉</span> Lead Intake
        </div>
        <div className="topbar-right">
          <span className={`live${leads.isError ? ' live-error' : ''}`}>{leads.isError ? 'Offline' : 'Live'}</span>
          <span className="tenant">{tenantId}</span>
          <button className="btn btn-ghost" onClick={onSignOut}>Sign out</button>
        </div>
      </header>

      <main className={`content${selected ? ' with-drawer' : ''}`}>
        <div className="main-col">
          <StatCards stats={stats.data} />
          <div className="grid">
            <section className="panel leads-panel" aria-labelledby="leads-title">
              <div className="panel-head">
                <h2 id="leads-title">Leads</h2>
                <Filters value={filters} onChange={setFilters} />
              </div>
              {leads.isError ? (
                <p role="alert" className="error-text">Could not load leads. Retrying…</p>
              ) : (
                <LeadsTable leads={items} selectedId={selectedId} onSelect={setSelectedId} loading={leads.isPending} />
              )}
            </section>
            <UpcomingCallbacks leads={stats.data?.upcomingCallbacks ?? []} onSelect={setSelectedId} />
          </div>
        </div>
        {selected && <LeadDrawer lead={selected} api={api} onClose={close} />}
      </main>
    </div>
  );
}
