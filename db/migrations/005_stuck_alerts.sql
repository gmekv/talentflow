-- 005_stuck_alerts.sql: log of "candidate is stuck" alerts sent to recruiters.
--
-- Workflow 50 writes one row per candidate per alert, after Slack / email went out.
-- It uses this log to avoid pinging about the same candidate every day: a candidate is
-- alerted again only after a few days (set in the workflow) while still in the same stage.
-- MCP tool 47 reads it, so a recruiter can ask Claude "what alerts went out this week?".
--
-- Apply from /opt/talentflow:
--   docker compose exec -T postgres psql -U talentflow -d talentflow -v ON_ERROR_STOP=1 < db/migrations/005_stuck_alerts.sql

BEGIN;

CREATE TABLE IF NOT EXISTS stuck_alerts (
  id             serial PRIMARY KEY,
  application_id integer NOT NULL REFERENCES applications(id) ON DELETE CASCADE,  -- GDPR: goes with the application
  recruiter_id   integer REFERENCES recruiters(id),
  stage          text    NOT NULL,
  days_in_stage  integer NOT NULL,
  channels       text[]  NOT NULL DEFAULT '{}',   -- e.g. {slack,email}
  alerted_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS stuck_alerts_application_idx ON stuck_alerts (application_id, alerted_at DESC);

-- tf_app (the workflows) gets SELECT, INSERT, UPDATE automatically through the default
-- privileges set in 003_roles.sql. Repeated here so the file is clear on its own.
GRANT SELECT, INSERT, UPDATE ON stuck_alerts TO tf_app;
GRANT USAGE ON SEQUENCE stuck_alerts_id_seq TO tf_app;

-- tf_mcp (Claude Desktop) may read the log, never write it.
GRANT SELECT ON stuck_alerts TO tf_mcp;

COMMIT;
