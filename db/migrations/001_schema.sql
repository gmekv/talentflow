BEGIN;

CREATE TABLE recruiters (
  id         serial PRIMARY KEY,
  full_name  text NOT NULL,
  email      text NOT NULL UNIQUE CHECK (email = lower(email)),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id           serial PRIMARY KEY,
  slug         text NOT NULL UNIQUE,
  title        text NOT NULL,
  department   text NOT NULL,
  location     text NOT NULL,
  seniority    text NOT NULL CHECK (seniority IN ('junior', 'mid', 'senior', 'lead')),
  description  text NOT NULL,
  must_have    text[] NOT NULL DEFAULT '{}',
  nice_to_have text[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'on_hold', 'closed')),
  recruiter_id int REFERENCES recruiters(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE candidates (
  id           serial PRIMARY KEY,
  email        text NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name    text NOT NULL,
  phone        text,
  linkedin_url text,
  location     text,
  source       text NOT NULL DEFAULT 'careers_page',
  consent_at   timestamptz NOT NULL,          -- GDPR: when they agreed to processing
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE applications (
  id               serial PRIMARY KEY,
  candidate_id     int NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id           int NOT NULL REFERENCES jobs(id),
  cv_text          text NOT NULL,
  cv_hash          text NOT NULL,              -- sha256 of cv_text: detects resubmission of the same CV
  stage            text NOT NULL DEFAULT 'applied'
                   CHECK (stage IN ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected')),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, job_id)                -- one application per candidate per job
);

-- Rules distilled from recruiter feedback, approved by a human before use
CREATE TABLE job_guidelines (
  id                    serial PRIMARY KEY,
  job_id                int NOT NULL REFERENCES jobs(id),
  version               int NOT NULL,
  guidance              text NOT NULL,                      -- short rules, one per line
  based_on_feedback_ids int[] NOT NULL DEFAULT '{}',        -- which feedback rows they came from
  status                text NOT NULL DEFAULT 'proposed'
                        CHECK (status IN ('proposed', 'approved', 'retired')),
  approved_by           int REFERENCES recruiters(id),
  approved_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, version),
  CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE ai_scores (
  id             serial PRIMARY KEY,
  application_id int NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  score          int NOT NULL CHECK (score BETWEEN 1 AND 10),
  recommendation text NOT NULL CHECK (recommendation IN ('advance', 'maybe', 'reject')),
  summary        text NOT NULL,
  matched_skills text[] NOT NULL DEFAULT '{}',
  missing_skills text[] NOT NULL DEFAULT '{}',
  concerns       text[] NOT NULL DEFAULT '{}',
  model          text NOT NULL,
  prompt_version text NOT NULL,
  guideline_id   int REFERENCES job_guidelines(id),        -- which approved rules were in the prompt (NULL = none)
  input_tokens   int,
  output_tokens  int,
  latency_ms     int,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, prompt_version)      -- re-running the same prompt is idempotent; a new prompt version adds a row
);

CREATE TABLE score_feedback (
  id              serial PRIMARY KEY,
  ai_score_id     int NOT NULL REFERENCES ai_scores(id) ON DELETE CASCADE,
  recruiter_id    int NOT NULL REFERENCES recruiters(id),
  verdict         text NOT NULL CHECK (verdict IN ('agree', 'disagree')),
  recruiter_score int CHECK (recruiter_score BETWEEN 1 AND 10),
  reason_category text CHECK (reason_category IN
                    ('missed_relevant_experience', 'overrated_skill', 'wrong_seniority',
                     'missing_must_have', 'cv_misread', 'other')),
  comment         text,
  source          text NOT NULL DEFAULT 'ui' CHECK (source IN ('ui', 'mcp')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ai_score_id, recruiter_id),          -- one opinion per recruiter per score; changing your mind = upsert
  CHECK (verdict = 'agree' OR (recruiter_score IS NOT NULL AND reason_category IS NOT NULL))
);

CREATE TABLE stage_history (
  id             serial PRIMARY KEY,
  application_id int NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_stage     text,
  to_stage       text NOT NULL,
  changed_by     int REFERENCES recruiters(id),
  changed_at     timestamptz NOT NULL DEFAULT now()
);

-- Emails to candidates. The AI drafts, a recruiter approves, then it is sent.
CREATE TABLE candidate_messages (
  id             serial PRIMARY KEY,
  application_id int NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('rejection')),
  recruiter_id   int NOT NULL REFERENCES recruiters(id),     -- who rejected and wrote the note
  recruiter_note text NOT NULL CHECK (length(trim(recruiter_note)) >= 10),
  subject        text,
  body           text,
  status         text NOT NULL DEFAULT 'drafting'
                 CHECK (status IN ('drafting', 'draft', 'sent', 'failed')),
  model          text,
  prompt_version text,
  sent_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, kind),               -- one rejection email per application
  CHECK (status NOT IN ('draft', 'sent') OR (subject IS NOT NULL AND body IS NOT NULL))
);

CREATE TABLE workflow_errors (
  id            serial PRIMARY KEY,
  workflow_name text,
  node_name     text,
  message       text,
  execution_url text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON applications (job_id, stage);
CREATE INDEX ON ai_scores (application_id, created_at DESC);
CREATE INDEX ON score_feedback (ai_score_id);
CREATE INDEX ON stage_history (application_id, changed_at DESC);

-- updated_at maintained by the database, so no workflow can forget it
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER candidates_updated_at         BEFORE UPDATE ON candidates         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER applications_updated_at       BEFORE UPDATE ON applications       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER score_feedback_updated_at     BEFORE UPDATE ON score_feedback     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER candidate_messages_updated_at BEFORE UPDATE ON candidate_messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
