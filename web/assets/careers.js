// Public careers page: job list, job detail and the apply form.
// Pages are picked by the part of the address after # ("hash routing"):
//   #/                 -> list of open jobs
//   #/jobs/kyc-junior  -> one job and its apply form
// Decisions live in logic.js; this file only draws the page and wires up clicks.

import { el, show, messageBox } from './dom.js';
import { createApi } from './api.js';
import { parseCareersRoute, buildApplication, describeApplyResult, cvCounter, excerpt } from './logic.js';

const api = createApi();
const app = document.getElementById('app');
let jobsCache = null;  // the job list is loaded once per visit
let renderToken = 0;   // stops a slow, older page load from drawing over a newer one

async function loadJobs() {
  if (jobsCache) return jobsCache;
  const res = await api.publicJobs();
  if (res.status !== 200 || !res.body?.ok) throw new Error(res.body?.errors?.[0] ?? 'Could not load jobs');
  jobsCache = res.body.jobs ?? [];
  return jobsCache;
}

async function render() {
  const token = ++renderToken;
  const route = parseCareersRoute(location.hash);
  try {
    const jobs = await loadJobs();
    if (token !== renderToken) return;
    if (route.page === 'job') {
      const job = jobs.find((j) => j.slug === route.slug);
      show(app, job ? jobPage(job) : notFound());
      document.title = job ? `${job.title} · TalentFlow` : 'Careers · TalentFlow';
    } else {
      show(app, listPage(jobs));
      document.title = 'Careers · TalentFlow';
    }
  } catch (e) {
    if (token === renderToken) show(app, messageBox('error', 'Jobs could not be loaded', [e.message]));
  }
  window.scrollTo(0, 0);
}

// ---------- views ----------

function meta(job) {
  return el('p', { class: 'meta' },
    [job.department, job.location, job.seniority].filter(Boolean).map((t) => el('span', { class: 'chip' }, t)));
}

function listPage(jobs) {
  return [
    el('section', { class: 'hero' },
      el('h1', {}, 'Build what moves money and play'),
      el('p', { class: 'lead' },
        'We hire for fintech and gaming teams across Europe. Find a role, paste your CV, and a recruiter will get back to you.')),
    el('h2', { class: 'section-title' }, `Open roles (${jobs.length})`),
    jobs.length
      ? el('div', { class: 'grid' }, jobs.map((job) =>
          el('a', { class: 'card card-link', href: `#/jobs/${encodeURIComponent(job.slug)}` },
            el('h3', {}, job.title),
            meta(job),
            el('p', { class: 'muted' }, excerpt(job.description)),
            el('span', { class: 'card-cta' }, 'View role →'))))
      : el('p', { class: 'muted' }, 'No open roles right now. Check back soon.'),
  ];
}

function notFound() {
  return [messageBox('info', 'This role is not open', ['It may have been filled.']),
          el('p', {}, el('a', { href: '#/' }, '← All open roles'))];
}

function jobPage(job) {
  return el('article', { class: 'job' },
    el('p', {}, el('a', { href: '#/' }, '← All open roles')),
    el('h1', {}, job.title),
    meta(job),
    el('div', { class: 'job-body' },
      el('section', {},
        el('p', { class: 'prewrap' }, job.description),
        el('h2', {}, 'You must have'),
        el('ul', { class: 'ticks' }, (job.must_have ?? []).map((s) => el('li', {}, s))),
        job.nice_to_have?.length ? [
          el('h2', {}, 'Nice to have'),
          el('ul', { class: 'plus' }, job.nice_to_have.map((s) => el('li', {}, s))),
        ] : null),
      applyForm(job)));
}

function field(label, input, hint) {
  return el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input,
    hint ? el('span', { class: 'hint' }, hint) : null);
}

function applyForm(job) {
  const result = el('div', { 'aria-live': 'polite' });
  const counter = el('span', { class: 'hint' }, cvCounter(0).text);
  const cv = el('textarea', { name: 'cv_text', rows: 14, required: true, minlength: 200, maxlength: 20000,
    placeholder: 'Paste the text of your CV here: experience, skills, languages, education.',
    oninput: () => {
      const c = cvCounter(cv.value.trim().length);
      counter.textContent = c.text;
      counter.classList.toggle('hint-bad', !c.ok);
    } });
  const button = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Send application');

  const form = el('form', { class: 'card apply', novalidate: false, onsubmit: onSubmit },
    el('h2', {}, 'Apply for this role'),
    field('Full name *', el('input', { name: 'full_name', required: true, minlength: 2, maxlength: 120, autocomplete: 'name' })),
    field('Email *', el('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' })),
    el('div', { class: 'two' },
      field('Phone', el('input', { name: 'phone', type: 'tel', autocomplete: 'tel', placeholder: '+44 20 7946 0000' })),
      field('Location', el('input', { name: 'location', maxlength: 120, placeholder: 'City, country' }))),
    field('LinkedIn URL', el('input', { name: 'linkedin_url', type: 'url', pattern: 'https://.*',
      placeholder: 'https://www.linkedin.com/in/…' })),
    field('Your CV *', cv),
    counter,
    // Honeypot: hidden from people, but simple bots fill every field. The API rejects it if filled.
    el('div', { class: 'hp', 'aria-hidden': 'true' },
      el('label', {}, 'Website', el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' }))),
    el('label', { class: 'consent' },
      el('input', { type: 'checkbox', name: 'consent', required: true }),
      el('span', {}, 'I agree that TalentFlow stores my application. ',
        el('strong', {}, 'We use AI to help our recruiters review applications. A human makes every decision.'))),
    button,
    result);

  async function onSubmit(event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    button.disabled = true;
    button.textContent = 'Sending…';
    const body = buildApplication(Object.fromEntries(new FormData(form)), job.slug);
    const res = await api.apply(body);
    const outcome = describeApplyResult(res.status, res.body);
    if (outcome.kind === 'success' || outcome.kind === 'info') {
      form.replaceWith(el('div', { class: 'card apply' }, messageBox(outcome.kind, outcome.title, [outcome.message]),
        el('p', {}, el('a', { href: '#/' }, '← See other roles'))));
      return;
    }
    show(result, messageBox('error', outcome.title, outcome.errors));
    button.disabled = false;
    button.textContent = 'Send application';
  }

  return form;
}

window.addEventListener('hashchange', render);
render();
