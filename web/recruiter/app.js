// Recruiter app (behind the recruiter login). Pages, picked by the part after #:
//   #/jobs              -> all jobs with counts
//   #/jobs/5            -> pipeline of job 5, one column per stage
//   #/applications/2    -> one candidate: CV, AI assessment, feedback, stage
//   #/insights          -> AI-recruiter agreement, disagreement reasons, stages, LLM cost
// Decisions live in /assets/logic.js; this file only draws and wires up clicks.

import { el, show, messageBox } from '/assets/dom.js';
import { createApi, firstError } from '/assets/api.js';
import {
  STAGES, REASONS, parseRecruiterRoute, scoreBand, daysLabel, feedbackMark, groupByStage,
  validateFeedbackForm, myFeedback, splitAgreement, reasonBars, stageBars,
  fmtPct, fmtNumber, fmtUsd, safeHttpsUrl, makeRecruiterStore,
} from '/assets/logic.js';

const api = createApi();
const app = document.getElementById('app');
const who = document.getElementById('who');
// Who is using the app. In production this comes from single sign-on (SSO), not a picker.
const store = makeRecruiterStore(globalThis.localStorage);
let jobsCache = null;
let renderToken = 0;

// ---------- start-up and routing ----------

async function setUpPicker() {
  const res = await api.recruiters();
  const list = res.body?.recruiters ?? [];
  who.append(...list.map((r) => el('option', { value: String(r.id) }, r.full_name)));
  const saved = store.get();
  if (saved && list.some((r) => r.id === saved)) who.value = String(saved);
  who.addEventListener('change', () => { store.set(who.value); render(); });
}

async function loadJobs(force = false) {
  if (jobsCache && !force) return jobsCache;
  const res = await api.jobs();
  if (res.status !== 200) throw new Error(firstError(res, 'Could not load jobs'));
  jobsCache = res.body.jobs ?? [];
  return jobsCache;
}

async function render() {
  const token = ++renderToken;
  const route = parseRecruiterRoute(location.hash);
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === (route.page === 'insights' ? 'insights' : 'jobs');
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  try {
    const views = { jobs: jobsView, pipeline: pipelineView, candidate: candidateView, insights: insightsView };
    const content = await views[route.page](route);
    if (token === renderToken) show(app, content);
  } catch (e) {
    if (token === renderToken) show(app, messageBox('error', 'Could not load this page', [e.message]));
  }
}

// ---------- shared bits ----------

function scoreBadge(score, big = false) {
  return el('span', { class: `score score-${scoreBand(score)}${big ? ' score-big' : ''}`,
    title: score == null ? 'Not scored yet' : `AI score ${score} out of 10` }, score ?? '–');
}

