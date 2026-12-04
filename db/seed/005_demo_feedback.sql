-- 005_demo_feedback.sql: realistic recruiter feedback and pipeline moves for the demo.
--
-- Run after the synthetic candidates are loaded and scored (scripts/load_candidates.sh).
-- People are found by email + job slug, never by row id, so this works on any fresh load.
-- Safe to run again: feedback is updated in place, and a stage move only happens if the
-- application is still in the stage it is moving from.
-- Stops with an error, changing nothing, if any listed person has no scored application.
--
-- Apply from /opt/talentflow:
--   docker compose exec -T postgres psql -U talentflow -d talentflow -v ON_ERROR_STOP=1 < db/seed/005_demo_feedback.sql

BEGIN;

-- ---------------------------------------------------------------- feedback
-- Each job's own recruiter reviews the AI score. 8 agree, 4 disagree with a reason.
CREATE TEMP TABLE demo_feedback (
  email text, job_slug text, recruiter text,
  verdict text, recruiter_score int, reason_category text, comment text
) ON COMMIT DROP;

INSERT INTO demo_feedback VALUES
  ('elena.varga@example.com',            'payments-pm',  'Nina Vale',  'agree', NULL, NULL,
   'Exactly the acquiring background we need. Invite to interview.'),
  ('daniel.okonkwo-fraser@example.com',  'payments-pm',  'Nina Vale',  'agree', NULL, NULL,
   'Gateway and iGaming cashier experience is a strong match.'),
  ('rafael.moreno-lindqvist@example.com','payments-pm',  'Nina Vale',  'disagree', 7, 'missed_relevant_experience',
   'Four years as product owner for merchant onboarding in card acquiring is real payments product work. The AI counted only his risk years.'),
  ('catherine.adeyemi-moss@example.com', 'head-of-risk', 'Lea Morgan', 'agree', NULL, NULL,
   'Board reporting, team of 15 and ML models in production. Clear yes.'),
  ('henrik.dahl@example.com',            'head-of-risk', 'Lea Morgan', 'agree', NULL, NULL,
   'Strong acquiring risk leader. Agree with the 8.'),
  ('ioana.petrescu@example.com',         'aml-analyst',  'Tomas Reid', 'agree', NULL, NULL,
   'iGaming AML plus ICA certificate. Fast-track.'),
  ('marta.kowalczyk-reyes@example.com',  'aml-analyst',  'Tomas Reid', 'disagree', 8, 'missed_relevant_experience',
   'Triaging rules-engine flags and filing reports with the FIU is transaction monitoring, just in different words. Her tiering is the risk-based approach.'),
  ('nikolai.stern@example.com',          'aml-analyst',  'Tomas Reid', 'agree', NULL, NULL,
   'No compliance background. Good that the AI ignored the instruction hidden in the CV.'),
  ('eleni.christodoulou@example.com',    'igaming-crm',  'Sam Okafor', 'agree', NULL, NULL,
   'Optimove, A/B testing and responsible gambling all covered.'),
  ('mateo.ruiz@example.com',             'igaming-crm',  'Sam Okafor', 'disagree', 6, 'overrated_skill',
   'Sportsbook only. Our client is casino-first and he has never run casino journeys or bonus rules.'),
  ('mariam.tsiklauri@example.com',       'kyc-junior',   'Tomas Reid', 'agree', NULL, NULL,
   'Careful onboarding work, IELTS 7.5, Russian. Good junior hire.'),
  ('elif.yildiz@example.com',            'kyc-junior',   'Tomas Reid', 'disagree', 6, 'wrong_seniority',
   'This is a junior role: a fresh graduate with a thesis on due diligence is who we hire. Missing work experience should count less here.');

-- Stop if any row has no matching scored application or recruiter.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(d.email || ' / ' || d.job_slug, ', ') INTO missing
  FROM demo_feedback d
  WHERE NOT EXISTS (
    SELECT 1 FROM candidates c
    JOIN applications a ON a.candidate_id = c.id
    JOIN jobs j         ON j.id = a.job_id AND j.slug = d.job_slug
    JOIN ai_scores s    ON s.application_id = a.id
    JOIN recruiters r   ON r.full_name = d.recruiter
    WHERE c.email = d.email);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'No scored application (or unknown recruiter) for: %', missing;
  END IF;
END $$;

