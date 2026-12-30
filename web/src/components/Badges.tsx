import { STATUS_LABELS, TIER_LABELS } from '../lib/format';
import type { LeadStatus, LeadTier } from '../lib/types';

export function TierBadge({ tier, score }: { tier: LeadTier; score?: number }) {
  return (
    <span className={`badge tier-${tier}`}>
      {TIER_LABELS[tier]}
      {score !== undefined && <span className="badge-score">{score}</span>}
    </span>
  );
}

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <span className={`status status-${status}`}>{STATUS_LABELS[status]}</span>;
}
