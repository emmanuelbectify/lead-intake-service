-- Sales workflow on top of leads: status, scheduled callbacks and an append-only notes log.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'new';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS callback_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS notes jsonb NOT NULL DEFAULT '[]';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_status_check
  CHECK (status IN ('new', 'contacted', 'callback_scheduled', 'qualified', 'won', 'lost'));

-- A scheduled callback must have a time, and only scheduled leads carry one.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_callback_consistency;
ALTER TABLE leads ADD CONSTRAINT leads_callback_consistency
  CHECK ((status = 'callback_scheduled') = (callback_at IS NOT NULL));

-- Serves the "upcoming callbacks" list without scanning every lead.
CREATE INDEX IF NOT EXISTS leads_upcoming_callbacks_idx
  ON leads (tenant_id, callback_at)
  WHERE status = 'callback_scheduled';

-- The app may update only the workflow columns; extracted data and scores stay immutable.
-- The existing tenant_isolation policy (USING + WITH CHECK) already covers UPDATE.
GRANT UPDATE (status, callback_at, notes, updated_at) ON leads TO app_user;
