// TalentFlow UI logic: pure functions only.
// No DOM, no network, no clock, no storage access of its own.
// Same input, same output, so each one can be unit-tested with `node --test`.

export const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];

// Must match the list the feedback API (workflow 35) accepts.
export const REASONS = {
  missed_relevant_experience: 'Missed relevant experience',
  overrated_skill: 'Overrated a skill',
  wrong_seniority: 'Wrong seniority',
  missing_must_have: 'Missing a must-have',
  cv_misread: 'Misread the CV',
  other: 'Other',
};

// ---------- small helpers ----------

export function parseId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2147483648 ? n : null;
}

// "#/jobs/kyc-junior" -> ['jobs', 'kyc-junior']
function hashParts(hash) {
  return String(hash ?? '')
    .replace(/^#\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
}

export function excerpt(text, max = 160) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

// Only ever link to https:// addresses, so a stored value can't become a javascript: link.
export function safeHttpsUrl(u) {
  return typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u) ? u : null;
}

// ---------- routing ----------

export function parseCareersRoute(hash) {
  const [a, b] = hashParts(hash);
  if (a === 'jobs' && b) return { page: 'job', slug: b };
  return { page: 'list' };
}

export function parseRecruiterRoute(hash) {
  const [a, b] = hashParts(hash);
  const id = parseId(b);
  if (a === 'jobs' && id) return { page: 'pipeline', jobId: id };
  if (a === 'applications' && id) return { page: 'candidate', applicationId: id };
  if (a === 'insights') return { page: 'insights' };
  return { page: 'jobs' };
}

// ---------- careers page ----------

// Turns raw form values (strings from FormData) into the body the intake API expects.
export function buildApplication(values, jobSlug) {
  const v = values ?? {};
  const text = (k) => (typeof v[k] === 'string' ? v[k].trim() : '');
  return {
    job_slug: jobSlug,
    full_name: text('full_name'),
    email: text('email'),
    phone: text('phone') || null,
    linkedin_url: text('linkedin_url') || null,
    location: text('location') || null,
    cv_text: text('cv_text'),
    consent: v.consent === 'on' || v.consent === true,
    website: text('website'), // honeypot: real people leave it empty
  };
}

// Turns the intake API's answer into what the page should say.
export function describeApplyResult(status, body) {
  if (status === 202 && body?.ok) {
    return { kind: 'success', title: 'Application received',
      message: 'Thank you. A recruiter will review your application. We use AI to help, but a person makes every decision.' };
  }
  if (status === 200 && body?.duplicate) {
    return { kind: 'info', title: 'You have already applied',
      message: 'We already have your application for this role, so there is nothing more to do.' };
  }
  if (status === 422) {
    return { kind: 'error', title: 'Please check the form', errors: Array.isArray(body?.errors) ? body.errors : [] };
  }
  if (status === 404) {
    return { kind: 'error', title: 'This job is no longer open', errors: [] };
  }
  return { kind: 'error', title: 'Something went wrong', errors: ['Please try again in a minute.'] };
}

export function cvCounter(length, min = 200, max = 20000) {
  if (length < min) return { text: `${length} characters · at least ${min} needed`, ok: false };
  if (length > max) return { text: `${length} characters · at most ${max}`, ok: false };
  return { text: `${length} characters`, ok: true };
}

// ---------- recruiter app ----------

// Colour band for a score. Same bands as the scoring prompt: 7-10 advance, 5-6 maybe, 1-4 reject.
export function scoreBand(score) {
  if (score === null || score === undefined || score === '') return 'none';
  const n = Number(score);
  if (!Number.isFinite(n)) return 'none';
  if (n >= 7) return 'high';
  if (n >= 5) return 'mid';
  return 'low';
}

export function daysLabel(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return 'today';
  return n === 1 ? '1 day' : `${n} days`;
}

export function feedbackMark(verdict) {
  if (verdict === 'agree') return { symbol: '✓', label: 'Recruiter agreed with the AI' };
  if (verdict === 'disagree') return { symbol: '✗', label: 'Recruiter disagreed with the AI' };
  return null;
}

