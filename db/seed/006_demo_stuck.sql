-- 006_demo_stuck.sql: make a few screening candidates "stuck" for the demo.
--
-- All synthetic candidates were loaded on the same day, so nobody has waited in a stage long
-- enough to count as stuck (more than 5 days, see v_stuck). This moves the dates of five
-- screening candidates back in time, consistently: applied, scored, moved to screening.
-- Safe to run again: dates are always set relative to now, and only for candidates still in
-- screening. Run after 005_demo_feedback.sql.
--
-- Apply from /opt/talentflow:
--   docker compose exec -T postgres psql -U talentflow -d talentflow -v ON_ERROR_STOP=1 < db/seed/006_demo_stuck.sql

BEGIN;

CREATE TEMP TABLE demo_stuck (email text, job_slug text, days int) ON COMMIT DROP;
INSERT INTO demo_stuck VALUES
  ('davit.grigoryan@example.com',  'kyc-junior',   12),
  ('hannah.becker@example.com',    'igaming-crm',   9),
  ('jonas.virtanen@example.com',   'aml-analyst',   8),
  ('aisha.rahman@example.com',     'head-of-risk',  7),
  ('lukas.brenner@example.com',    'payments-pm',   6);

CREATE TEMP TABLE stuck_apps ON COMMIT DROP AS
SELECT a.id, (now() - make_interval(days => d.days)) AS t
FROM demo_stuck d
JOIN candidates c   ON c.email = d.email
JOIN jobs j         ON j.slug = d.job_slug
JOIN applications a ON a.candidate_id = c.id AND a.job_id = j.id
WHERE a.stage = 'screening';

-- Applied at t, scored 20 seconds later, moved to screening at the same moment.
UPDATE applications a SET created_at = s.t, stage_changed_at = s.t + interval '20 seconds'
FROM stuck_apps s WHERE a.id = s.id;

UPDATE ai_scores x SET created_at = s.t + interval '20 seconds'
FROM stuck_apps s WHERE x.application_id = s.id;

UPDATE stage_history h SET changed_at = s.t + interval '20 seconds'
FROM stuck_apps s WHERE h.application_id = s.id AND h.to_stage = 'screening';

SELECT full_name, job_title, stage, days_in_stage FROM v_stuck ORDER BY days_in_stage DESC;

COMMIT;
