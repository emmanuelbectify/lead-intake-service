import type { LeadStats } from '../lib/types';

export function StatCards({ stats }: { stats: LeadStats | undefined }) {
  const won = stats?.byStatus.won ?? 0;
  const closed = won + (stats?.byStatus.lost ?? 0);
  const cards = [
    { label: 'Total leads', value: stats?.total, hint: 'From AI calls' },
    { label: 'Hot leads', value: stats?.byTier.hot, hint: 'Score 60+', accent: true },
    { label: 'Callbacks scheduled', value: stats?.byStatus.callback_scheduled, hint: 'Waiting on your team' },
    { label: 'Win rate', value: closed ? `${Math.round((won / closed) * 100)}%` : '—', hint: `${won} won of ${closed} closed` },
  ];
  return (
    <section className="stats" aria-label="Summary">
      {cards.map((card) => (
        <div key={card.label} className={`stat-card${card.accent ? ' stat-accent' : ''}`}>
          <span className="stat-label">{card.label}</span>
          <span className="stat-value">{card.value ?? '—'}</span>
          <span className="stat-hint">{card.hint}</span>
        </div>
      ))}
    </section>
  );
}
