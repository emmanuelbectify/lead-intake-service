import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, type Api } from '../lib/api';
import { formatDateTime, formatDuration, STATUS_LABELS, toLocalInputValue } from '../lib/format';
import type { Lead, LeadStatus, LeadUpdate } from '../lib/types';
import { StatusBadge, TierBadge } from './Badges';

interface Props {
  lead: Lead;
  api: Api;
  onClose: () => void;
}

const STATUSES = Object.keys(STATUS_LABELS) as LeadStatus[];

export function LeadDrawer({ lead, api, onClose }: Props) {
  const queryClient = useQueryClient();
  const [callbackAt, setCallbackAt] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Reset the form when another lead is opened; close with Escape.
  useEffect(() => {
    setCallbackAt('');
    setNote('');
    setError(null);
  }, [lead.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const mutation = useMutation({
    mutationFn: (update: LeadUpdate) => api.updateLead(lead.id, update),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Something went wrong'),
  });

  function scheduleCallback(event: FormEvent) {
    event.preventDefault();
    if (!callbackAt) return;
    mutation.mutate({ callbackAt: new Date(callbackAt).toISOString() }, { onSuccess: () => setCallbackAt('') });
  }

  function addNote(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) return;
    mutation.mutate({ note: note.trim() }, { onSuccess: () => setNote('') });
  }

  const { extracted, qualification } = lead;

  return (
    <aside className="drawer" aria-label={`Lead details for ${extracted.name ?? lead.callerPhone}`}>
      <header className="drawer-header">
        <div>
          <h2>{extracted.name ?? 'Unknown caller'}</h2>
          <p className="muted">
            {lead.callerPhone} · {formatDuration(lead.durationSec)} call · {formatDateTime(lead.createdAt)}
          </p>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close details">✕</button>
      </header>

      <div className="drawer-body">
        <div className="drawer-badges">
          <TierBadge tier={qualification.tier} score={qualification.score} />
          <StatusBadge status={lead.status} />
          {lead.callbackAt && <span className="callback-pill">Callback {formatDateTime(lead.callbackAt)}</span>}
        </div>

        <section>
          <h3>Summary</h3>
          <p>{extracted.summary}</p>
        </section>

        <section className="facts">
          <div><span className="fact-label">Need</span>{extracted.intent}</div>
          <div><span className="fact-label">Email</span>{extracted.email ?? '—'}</div>
          <div><span className="fact-label">Urgency</span><span className={`urgency urgency-${extracted.urgency}`}>{extracted.urgency}</span></div>
          <div><span className="fact-label">Appointment</span>{extracted.wantsAppointment ? 'Requested' : 'Not requested'}</div>
        </section>

        <section>
          <h3>Why this score</h3>
          {qualification.reasons.length ? (
            <ul className="reasons">{qualification.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          ) : (
            <p className="muted">No qualifying signals.</p>
          )}
        </section>

        <section>
          <h3>Status</h3>
          <select
            aria-label="Change status"
            value={lead.status}
            disabled={mutation.isPending}
            onChange={(e) => {
              const status = e.target.value as LeadStatus;
              // Scheduling a callback needs a time, so that goes through the form below.
              if (status !== 'callback_scheduled') mutation.mutate({ status });
            }}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s} disabled={s === 'callback_scheduled' && lead.status !== s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </section>

        <form onSubmit={scheduleCallback}>
          <h3>Schedule a callback</h3>
          <div className="inline-form">
            <input
              type="datetime-local"
              aria-label="Callback date and time"
              value={callbackAt}
              min={toLocalInputValue(new Date())}
              onChange={(e) => setCallbackAt(e.target.value)}
            />
            <button className="btn btn-primary" type="submit" disabled={!callbackAt || mutation.isPending}>
              Schedule
            </button>
          </div>
        </form>

        {error && <p role="alert" className="error-text">{error}</p>}

        <section>
          <h3>Notes</h3>
          <form className="note-form" onSubmit={addNote}>
            <textarea
              aria-label="New note"
              rows={2}
              maxLength={2000}
              placeholder="Add a note for your team…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button className="btn" type="submit" disabled={!note.trim() || mutation.isPending}>Add note</button>
          </form>
          {lead.notes.length > 0 && (
            <ol className="notes">
              {[...lead.notes].reverse().map((n) => (
                <li key={n.id}>
                  <p>{n.text}</p>
                  <span className="muted">{formatDateTime(n.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </aside>
  );
}
