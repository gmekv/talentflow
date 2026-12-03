BEGIN;

-- One row per application with its latest AI score and latest feedback
CREATE VIEW v_pipeline AS
SELECT
  a.id                                    AS application_id,
  a.job_id,
  j.title                                 AS job_title,
  c.id                                    AS candidate_id,
  c.full_name,
  c.email,
  c.location,
  a.stage,
  a.created_at                            AS applied_at,
  a.stage_changed_at,
  (now()::date - a.stage_changed_at::date) AS days_in_stage,
  s.id                                    AS ai_score_id,
  s.score                                 AS ai_score,
  s.recommendation,
  s.summary                               AS ai_summary,
  s.prompt_version,
  f.verdict                               AS feedback_verdict,
  f.recruiter_score
FROM applications a
JOIN candidates c ON c.id = a.candidate_id
JOIN jobs j       ON j.id = a.job_id
LEFT JOIN LATERAL (
  SELECT * FROM ai_scores s WHERE s.application_id = a.id
  ORDER BY s.created_at DESC LIMIT 1
) s ON true
LEFT JOIN LATERAL (
  SELECT * FROM score_feedback f WHERE f.ai_score_id = s.id
  ORDER BY f.updated_at DESC LIMIT 1
) f ON true;

-- How often recruiters agree with the AI, per job and prompt version, plus an overall row per prompt version
CREATE VIEW v_ai_agreement AS
SELECT
  j.title                                                            AS job_title,      -- NULL = all jobs
  s.prompt_version,
  count(*)                                                           AS feedback_count,
  count(*) FILTER (WHERE f.verdict = 'agree')                        AS agreed,
  round(100.0 * count(*) FILTER (WHERE f.verdict = 'agree') / count(*), 1) AS agreement_pct,
  round(avg(abs(coalesce(f.recruiter_score, s.score) - s.score)), 2) AS avg_score_gap
FROM score_feedback f
JOIN ai_scores s    ON s.id = f.ai_score_id
JOIN applications a ON a.id = s.application_id
JOIN jobs j         ON j.id = a.job_id
GROUP BY GROUPING SETS ((j.title, s.prompt_version), (s.prompt_version));

-- Why recruiters disagree
CREATE VIEW v_disagreement_reasons AS
SELECT s.prompt_version, f.reason_category, count(*) AS n
FROM score_feedback f
JOIN ai_scores s ON s.id = f.ai_score_id
WHERE f.verdict = 'disagree'
GROUP BY s.prompt_version, f.reason_category;

-- Candidates waiting too long (non-final stages, more than 5 days)
CREATE VIEW v_stuck AS
SELECT * FROM v_pipeline
WHERE stage IN ('applied', 'screening', 'interview', 'offer')
  AND days_in_stage > 5;

COMMIT;
