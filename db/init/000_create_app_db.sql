-- Runs ONCE: only when the Postgres data volume is created for the first time.
-- n8n's own database ("n8n") is created by POSTGRES_DB in docker-compose.yml.
-- This creates the second database, for TalentFlow's application data.
CREATE DATABASE talentflow;
