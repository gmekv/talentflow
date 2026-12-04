// Talks to the TalentFlow API. Every address is relative (/api/...), so the same files work
// on any host. `fetchFn` is passed in so tests can hand over a fake instead of the network.
// Every call returns { status, body } and never throws.

export function createApi(fetchFn = (...args) => fetch(...args)) {
  async function request(method, path, payload) {
    let res;
    try {
      res = await fetchFn(path, {
        method,
        headers: payload ? { 'Content-Type': 'application/json' } : {},
        body: payload ? JSON.stringify(payload) : undefined,
        credentials: 'same-origin', // sends the recruiter login along with /api/recruiter calls
      });
    } catch {
      return { status: 0, body: { ok: false, errors: ['Network error. Check your connection and try again.'] } };
    }
    let body;
    try { body = await res.json(); } catch { body = { ok: false, errors: [`Unexpected response (HTTP ${res.status})`] }; }
    return { status: res.status, body };
  }

  const q = encodeURIComponent;
  return {
    // public
    publicJobs: () => request('GET', '/api/public/jobs'),
    apply: (application) => request('POST', '/api/public/applications', application),
    // recruiter (behind the login)
    jobs: () => request('GET', '/api/recruiter/jobs'),
    recruiters: () => request('GET', '/api/recruiter/recruiters'),
    pipeline: (jobId) => request('GET', `/api/recruiter/pipeline?job_id=${q(jobId)}`),
    application: (id) => request('GET', `/api/recruiter/application?id=${q(id)}`),
    feedback: (body) => request('POST', '/api/recruiter/feedback', body),
    stage: (body) => request('POST', '/api/recruiter/stage', body),
    metrics: () => request('GET', '/api/recruiter/metrics'),
  };
}

// Pulls the first error message out of a failed answer.
export function firstError(res, fallback = 'Something went wrong') {
  return res?.body?.errors?.[0] ?? fallback;
}
