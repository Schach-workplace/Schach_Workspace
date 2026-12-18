// Self-check for the Connect 2.0 register importer (T001.02).
// Run from the repository root: node --test scripts/connect2/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  EXPECTED,
  FEATURE_TRACE,
  ISSUE_TRACE,
  OUTPUT,
  REPO_ROOT,
  buildRegisters,
  normalise,
  parseFeatureTrace,
  parseIssueTrace,
  serialise,
  verifyRegisters,
} from './registers.mjs';

const featureSource = readFileSync(resolve(REPO_ROOT, FEATURE_TRACE), 'utf8');
const issueSource = readFileSync(resolve(REPO_ROOT, ISSUE_TRACE), 'utf8');

test('plan registers verify with no problems', () => {
  assert.deepEqual(verifyRegisters(featureSource, issueSource), []);
});

test('330 contiguous behaviours with the declared status distribution', () => {
  const registers = buildRegisters(featureSource, issueSource);
  assert.equal(registers.behaviours.count, EXPECTED.behaviours);
  assert.equal(registers.behaviours.items[0].id, 'F001');
  assert.equal(registers.behaviours.items.at(-1).id, 'F330');
  assert.deepEqual(registers.behaviours.bySourceStatus, {
    'Disabled by configuration': 4,
    'Fully implemented': 216,
    'Implemented but disconnected': 5,
    'Not implemented': 51,
    'Partially implemented': 50,
    'Unable to determine': 4,
  });
  assert.equal(Object.keys(registers.behaviours.byArea).length, 15);
  assert.equal(Object.values(registers.behaviours.byArea).reduce((a, b) => a + b, 0), EXPECTED.behaviours);
});

test('20 findings: 12 confirmed, 6 risks, 2 improvements, each with detail', () => {
  const registers = buildRegisters(featureSource, issueSource);
  assert.equal(registers.findings.count, EXPECTED.findings);
  assert.deepEqual(registers.findings.byType, { confirmed: 12, improvement: 2, risk: 6 });
  for (const finding of registers.findings.items) assert.ok(finding.detail, `${finding.id} detail`);
  const c12 = registers.findings.items.find((f) => f.id === 'C12');
  assert.deepEqual(c12.tasks, ['T006']);
});

test('row parsing extracts tasks, backend refs and data dependencies', () => {
  const { items } = parseFeatureTrace(featureSource);
  const f003 = items.find((i) => i.id === 'F003');
  assert.equal(f003.area, 'Access');
  assert.deepEqual(f003.backendRefs, ['A58']);
  assert.deepEqual(f003.tasks, ['T005', 'T018']);
  assert.deepEqual(f003.dataDependencies, ['conversations', 'conversation_members', 'users']);
});

test('verification fails closed when a behaviour row is removed', () => {
  const lines = normalise(featureSource).split('\n');
  const tampered = lines.filter((line) => !line.startsWith('| F150 |')).join('\n');
  const problems = verifyRegisters(tampered, issueSource);
  assert.ok(problems.some((p) => p.includes('expected 330 behaviours')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes('heading declares')), problems.join('\n'));
});

test('verification fails closed when a finding detail drifts from the summary', () => {
  const tampered = normalise(issueSource).replace('**Severity:** P1 · **Module:** LAN demo', '**Severity:** P3 · **Module:** LAN demo');
  const problems = verifyRegisters(featureSource, tampered);
  assert.ok(problems.some((p) => p.startsWith('C01 severity differs')), problems.join('\n'));
  assert.equal(parseIssueTrace(tampered).items.length, EXPECTED.findings);
});

test('output is deterministic and line-ending independent', () => {
  const lf = serialise(buildRegisters(normalise(featureSource), normalise(issueSource)));
  const crlf = serialise(buildRegisters(normalise(featureSource).replace(/\n/g, '\r\n'), normalise(issueSource).replace(/\n/g, '\r\n')));
  assert.equal(lf, crlf);
});

test('committed registers.json is current', () => {
  const committed = normalise(readFileSync(resolve(REPO_ROOT, OUTPUT), 'utf8'));
  assert.equal(committed, serialise(buildRegisters(featureSource, issueSource)));
});