// Puts pipeline rows into one column per stage, in pipeline order. Empty stages are kept.
export function groupByStage(applications) {
  const rows = Array.isArray(applications) ? applications : [];
  return STAGES.map((stage) => ({ stage, items: rows.filter((a) => a?.stage === stage) }));
}

// Checks the feedback form before sending. Returns the API body, or the errors to show.
// The comment is required when disagreeing: it is what the learning loop learns from.
export function validateFeedbackForm({ applicationId, recruiterId, verdict, recruiterScore, reason, comment }) {
  const errors = [];
  if (!parseId(recruiterId)) errors.push('Choose who you are (top right) first.');
  if (verdict !== 'agree' && verdict !== 'disagree') errors.push('Choose Agree or Disagree.');
  const disagree = verdict === 'disagree';
  const score = Number(recruiterScore);
  const note = String(comment ?? '').trim();
  if (disagree) {
    if (!(Number.isInteger(score) && score >= 1 && score <= 10)) errors.push('Give your own score from 1 to 10.');
    if (!(reason in REASONS)) errors.push('Pick a reason.');
    if (!note) errors.push('Tell the AI what it missed.');
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, body: {
    application_id: applicationId,
    recruiter_id: parseId(recruiterId),
    verdict,
    recruiter_score: disagree ? score : null,
    reason_category: disagree ? reason : null,
    comment: note || null,
  } };
}

// The feedback this recruiter already gave on this exact score, if any (to pre-fill the form).
export function myFeedback(feedback, recruiterId, aiScoreId) {
  const me = parseId(recruiterId);
  if (!me || !Array.isArray(feedback)) return null;
  return feedback.find((f) => f?.recruiter_id === me && f?.ai_score_id === aiScoreId) ?? null;
}

// v_ai_agreement has one total row per prompt version (job_title = null) plus one row per job.
export function splitAgreement(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    overall: list.filter((r) => r?.job_title === null),
    perJob: list.filter((r) => r?.job_title !== null)
      .sort((a, b) => String(a.job_title).localeCompare(String(b.job_title)) || String(a.prompt_version).localeCompare(String(b.prompt_version))),
  };
}

// Bar chart rows: each bar's width is relative to the biggest value.
export function toBars(items) {
  const list = (Array.isArray(items) ? items : []).map((i) => ({ label: i.label, n: Number(i.n) || 0 }));
  const max = Math.max(0, ...list.map((i) => i.n));
  return list.map((i) => ({ ...i, pct: max ? Math.round((i.n / max) * 100) : 0 }));
}

// Adds up disagreement reasons across prompt versions and gives them readable labels.
export function reasonBars(rows) {
  const totals = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    const key = r?.reason_category ?? 'other';
    totals[key] = (totals[key] ?? 0) + (Number(r?.n) || 0);
  }
  return toBars(Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => ({ label: REASONS[key] ?? key, n })));
}

export function stageBars(stages) {
  const s = stages ?? {};
  return toBars(STAGES.map((stage) => ({ label: stage, n: s[stage] ?? 0 })));
}

export function fmtPct(v) {
  const n = Number(v);
  return v === null || v === undefined || !Number.isFinite(n) ? '—' : `${Math.round(n)}%`;
}

export function fmtNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US') : '—';
}

export function fmtUsd(v) {
  const n = Number(v);
  return Number.isFinite(n) ? `$${n.toFixed(n < 1 ? 4 : 2)}` : '—';
}

// ---------- "You are" picker ----------

// Remembers which recruiter is using this browser. Storage is passed in (localStorage in the
// browser, a plain object in tests) and every call is wrapped, because private browsing
// modes can throw on storage access.
// In production this would come from single sign-on (SSO), not from a picker.
export function makeRecruiterStore(storage, key = 'talentflow.recruiterId') {
  return {
    get() { try { return parseId(storage?.getItem(key)); } catch { return null; } },
    set(id) {
      try {
        const n = parseId(id);
        if (n) storage?.setItem(key, String(n)); else storage?.removeItem(key);
      } catch { /* storage unavailable: the choice just won't be remembered */ }
    },
  };
}