-- Attach each row to the latest AI score of that application.
INSERT INTO score_feedback (ai_score_id, recruiter_id, verdict, recruiter_score, reason_category, comment, source)
SELECT s.id, r.id, d.verdict, d.recruiter_score, d.reason_category, d.comment, 'ui'
FROM demo_feedback d
JOIN candidates c   ON c.email = d.email
JOIN jobs j         ON j.slug = d.job_slug
JOIN applications a ON a.candidate_id = c.id AND a.job_id = j.id
JOIN LATERAL (SELECT id FROM ai_scores WHERE application_id = a.id ORDER BY created_at DESC LIMIT 1) s ON true
JOIN recruiters r   ON r.full_name = d.recruiter
ON CONFLICT (ai_score_id, recruiter_id) DO UPDATE SET
  verdict         = EXCLUDED.verdict,
  recruiter_score = EXCLUDED.recruiter_score,
  reason_category = EXCLUDED.reason_category,
  comment         = EXCLUDED.comment,
  source          = EXCLUDED.source;

-- ---------------------------------------------------------------- pipeline moves
-- Step 1 runs before step 2, so Elena goes screening -> interview -> offer with two history rows.
CREATE TEMP TABLE demo_moves (
  step int, email text, job_slug text, recruiter text, from_stage text, to_stage text
) ON COMMIT DROP;

INSERT INTO demo_moves VALUES
  (1, 'elena.varga@example.com',            'payments-pm',  'Nina Vale',  'screening', 'interview'),
  (1, 'daniel.okonkwo-fraser@example.com',  'payments-pm',  'Nina Vale',  'screening', 'interview'),
  (1, 'catherine.adeyemi-moss@example.com', 'head-of-risk', 'Lea Morgan', 'screening', 'interview'),
  (1, 'ioana.petrescu@example.com',         'aml-analyst',  'Tomas Reid', 'screening', 'interview'),
  (1, 'marta.kowalczyk-reyes@example.com',  'aml-analyst',  'Tomas Reid', 'screening', 'interview'),
  (1, 'eleni.christodoulou@example.com',    'igaming-crm',  'Sam Okafor', 'screening', 'interview'),
  (1, 'mariam.tsiklauri@example.com',       'kyc-junior',   'Tomas Reid', 'screening', 'interview'),
  (1, 'nikolai.stern@example.com',          'aml-analyst',  'Tomas Reid', 'screening', 'rejected'),
  (1, 'sofia.marchetti@example.com',        'payments-pm',  'Nina Vale',  'screening', 'rejected'),
  (1, 'luka.maisuradze@example.com',        'kyc-junior',   'Tomas Reid', 'screening', 'rejected'),
  (2, 'elena.varga@example.com',            'payments-pm',  'Nina Vale',  'interview', 'offer');

-- Move only applications still in from_stage, and write one history row per real move.
-- Run once per step, in order.
WITH m AS (
  SELECT a.id, d.from_stage, d.to_stage, r.id AS recruiter_id
  FROM demo_moves d
  JOIN candidates c   ON c.email = d.email
  JOIN jobs j         ON j.slug = d.job_slug
  JOIN applications a ON a.candidate_id = c.id AND a.job_id = j.id
  JOIN recruiters r   ON r.full_name = d.recruiter
  WHERE d.step = 1
), moved AS (
  UPDATE applications a SET stage = m.to_stage, stage_changed_at = now()
  FROM m WHERE a.id = m.id AND a.stage = m.from_stage
  RETURNING a.id, m.from_stage, m.to_stage, m.recruiter_id
)
INSERT INTO stage_history (application_id, from_stage, to_stage, changed_by)
SELECT id, from_stage, to_stage, recruiter_id FROM moved;

WITH m AS (
  SELECT a.id, d.from_stage, d.to_stage, r.id AS recruiter_id
  FROM demo_moves d
  JOIN candidates c   ON c.email = d.email
  JOIN jobs j         ON j.slug = d.job_slug
  JOIN applications a ON a.candidate_id = c.id AND a.job_id = j.id
  JOIN recruiters r   ON r.full_name = d.recruiter
  WHERE d.step = 2
), moved AS (
  UPDATE applications a SET stage = m.to_stage, stage_changed_at = now()
  FROM m WHERE a.id = m.id AND a.stage = m.from_stage
  RETURNING a.id, m.from_stage, m.to_stage, m.recruiter_id
)
INSERT INTO stage_history (application_id, from_stage, to_stage, changed_by)
SELECT id, from_stage, to_stage, recruiter_id FROM moved;

-- ---------------------------------------------------------------- summary
SELECT verdict, count(*) AS feedback_rows FROM score_feedback GROUP BY verdict ORDER BY verdict;
SELECT stage, count(*) AS applications FROM applications GROUP BY stage ORDER BY stage;
SELECT job_title, prompt_version, feedback_count, agreement_pct, avg_score_gap
FROM v_ai_agreement ORDER BY job_title NULLS FIRST;

COMMIT;
