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

test('npm updates wait at least 7 days', () => {
  const rule = preset.packageRules.find((r) => r.matchDatasources?.includes('npm') && 'minimumReleaseAge' in r);
  assert.ok(days(rule.minimumReleaseAge) >= 7);
});