function when(iso) {
  return iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function stat(label, value) {
  return el('div', { class: 'stat' }, el('span', { class: 'stat-value' }, value), el('span', { class: 'stat-label' }, label));
}

// ---------- Jobs ----------

async function jobsView() {
  const jobs = await loadJobs(true);
  return [
    el('h1', {}, 'Jobs'),
    el('div', { class: 'grid' }, jobs.map((j) =>
      el('a', { class: 'card card-link', href: `#/jobs/${j.id}` },
        el('div', { class: 'row-between' }, el('h3', {}, j.title), el('span', { class: `chip chip-${j.status}` }, j.status)),
        el('p', { class: 'muted' }, [j.department, j.location].filter(Boolean).join(' · '), j.recruiter ? ` · ${j.recruiter}` : ''),
        el('div', { class: 'stats' },
          stat('applicants', fmtNumber(j.applicants)),
          el('div', { class: 'stat' }, scoreBadge(j.avg_ai_score), el('span', { class: 'stat-label' }, 'avg AI score')),
          stat('feedback', fmtNumber(j.feedback_count)))))),
  ];
}

// ---------- Pipeline ----------

async function pipelineView({ jobId }) {
  const [jobs, res] = await Promise.all([loadJobs(), api.pipeline(jobId)]);
  if (res.status !== 200) throw new Error(firstError(res, 'Could not load the pipeline'));
  const job = jobs.find((j) => j.id === jobId);
  const columns = groupByStage(res.body.applications);
  return [
    el('p', {}, el('a', { href: '#/jobs' }, '← Jobs')),
    el('h1', {}, job?.title ?? `Job ${jobId}`),
    el('p', { class: 'muted' }, 'Best AI score first. ✓ / ✗ = a recruiter agreed / disagreed with the AI.'),
    el('div', { class: 'board' }, columns.map(({ stage, items }) =>
      el('section', { class: 'column' },
        el('h2', { class: 'column-title' }, stage, el('span', { class: 'count' }, items.length)),
        items.length ? items.map(candidateCard) : el('p', { class: 'muted small' }, 'Nobody here')))),
  ];
}

function candidateCard(a) {
  const mark = feedbackMark(a.feedback_verdict);
  return el('a', { class: 'mini card-link', href: `#/applications/${a.application_id}` },
    el('div', { class: 'row-between' },
      el('strong', {}, a.full_name),
      el('span', { class: 'row' },
        mark ? el('span', { class: `mark mark-${a.feedback_verdict}`, title: mark.label, 'aria-label': mark.label }, mark.symbol) : null,
        scoreBadge(a.ai_score))),
    el('p', { class: 'muted small' },
      a.recommendation ? `AI: ${a.recommendation}` : 'AI: scoring…', ' · ', `${daysLabel(a.days_in_stage)} in stage`));
}

// ---------- Candidate ----------

async function candidateView({ applicationId }) {
  const res = await api.application(applicationId);
  if (res.status !== 200) throw new Error(firstError(res, 'Could not load this candidate'));
  const d = res.body;
  const link = safeHttpsUrl(d.candidate.linkedin_url);
  const reload = () => render();
  return [
    el('p', {}, el('a', { href: `#/jobs/${d.job.id}` }, `← ${d.job.title}`)),
    el('div', { class: 'row-between wrap' },
      el('div', {},
        el('h1', {}, d.candidate.full_name),
        el('p', { class: 'muted' },
          [d.candidate.location, d.candidate.email, d.candidate.phone].filter(Boolean).join(' · '),
          link ? [' · ', el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn')] : null)),
      stagePanel(d, reload)),
    el('div', { class: 'split' },
      el('section', { class: 'card' },
        el('h2', {}, 'CV'),
        el('p', { class: 'muted small' }, `Applied ${when(d.application.applied_at)}`),
        el('div', { class: 'cv prewrap' }, d.application.cv_text)),
      el('div', { class: 'stack' },
        aiCard(d.ai_score, reload),
        feedbackPanel(d, reload),
        historyCard(d.stage_history))),
  ];
}

function chips(items, kind) {
  return items?.length ? el('ul', { class: 'chips' }, items.map((s) => el('li', { class: `chip chip-${kind}` }, s)))
                       : el('p', { class: 'muted small' }, 'None');
}

function aiCard(s, reload) {
  if (!s) {
    return el('section', { class: 'card ai' },
      el('p', { class: 'ai-label' }, 'AI suggestion — recruiter decides'),
      el('p', {}, 'Not scored yet. Scoring usually takes under 30 seconds after the application arrives.'),
      el('button', { class: 'btn', onclick: reload }, 'Refresh'));
  }
  return el('section', { class: 'card ai' },
    el('p', { class: 'ai-label' }, 'AI suggestion — recruiter decides'),
    el('div', { class: 'row' }, scoreBadge(s.score, true),
      el('div', {}, el('strong', { class: `rec rec-${s.recommendation}` }, s.recommendation), el('p', { class: 'muted small' }, 'out of 10'))),
    el('p', {}, s.summary),
    el('h3', {}, 'Matched skills'), chips(s.matched_skills, 'good'),
    el('h3', {}, 'Missing must-haves'), chips(s.missing_skills, 'warn'),
    el('h3', {}, 'Concerns'),
    s.concerns?.length ? el('ul', {}, s.concerns.map((c) => el('li', {}, c))) : el('p', { class: 'muted small' }, 'None'),
    el('p', { class: 'muted small' }, `${s.model} · prompt ${s.prompt_version} · ${when(s.created_at)}`));
}

function feedbackPanel(d, reload) {
  const s = d.ai_score;
  const me = store.get();
  const existing = el('div', {},
    el('h3', {}, `All feedback (${d.feedback.length})`),
    d.feedback.length ? el('ul', { class: 'feedback-list' }, d.feedback.map((f) => {
      const mark = feedbackMark(f.verdict);
      return el('li', {},
        el('div', { class: 'row-between' },
          el('strong', {}, f.recruiter_name),
          el('span', { class: `mark mark-${f.verdict}` }, mark?.symbol, ' ', f.verdict,
            f.verdict === 'disagree' && f.recruiter_score ? ` · their score ${f.recruiter_score}` : '')),
        f.reason_category ? el('p', { class: 'small' }, REASONS[f.reason_category] ?? f.reason_category) : null,
        f.comment ? el('p', { class: 'small quote' }, f.comment) : null,
        el('p', { class: 'muted small' }, `on ${f.prompt_version} · ${f.source} · ${when(f.updated_at)}`));
    })) : el('p', { class: 'muted small' }, 'No feedback yet.'));

  if (!s) return el('section', { class: 'card' }, el('h2', {}, 'Your feedback'), el('p', { class: 'muted' }, 'Available once the AI has scored.'), existing);
  if (!me) return el('section', { class: 'card' }, el('h2', {}, 'Your feedback'),
    messageBox('info', 'Choose who you are', ['Use the "You are" menu at the top right.']), existing);

  const mine = myFeedback(d.feedback, me, s.id);
  const result = el('div', { 'aria-live': 'polite' });
  const scoreSelect = el('select', { name: 'recruiter_score' }, el('option', { value: '' }, '–'),
    Array.from({ length: 10 }, (_, i) => el('option', { value: String(i + 1), selected: mine?.recruiter_score === i + 1 }, i + 1)));
  const reasonSelect = el('select', { name: 'reason' }, el('option', { value: '' }, 'Choose a reason…'),
    Object.entries(REASONS).map(([k, label]) => el('option', { value: k, selected: mine?.reason_category === k }, label)));
  const comment = el('textarea', { name: 'comment', rows: 3, maxlength: 2000, value: mine?.comment ?? '',
    placeholder: 'Tell the AI what it missed' });
  const disagreeFields = el('div', { class: 'stack', hidden: mine?.verdict !== 'disagree' },
    el('div', { class: 'two' },
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Your score (1–10)'), scoreSelect),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Reason'), reasonSelect)));
  const commentLabel = el('span', { class: 'field-label' }, mine?.verdict === 'disagree' ? 'Comment *' : 'Comment (optional)');

  const radio = (value, label) => el('label', { class: `toggle toggle-${value}` },
    el('input', { type: 'radio', name: 'verdict', value, checked: mine?.verdict === value,
      onchange: () => {
        disagreeFields.hidden = value !== 'disagree';
        commentLabel.textContent = value === 'disagree' ? 'Comment *' : 'Comment (optional)';
      } }),
    el('span', {}, label));

  const form = el('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const check = validateFeedbackForm({ applicationId: d.application.id, recruiterId: store.get(),
        verdict: fd.get('verdict'), recruiterScore: fd.get('recruiter_score'), reason: fd.get('reason'), comment: fd.get('comment') });
      if (!check.ok) { show(result, messageBox('error', 'Almost there', check.errors)); return; }
      const res = await api.feedback(check.body);
      if (res.status === 200) reload();
      else show(result, messageBox('error', 'Feedback not saved', res.body?.errors ?? []));
    } },
    el('div', { class: 'row' }, radio('agree', '✓ Agree with the AI'), radio('disagree', '✗ Disagree')),
    disagreeFields,
    el('label', { class: 'field' }, commentLabel, comment),
    el('button', { type: 'submit', class: 'btn btn-primary' }, mine ? 'Update my feedback' : 'Save feedback'),
    result);

  return el('section', { class: 'card' }, el('h2', {}, 'Your feedback'),
    mine ? el('p', { class: 'muted small' }, 'You already gave feedback on this score. Saving again replaces it.') : null,
    form, existing);
}

