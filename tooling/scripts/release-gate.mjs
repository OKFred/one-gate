const jobs = ['secrets', 'frontend', 'backend', 'containers', 'postgresql'];
const allowedSkips = new Map([
  ['docs', ['frontend', 'backend', 'containers', 'postgresql']],
  ['frontend', ['backend', 'postgresql']],
  ['backend', ['frontend']],
]);

export function checkGate(event, scope, results) {
  const skipped = event === 'pull_request' ? (allowedSkips.get(scope) ?? []) : [];
  const errors = [];
  for (const job of jobs) {
    const expected = skipped.includes(job) ? 'skipped' : 'success';
    if (results[job] !== expected) errors.push(job + ' expected ' + expected);
  }
  if (errors.length) throw new Error('Release gate blocked. ' + errors.join(', '));
}

if (import.meta.main) {
  const { GITHUB_EVENT_NAME, SCOPE, SECRETS, FRONTEND, BACKEND, CONTAINERS, POSTGRESQL } =
    process.env;
  checkGate(GITHUB_EVENT_NAME, SCOPE, {
    secrets: SECRETS,
    frontend: FRONTEND,
    backend: BACKEND,
    containers: CONTAINERS,
    postgresql: POSTGRESQL,
  });
  console.log('All expected checks passed.');
}
