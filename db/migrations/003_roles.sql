-- Least-privilege roles for n8n. Passwords come from environment variables via \getenv,
-- so they never appear on a command line, in this file, or in Git.
-- Run: set -a; . ./.env; set +a
--      docker compose exec -T -e TF_APP_DB_PASSWORD -e TF_MCP_DB_PASSWORD postgres \
--        psql -U talentflow -d talentflow -v ON_ERROR_STOP=1 < db/migrations/003_roles.sql
\set ON_ERROR_STOP 1
\getenv app_pw TF_APP_DB_PASSWORD
\getenv mcp_pw TF_MCP_DB_PASSWORD
\if :{?app_pw}
\else
  DO $$ BEGIN RAISE EXCEPTION 'TF_APP_DB_PASSWORD is not set'; END $$;
\endif
\if :{?mcp_pw}
\else
  DO $$ BEGIN RAISE EXCEPTION 'TF_MCP_DB_PASSWORD is not set'; END $$;
\endif

BEGIN;

-- Create the roles if missing (safe to re-run), then always set the current passwords.
SELECT 'CREATE ROLE tf_app LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tf_app') \gexec
SELECT 'CREATE ROLE tf_mcp LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tf_mcp') \gexec
ALTER ROLE tf_app WITH LOGIN PASSWORD :'app_pw';
ALTER ROLE tf_mcp WITH LOGIN PASSWORD :'mcp_pw';

-- Nobody connects or creates objects unless granted explicitly.
REVOKE ALL ON DATABASE talentflow FROM PUBLIC;
REVOKE CONNECT ON DATABASE n8n FROM PUBLIC;         -- keep app roles out of n8n's own database
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE talentflow TO tf_app, tf_mcp;
GRANT USAGE ON SCHEMA public TO tf_app, tf_mcp;

-- tf_app: the main workflows. Read and write app data; never DELETE, never change structure.
GRANT SELECT, INSERT, UPDATE ON
  recruiters, jobs, candidates, applications, ai_scores, score_feedback,
  stage_history, candidate_messages, job_guidelines, workflow_errors
  TO tf_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO tf_app;
GRANT SELECT ON v_pipeline, v_ai_agreement, v_disagreement_reasons, v_stuck TO tf_app;

-- Tables added by later migrations get the same tf_app rights automatically.
ALTER DEFAULT PRIVILEGES FOR ROLE talentflow IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO tf_app;
ALTER DEFAULT PRIVILEGES FOR ROLE talentflow IN SCHEMA public GRANT USAGE ON SEQUENCES TO tf_app;

-- tf_mcp: the recruiter assistant in Claude Desktop. Read, and write feedback only.
GRANT SELECT ON v_pipeline, v_ai_agreement, v_disagreement_reasons, v_stuck,
                jobs, recruiters, ai_scores, applications
  TO tf_mcp;
GRANT SELECT, INSERT, UPDATE ON score_feedback TO tf_mcp;  -- SELECT is needed for upsert + RETURNING
GRANT USAGE ON SEQUENCE score_feedback_id_seq TO tf_mcp;

COMMIT;
