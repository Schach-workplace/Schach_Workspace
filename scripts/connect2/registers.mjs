// Connect 2.0 M0 / T001.02 — machine-readable baseline registers.
//
// Parses the planning registers
//   docs/connect-2.0/09_BASELINE_FEATURE_TRACE.md  (330 baseline behaviours)
//   docs/connect-2.0/10_DIAGNOSTIC_ISSUE_TRACE.md  (20 diagnostic findings)
// into docs/connect-2.0/baseline/registers.json and verifies the counts the
// plan states. Output is deterministic (no timestamps); source hashes are taken
// over LF-normalised text so Windows (CRLF) and Linux checkouts agree.
//
// Usage (from the repository root):
//   node scripts/connect2/registers.mjs           # verify sources + committed JSON is current
//   node scripts/connect2/registers.mjs --write   # regenerate registers.json
//   node --test scripts/connect2/                 # run the self-check tests
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FEATURE_TRACE = 'docs/connect-2.0/09_BASELINE_FEATURE_TRACE.md';
export const ISSUE_TRACE = 'docs/connect-2.0/10_DIAGNOSTIC_ISSUE_TRACE.md';
export const OUTPUT = 'docs/connect-2.0/baseline/registers.json';
export const BASELINE_SHA = '813e1f19fa111ee273ca4804cc9814237e4b243b';
export const EXPECTED = Object.freeze({ behaviours: 330, findings: 20, confirmed: 12, risks: 6, improvements: 2 });

const FEATURE_COLUMNS = ['id', 'feature', 'sourceStatus', 'baselineRuntime', 'frontendRef', 'backendRef', 'dataDependency', 'issue', 'disposition', 'tasks', 'newTest'];
const FINDING_COLUMNS = ['id', 'severity', 'module', 'issue', 'tasks', 'status'];
const DETAIL_FIELDS = {
  'Evidence': 'evidence',
  'Root cause': 'rootCause',
  'Impact': 'impact',
  'Affected files': 'affectedFiles',
  'Diagnostic recommendation': 'recommendation',
  'Plan tasks': 'planTasks',
};

export function normalise(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function cells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) throw new Error(`not a table row: ${line}`);
  return trimmed.slice(1, -1).split('|').map((cell) => cell.trim());
}

function links(cell) {
  return [...cell.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ id: m[1], href: m[2] }));
}

function taskIds(cell) {
  return links(cell).map((l) => l.id).filter((id) => /^T\d{3}$/.test(id));
}

function blankToNull(cell) {
  return cell === '' || cell === '—' ? null : cell;
}

export function parseFeatureTrace(source) {
  const text = normalise(source);
  const items = [];
  const areas = [];
  const declaredStatus = {};
  let area = null;
  let inStatusTable = false;
  for (const line of text.split('\n')) {
    const heading = /^## (.+?) \((\d+)\)\s*$/.exec(line);
    if (heading) {
      area = { name: heading[1], declared: Number(heading[2]), parsed: 0 };
      areas.push(area);
      inStatusTable = false;
      continue;
    }
    if (/^## Baseline status distribution/.test(line)) {
      inStatusTable = true;
      continue;
    }
    if (inStatusTable && /^\| [A-Z][a-z]/.test(line) && !line.startsWith('| Source status')) {
      const [status, count] = cells(line);
      declaredStatus[status] = Number(count);
      continue;
    }
    if (!/^\| F\d{3} \|/.test(line)) continue;
    if (!area) throw new Error(`behaviour row before any area heading: ${line}`);
    const row = cells(line);
    if (row.length !== FEATURE_COLUMNS.length) throw new Error(`expected ${FEATURE_COLUMNS.length} columns, got ${row.length}: ${line}`);
    const raw = Object.fromEntries(FEATURE_COLUMNS.map((c, i) => [c, row[i]]));
    area.parsed += 1;
    items.push({
      id: raw.id,
      area: area.name,
      feature: raw.feature,
      sourceStatus: raw.sourceStatus,
      baselineRuntime: raw.baselineRuntime,
      frontendRefs: raw.frontendRef === '—' ? [] : raw.frontendRef.split(' · ').map((s) => s.trim()).filter(Boolean),
      backendRefs: links(raw.backendRef).map((l) => l.id),
      backendRefRaw: links(raw.backendRef).length ? null : blankToNull(raw.backendRef),
      dataDependencies: raw.dataDependency === '—' ? [] : raw.dataDependency.split(',').map((s) => s.trim()).filter(Boolean),
      issue: blankToNull(raw.issue),
      disposition: raw.disposition,
      tasks: taskIds(raw.tasks),
      newTest: raw.newTest,
    });
  }
  return { items, areas, declaredStatus };
}

