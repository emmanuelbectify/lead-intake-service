import { timeAgo } from '../lib/format';
import type { Lead } from '../lib/types';
import { StatusBadge, TierBadge } from './Badges';

interface Props {
  leads: Lead[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
}

export function LeadsTable({ leads, selectedId, onSelect, loading }: Props) {
  if (loading) return <p className="muted empty">Loading leads…</p>;
  if (leads.length === 0) return <p className="muted empty">No leads match these filters yet.</p>;

  return (
    <table className="leads-table">
      <thead>
        <tr>
          <th scope="col">Caller</th>
          <th scope="col">What they need</th>
          <th scope="col">Lead</th>
          <th scope="col">Status</th>
          <th scope="col">Received</th>
        </tr>
      </thead>
      <tbody>
        {leads.map((lead) => (
          <tr
            key={lead.id}
            className={lead.id === selectedId ? 'row-selected' : undefined}
            onClick={() => onSelect(lead.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(lead.id)}
            tabIndex={0}
            aria-selected={lead.id === selectedId}
          >
            <td>
              <div className="cell-main">{lead.extracted.name ?? 'Unknown caller'}</div>
              <div className="cell-sub">{lead.callerPhone}</div>
            </td>
            <td className="cell-intent">{lead.extracted.intent}</td>
            <td>
              <TierBadge tier={lead.qualification.tier} score={lead.qualification.score} />
            </td>
            <td>
              <StatusBadge status={lead.status} />
            </td>
            <td className="cell-sub">{timeAgo(lead.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