function stagePanel(d, reload) {
  const result = el('span', { class: 'small', 'aria-live': 'polite' });
  const select = el('select', { 'aria-label': 'Stage' },
    STAGES.map((s) => el('option', { value: s, selected: s === d.application.stage }, s)));
  const button = el('button', { class: 'btn', onclick: async () => {
    const me = store.get();
    if (!me) { result.textContent = 'Choose who you are first (top right).'; return; }
    if (select.value === d.application.stage) { result.textContent = 'Already in that stage.'; return; }
    button.disabled = true;
    const res = await api.stage({ application_id: d.application.id, recruiter_id: me, stage: select.value });
    if (res.status === 200) reload();
    else { result.textContent = firstError(res, 'Stage not changed'); button.disabled = false; }
  } }, 'Move');
  return el('div', { class: 'stage-panel' }, el('span', { class: 'field-label' }, 'Stage'), select, button, result);
}

function historyCard(history) {
  return el('section', { class: 'card' }, el('h2', {}, 'Stage history'),
    history.length ? el('ol', { class: 'history' }, history.map((h) =>
      el('li', {}, `${h.from_stage ?? 'new'} → ${h.to_stage}`,
        el('span', { class: 'muted small' }, ` · ${h.changed_by_name ?? 'system'} · ${when(h.changed_at)}`))))
      : el('p', { class: 'muted small' }, 'No changes yet.'));
}

