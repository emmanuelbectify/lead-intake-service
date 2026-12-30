import { formatDateTime, timeUntil } from '../lib/format';
import type { Lead } from '../lib/types';

export function UpcomingCallbacks({ leads, onSelect }: { leads: Lead[]; onSelect: (id: string) => void }) {
  return (
    <section className="panel" aria-labelledby="callbacks-title">
      <h2 id="callbacks-title">Callbacks</h2>
      {leads.length === 0 ? (
        <p className="muted empty">No callbacks scheduled. Open a lead to schedule one.</p>
      ) : (
        <ul className="callback-list">
          {leads.map((lead) => (
            <li key={lead.id}>
              <button className="callback-item" onClick={() => onSelect(lead.id)}>
                <span className={`callback-when${Date.parse(lead.callbackAt!) <= Date.now() ? ' callback-overdue' : ''}`}>
                  {timeUntil(lead.callbackAt!)}
                </span>
                <span className="callback-who">{lead.extracted.name ?? lead.callerPhone}</span>
                <span className="callback-time muted">{formatDateTime(lead.callbackAt!)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
