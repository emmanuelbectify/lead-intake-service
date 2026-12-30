-- Leads produced from finished calls, isolated per tenant with Row-Level Security.

CREATE TABLE IF NOT EXISTS leads (
  id            uuid PRIMARY KEY,
  tenant_id     text        NOT NULL,
  call_id       text        NOT NULL,
  caller_phone  text        NOT NULL,
  duration_sec  integer     NOT NULL CHECK (duration_sec >= 0),
  extracted     jsonb       NOT NULL,
  score         smallint    NOT NULL CHECK (score BETWEEN 0 AND 100),
  tier          text        NOT NULL CHECK (tier IN ('hot', 'warm', 'cold')),
  reasons       text[]      NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Idempotency: a retried webhook for the same call can never create a second lead.
  CONSTRAINT leads_tenant_call_unique UNIQUE (tenant_id, call_id)
);

-- Serves "newest leads for this tenant" with keyset pagination.
CREATE INDEX IF NOT EXISTS leads_tenant_created_idx ON leads (tenant_id, created_at DESC, id DESC);

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
-- Apply the policy to the table owner too, so a misconfigured connection still can't bypass it.
ALTER TABLE leads FORCE ROW LEVEL SECURITY;

-- The application sets app.tenant_id per transaction (see PostgresLeadRepository.withTenant).
-- If it isn't set, current_setting returns NULL and no rows match: fail closed.
DROP POLICY IF EXISTS tenant_isolation ON leads;
CREATE POLICY tenant_isolation ON leads
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- Least-privilege role for the service: it can read and insert leads, nothing else.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    -- Development password only. In production, create the role with a secret from your secret manager.
    CREATE ROLE app_user LOGIN PASSWORD 'app_user';
  END IF;
END $$;
GRANT SELECT, INSERT ON leads TO app_user;