// ---------- Insights ----------

function bars(rows) {
  return rows.length ? el('div', { class: 'bars' }, rows.map((r) =>
    el('div', { class: 'bar-row' },
      el('span', { class: 'bar-label' }, r.label),
      el('span', { class: 'bar-track' }, el('span', { class: 'bar-fill', style: `width:${r.pct}%` })),
      el('span', { class: 'bar-n' }, r.n))))
    : el('p', { class: 'muted small' }, 'No data yet.');
}

async function insightsView() {
  const res = await api.metrics();
  if (res.status !== 200) throw new Error(firstError(res, 'Could not load insights'));
  const m = res.body.metrics;
  const { overall, perJob } = splitAgreement(m.agreement);
  return [
    el('h1', {}, 'Insights'),
    el('p', { class: 'muted' }, 'How often recruiters agree with the AI, and why they don\'t.'),
    el('div', { class: 'tiles' },
      overall.length ? overall.map((o) => el('div', { class: 'tile' },
        el('span', { class: 'tile-value' }, fmtPct(o.agreement_pct)),
        el('span', { class: 'tile-label' }, `agreement · ${o.prompt_version} · ${o.feedback_count} reviews`)))
        : el('div', { class: 'tile' }, el('span', { class: 'tile-value' }, '—'), el('span', { class: 'tile-label' }, 'agreement · no feedback yet')),
      el('div', { class: 'tile' }, el('span', { class: 'tile-value' }, fmtNumber(m.llm.scores)), el('span', { class: 'tile-label' }, 'AI scores')),
      el('div', { class: 'tile' }, el('span', { class: 'tile-value' }, fmtUsd(m.llm.est_cost_usd)),
        el('span', { class: 'tile-label' }, `LLM cost · ${fmtNumber(m.llm.input_tokens)} in / ${fmtNumber(m.llm.output_tokens)} out tokens`)),
      el('div', { class: 'tile' }, el('span', { class: 'tile-value' }, m.llm.avg_latency_ms ? `${(m.llm.avg_latency_ms / 1000).toFixed(1)} s` : '—'),
        el('span', { class: 'tile-label' }, 'average scoring time'))),
    el('div', { class: 'split' },
      el('section', { class: 'card' }, el('h2', {}, 'Agreement per job'),
        perJob.length ? el('table', { class: 'table' },
          el('thead', {}, el('tr', {}, ['Job', 'Prompt', 'Reviews', 'Agree', 'Avg gap'].map((h) => el('th', {}, h)))),
          el('tbody', {}, perJob.map((r) => el('tr', {},
            el('td', {}, r.job_title), el('td', {}, r.prompt_version), el('td', {}, r.feedback_count),
            el('td', {}, fmtPct(r.agreement_pct)), el('td', {}, r.avg_score_gap ?? '—')))))
          : el('p', { class: 'muted small' }, 'No feedback yet.'),
        el('p', { class: 'muted small' }, 'Avg gap = how far the recruiter\'s score was from the AI\'s, on average.')),
      el('div', { class: 'stack' },
        el('section', { class: 'card' }, el('h2', {}, 'Why recruiters disagree'), bars(reasonBars(m.disagreement_reasons))),
        el('section', { class: 'card' }, el('h2', {}, 'Candidates by stage'), bars(stageBars(m.stages))))),
  ];
}

// ---------- go ----------

window.addEventListener('hashchange', render);
setUpPicker().catch(() => { /* the picker stays empty; pages still load */ }).finally(render);
