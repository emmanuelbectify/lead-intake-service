import { STATUS_LABELS, TIER_LABELS } from '../lib/format';
import type { LeadStatus, LeadTier } from '../lib/types';

export interface FilterValue {
  tier?: LeadTier;
  status?: LeadStatus;
}

const TIERS: LeadTier[] = ['hot', 'warm', 'cold'];
const STATUSES = Object.keys(STATUS_LABELS) as LeadStatus[];

export function Filters({ value, onChange }: { value: FilterValue; onChange: (value: FilterValue) => void }) {
  return (
    <div className="filters" role="group" aria-label="Filter leads">
      <div className="chips">
        <button className={`chip${!value.tier ? ' chip-active' : ''}`} onClick={() => onChange({ ...value, tier: undefined })}>
          All
        </button>
        {TIERS.map((tier) => (
          <button
            key={tier}
            className={`chip chip-${tier}${value.tier === tier ? ' chip-active' : ''}`}
            aria-pressed={value.tier === tier}
            onClick={() => onChange({ ...value, tier: value.tier === tier ? undefined : tier })}
          >
            {TIER_LABELS[tier]}
          </button>
        ))}
      </div>
      <label className="select-label">
        <span className="visually-hidden">Status</span>
        <select
          value={value.status ?? ''}
          onChange={(e) => onChange({ ...value, status: (e.target.value || undefined) as LeadStatus | undefined })}
        >
          <option value="">All statuses</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
