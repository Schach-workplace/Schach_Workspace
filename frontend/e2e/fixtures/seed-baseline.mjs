// Public fictional fixture, provisioned only against its disposable Docker container.
import { execFileSync } from 'node:child_process';
import { assertDemoSession } from '../../../scripts/mobile-e2e/guard.mjs';
import { signIn } from '../../../scripts/mobile-e2e/seed/client.mjs';

const target = process.env.QA_BASE_URL;
const pilot = process.env.QA_SSR_PILOT === '1' && target === 'http://127.0.0.1:18127';
if (!pilot && !/^http:\/\/127\.0\.0\.1:1811[0-9]$/.test(target ?? '')) {
  throw new Error('Set QA_BASE_URL to the loopback origin of an owned disposable fixture.');
}
const port = new URL(target).port;
const container = pilot ? 'schach-next-ssr-api' : `schach-next-baseline-${port}`;
const inspect = (...args) => execFileSync('docker', [...args, container], { encoding: 'utf8' }).trim();
const fixture = JSON.parse(inspect('inspect', '--format', '{{json .}}'));
if (process.env.QA_SSR_PILOT === '1' && !fixture.Config.Env.includes('WORKSPACE_PAGE_SESSIONS=true')) {
  throw new Error('SSR fixtures must have page sessions enabled.');
}
const ownsFixture = pilot ? fixture.Config.Env.includes('WORKSPACE_PAGE_SESSIONS=true')
  : fixture.Config.Labels?.['schach.fixture'] === 'nextjs-bun-t00';
if (!fixture.State.Running || !ownsFixture ||
    fixture.HostConfig.PortBindings['8080/tcp']?.[0]?.HostPort !== port ||
    fixture.HostConfig.PortBindings['8080/tcp']?.[0]?.HostIp !== '127.0.0.1' ||
    !Object.hasOwn(fixture.HostConfig.Tmpfs ?? {}, '/qa')) {
  throw new Error('QA target must be the running disposable fixture container.');
}
const founder = await signIn(target, 'founder@schach.demo', 'SchachDemo!2026');
assertDemoSession(founder);
const primary = '/companies/c-schach';
const secondary = '/companies/c-meridian';
const bootstrap = await founder.get(`${primary}/bootstrap`);
const existing = new Set(bootstrap.people.map((p) => p.email));
const baseName = (n) => String(n).padStart(3, '0');
const people = [
  {
    email: 'viewer@workspace-qa.invalid',
    name: 'QA Audit Viewer',
    role: 'viewer',
    capacityHours: 40,
  },
];
for (let n = 1; n <= 182; n++) {
  people.push({
    email: `worker-${baseName(n)}@workspace-qa.invalid`,
    name: n === 182 ? 'ZZ QA Final Capacity' : `QA Worker ${baseName(n)}`,
    role: 'member',
    departmentId: n % 2 === 0 ? 'd-eng' : 'd-sales',
    capacityHours: n === 1 ? 0 : n === 182 ? 1 : 40,
  });
}
for (const person of people) {
  if (!existing.has(person.email)) {
    await founder.post(`${primary}/people`, { ...person, password: 'FictionalQABaseline!26' });
  }
}
const { people: roster } = await founder.get(`${primary}/bootstrap`);
const active = roster.filter((p) => p.active).length;
if (active !== 200) throw new Error(`Expected exactly 200 active fixture people, found ${active}.`);
const owner = roster.find((p) => p.name === 'ZZ QA Final Capacity');
const now = new Date(Date.now() + 330 * 60_000);
const day = (delta) => new Date(now.getTime() + delta * 86_400_000).toISOString().slice(0, 10);
const task = (scope, key, fields) =>
  founder.post(`${scope}/tasks`, {
    title: `QA baseline ${key}`,
    retryKey: `nextjs-bun-baseline-${key}`,
    status: 'todo',
    priority: 'medium',
    dueDate: day(0),
    startDate: day(0),
    ...fields,
  });
const blocker = await task(primary, 'blocked prerequisite', {
  ownerId: 'u-member',
  departmentId: 'd-eng',
});
const { task: blockerDetail } = await founder.get(`${primary}/tasks/${blocker.id}`);
if (blockerDetail.status !== 'blocked') {
  await founder.patch(`${primary}/tasks/${blocker.id}`, {
    version: blockerDetail.version,
    status: 'blocked',
    blockerReason: 'Waiting for fictional material.',
  });
}
await task(primary, 'primary sentinel', {
  ownerId: owner.id,
  departmentId: 'd-eng',
  dependencies: [blocker.id],
  estimatedHours: 8,
});
for (const person of roster.filter(
  (p) => p.active && !['viewer', 'finance'].includes(p.role) && p.id !== owner.id,
)) {
  await task(primary, `capacity ${person.email}`, {
    ownerId: person.id,
    departmentId: person.departmentId || 'd-eng',
    estimatedHours: 2,
  });
}
await task(primary, 'timed deadline', {
  ownerId: 'u-member',
  departmentId: 'd-eng',
  deadlineMode: 'timed',
  dueAt: `${day(0)}T16:00:00+05:30`,
  dueTimezone: 'Asia/Kolkata',
});
await task(secondary, 'secondary sentinel', {
  ownerId: 'u-meridian',
  departmentId: 'd-projects',
});
console.log(`T00 seed ready, ${active} active people in c-schach on ${day(0)}.`);