export function parseIssueTrace(source) {
  const text = normalise(source);
  const lines = text.split('\n');
  const summary = [];
  const details = {};
  let current = null;
  let intro = null;
  for (const line of lines) {
    if (intro === null && /confirmed observations/.test(line)) intro = line.trim();
    if (/^\| [CRI]\d{2} \|/.test(line)) {
      const row = cells(line);
      if (row.length !== FINDING_COLUMNS.length) throw new Error(`expected ${FINDING_COLUMNS.length} columns, got ${row.length}: ${line}`);
      const raw = Object.fromEntries(FINDING_COLUMNS.map((c, i) => [c, row[i]]));
      summary.push({ id: raw.id, severity: raw.severity, module: raw.module, issue: raw.issue, tasks: taskIds(raw.tasks), status: raw.status });
      continue;
    }
    const heading = /^## ([CRI]\d{2}) — (.+?)\s*$/.exec(line);
    if (heading) {
      current = { id: heading[1], title: heading[2] };
      details[current.id] = current;
      continue;
    }
    if (!current) continue;
    const meta = /^\*\*Severity:\*\* (\S+) · \*\*Module:\*\* (.+?) · \*\*State:\*\* (.+?)\s*$/.exec(line);
    if (meta) {
      Object.assign(current, { severity: meta[1], module: meta[2], state: meta[3] });
      continue;
    }
    const field = /^- ([A-Za-z ]+): (.*)$/.exec(line);
    if (field && DETAIL_FIELDS[field[1]]) {
      const key = DETAIL_FIELDS[field[1]];
      if (key === 'affectedFiles') current[key] = [...field[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      else if (key === 'planTasks') current[key] = taskIds(field[2]);
      else current[key] = field[2].trim();
    }
  }
  const kind = { C: 'confirmed', R: 'risk', I: 'improvement' };
  const items = summary.map((s) => {
    const d = details[s.id] || {};
    return {
      id: s.id,
      type: kind[s.id[0]],
      severity: s.severity,
      module: s.module,
      issue: s.issue,
      status: s.status,
      tasks: s.tasks,
      detail: d.title
        ? {
            title: d.title,
            severity: d.severity ?? null,
            module: d.module ?? null,
            state: d.state ?? null,
            evidence: d.evidence ?? null,
            rootCause: d.rootCause ?? null,
            impact: d.impact ?? null,
            affectedFiles: d.affectedFiles ?? [],
            recommendation: d.recommendation ?? null,
            planTasks: d.planTasks ?? [],
          }
        : null,
    };
  });
  return { items, intro, detailIds: Object.keys(details) };
}

function countBy(items, key) {
  const out = {};
  for (const item of items) out[item[key]] = (out[item[key]] || 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export function buildRegisters(featureSource, issueSource) {
  const features = parseFeatureTrace(featureSource);
  const issues = parseIssueTrace(issueSource);
  return {
    schemaVersion: 1,
    description: 'Connect 2.0 baseline registers imported from the planning trace (T001.02). Planning associations only; not test evidence.',
    baseline: { sourceSha: BASELINE_SHA, sourceBranch: 'mobile-uiux-transformation' },
    sources: {
      behaviours: { path: FEATURE_TRACE, sha256Lf: sha256(normalise(featureSource)) },
      findings: { path: ISSUE_TRACE, sha256Lf: sha256(normalise(issueSource)) },
    },
    behaviours: {
      count: features.items.length,
      byArea: Object.fromEntries(features.areas.map((a) => [a.name, a.parsed])),
      bySourceStatus: countBy(features.items, 'sourceStatus'),
      byBaselineRuntime: countBy(features.items, 'baselineRuntime'),
      byDisposition: countBy(features.items, 'disposition'),
      items: features.items,
    },
    findings: {
      count: issues.items.length,
      byType: countBy(issues.items, 'type'),
      bySeverity: countBy(issues.items, 'severity'),
      items: issues.items,
    },
  };
}

// Returns a list of human-readable problems; empty means the registers match the plan.
export function verifyRegisters(featureSource, issueSource) {
  const problems = [];
  const features = parseFeatureTrace(featureSource);
  const issues = parseIssueTrace(issueSource);
  const ids = features.items.map((i) => i.id);
  if (ids.length !== EXPECTED.behaviours) problems.push(`expected ${EXPECTED.behaviours} behaviours, parsed ${ids.length}`);
  ids.forEach((id, index) => {
    const want = `F${String(index + 1).padStart(3, '0')}`;
    if (id !== want) problems.push(`behaviour IDs not contiguous: position ${index + 1} is ${id}, expected ${want}`);
  });
  for (const area of features.areas) {
    if (area.declared !== area.parsed) problems.push(`area ${area.name}: heading declares ${area.declared}, parsed ${area.parsed}`);
  }
  const declaredTotal = Object.values(features.declaredStatus).reduce((a, b) => a + b, 0);
  if (declaredTotal !== EXPECTED.behaviours) problems.push(`status distribution table sums to ${declaredTotal}`);
  const parsedStatus = countBy(features.items, 'sourceStatus');
  for (const [status, count] of Object.entries(features.declaredStatus)) {
    if (parsedStatus[status] !== count) problems.push(`status ${status}: table says ${count}, rows have ${parsedStatus[status] ?? 0}`);
  }
  for (const status of Object.keys(parsedStatus)) {
    if (!(status in features.declaredStatus)) problems.push(`status ${status} appears in rows but not in the distribution table`);
  }
  for (const item of features.items) {
    if (item.tasks.length === 0) problems.push(`${item.id} has no related task`);
    if (item.newTest !== 'Not run') problems.push(`${item.id} new-test status is ${item.newTest}; plan baseline must be Not run`);
  }
  const findings = issues.items;
  if (findings.length !== EXPECTED.findings) problems.push(`expected ${EXPECTED.findings} findings, parsed ${findings.length}`);
  const byType = countBy(findings, 'type');
  if ((byType.confirmed ?? 0) !== EXPECTED.confirmed) problems.push(`expected ${EXPECTED.confirmed} confirmed observations, parsed ${byType.confirmed ?? 0}`);
  if ((byType.risk ?? 0) !== EXPECTED.risks) problems.push(`expected ${EXPECTED.risks} inferred risks, parsed ${byType.risk ?? 0}`);
  if ((byType.improvement ?? 0) !== EXPECTED.improvements) problems.push(`expected ${EXPECTED.improvements} improvements, parsed ${byType.improvement ?? 0}`);
  if (new Set(findings.map((f) => f.id)).size !== findings.length) problems.push('duplicate finding IDs');
  for (const f of findings) {
    if (!f.detail) {
      problems.push(`${f.id} has no detail section`);
      continue;
    }
    if (f.detail.severity !== f.severity) problems.push(`${f.id} severity differs: summary ${f.severity}, detail ${f.detail.severity}`);
    if (f.detail.module !== f.module) problems.push(`${f.id} module differs: summary ${f.module}, detail ${f.detail.module}`);
    if (f.detail.title !== f.issue) problems.push(`${f.id} title differs: summary "${f.issue}", detail "${f.detail.title}"`);
    if (f.detail.planTasks.join(',') !== f.tasks.join(',')) problems.push(`${f.id} tasks differ: summary ${f.tasks}, detail ${f.detail.planTasks}`);
    if (f.tasks.length === 0) problems.push(`${f.id} has no plan task`);
  }
  for (const id of issues.detailIds) {
    if (!findings.some((f) => f.id === id)) problems.push(`detail section ${id} is missing from the summary table`);
  }
  return problems;
}

export function serialise(registers) {
  return JSON.stringify(registers, null, 2) + '\n';
}

function readSource(path) {
  return readFileSync(resolve(REPO_ROOT, path), 'utf8');
}

function main(argv) {
  const featureSource = readSource(FEATURE_TRACE);
  const issueSource = readSource(ISSUE_TRACE);
  const problems = verifyRegisters(featureSource, issueSource);
  if (problems.length) {
    console.error(`Register verification failed (${problems.length} problem(s)):`);
    for (const p of problems) console.error(`- ${p}`);
    return 1;
  }
  const expected = serialise(buildRegisters(featureSource, issueSource));
  const outPath = resolve(REPO_ROOT, OUTPUT);
  if (argv.includes('--write')) {
    writeFileSync(outPath, expected, 'utf8');
    console.log(`Wrote ${OUTPUT}: ${EXPECTED.behaviours} behaviours, ${EXPECTED.findings} findings.`);
    return 0;
  }
  let committed = '';
  try {
    committed = normalise(readFileSync(outPath, 'utf8'));
  } catch {
    console.error(`${OUTPUT} is missing; run with --write.`);
    return 1;
  }
  if (committed !== expected) {
    console.error(`${OUTPUT} is stale relative to the Markdown registers; run with --write.`);
    return 1;
  }
  console.log(`Registers verified: ${EXPECTED.behaviours} behaviours, ${EXPECTED.findings} findings; ${OUTPUT} is current.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
