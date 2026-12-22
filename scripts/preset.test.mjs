import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The 7-day wait must reach pnpm itself: rule-level minimumReleaseAge only delays the PR, and a
// lock file maintenance run without a value for pnpm locks whatever pnpm's 1-day default allows.
const preset = JSON.parse(readFileSync(new URL('../default.json', import.meta.url), 'utf8'));
const days = (v) => Number(/^(\d+) days?$/.exec(v)?.[1]);

test('Renovate passes at least 7 days to pnpm, lock file maintenance included', () => {
  assert.equal(preset.minimumReleaseAgePackageManagerSync, true);
  assert.ok(days(preset.npm?.minimumReleaseAgePackageManager) >= 7);
});

test('every datasource waits at least 7 days; only the first digest pin skips it', () => {
  const [general, ...others] = preset.packageRules.filter((r) => 'minimumReleaseAge' in r);
  assert.deepEqual(Object.keys(general).filter((k) => k.startsWith('match')), ['matchPackageNames']);
  assert.deepEqual(general.matchPackageNames, ['*']);
  assert.ok(days(general.minimumReleaseAge) >= 7);
  assert.deepEqual(others.map((r) => [r.matchUpdateTypes, r.minimumReleaseAge]), [[['pinDigest'], null]]);
});

test('releases without a date are held, not let through', () => {
  assert.ok(!preset.packageRules.some((r) => 'minimumReleaseAgeBehaviour' in r));
  assert.ok(!('minimumReleaseAgeBehaviour' in preset));
});

test('digest updates never automerge nor join a group', () => {
  const i = preset.packageRules.findIndex((r) => r.matchUpdateTypes?.length === 1 && r.matchUpdateTypes[0] === 'digest');
  assert.equal(preset.packageRules[i].automerge, false);
  assert.equal(preset.packageRules[i].groupName, null);
  assert.ok(i > preset.packageRules.findLastIndex((r) => r.automerge === true || r.groupName));
});

test('vulnerability alerts skip the wait and are never automerged', () => {
  assert.equal(preset.vulnerabilityAlerts.minimumReleaseAge, null);
  assert.equal(preset.vulnerabilityAlerts.automerge, false);
});
