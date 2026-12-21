import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { DEFAULT_PATHS, heavyGreen, jobNames, verify } from './deps-verified.mjs';

// A throwaway repo: c1 (deps A) -> c2 (code only) -> c3 (deps B, e.g. a Renovate bump).
let dir;
const c = {};
const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const commit = (name, files) => {
  for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', name);
  c[name] = git('rev-parse', 'HEAD');
};

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'deps-verified-'));
  git('init', '-q');
  commit('c1', { 'package.json': '{"dependencies":{"x":"1.0.0"}}', 'pnpm-lock.yaml': 'x@1.0.0', 'app.ts': '1' });
  commit('c2', { 'app.ts': '2' });
  commit('c3', { 'package.json': '{"dependencies":{"x":"1.1.0"}}', 'pnpm-lock.yaml': 'x@1.1.0' });
});
after(() => rmSync(dir, { recursive: true, force: true }));

const green = [{ name: 'heavy', conclusion: 'success' }];
const noop = [{ name: 'detect / detect', conclusion: 'success' }, { name: 'heavy', conclusion: 'skipped' }];
const check = (sha, runs, jobsByRun) =>
  verify({ sha, runs, jobsOf: async (id) => jobsByRun[id], jobs: ['heavy'], paths: DEFAULT_PATHS, cwd: dir });

test('no dependency change since a green nightly: passes', async () => {
  const r = await check(c.c2, [{ id: 1, head_sha: c.c1 }], { 1: green });
  assert.equal(r.ok, true, r.reason);
});

test('dependency change covered by a green nightly: passes', async () => {
  const r = await check(c.c3, [{ id: 2, head_sha: c.c3 }, { id: 1, head_sha: c.c1 }], { 1: green, 2: green });
  assert.equal(r.ok, true, r.reason);
});

test('dependency change without a nightly: blocks', async () => {
  const r = await check(c.c3, [{ id: 1, head_sha: c.c1 }], { 1: green });
  assert.equal(r.ok, false);
  assert.match(r.reason, /differ from every commit/);
});

test('a noop nightly on the changed commit (heavy jobs skipped) is not evidence: blocks', async () => {
  const r = await check(c.c3, [{ id: 2, head_sha: c.c3 }, { id: 1, head_sha: c.c1 }], { 1: green, 2: noop });
  assert.equal(r.ok, false);
});

test('no green nightly at all: blocks', async () => {
  const r = await check(c.c2, [], {});
  assert.equal(r.ok, false);
  assert.match(r.reason, /no nightly run/);
});

test('an older commit is promoted after a newer bump was verified: passes on the older evidence', async () => {
  const r = await check(c.c2, [{ id: 2, head_sha: c.c3 }, { id: 1, head_sha: c.c1 }], { 1: green, 2: green });
  assert.equal(r.ok, true, r.reason);
});

test('evidence commit missing from the checkout is not evidence', async () => {
  const r = await check(c.c3, [{ id: 3, head_sha: 'f'.repeat(40) }], { 3: green });
  assert.equal(r.ok, false);
});

test('heavyGreen: jobs of a called reusable workflow count under the caller job name', () => {
  assert.equal(heavyGreen([{ name: 'heavy / e2e', conclusion: 'success' }, { name: 'heavy / playwright', conclusion: 'success' }], ['heavy']), true);
  assert.equal(heavyGreen([{ name: 'heavy / e2e', conclusion: 'success' }, { name: 'heavy / playwright', conclusion: 'failure' }], ['heavy']), false);
  assert.equal(heavyGreen([{ name: 'heavy', conclusion: 'success' }], ['heavy', 'playwright']), false);
});

test('heavyGreen: inner jobs skipped by their own if count when another inner job succeeded', () => {
  const j = (name, conclusion) => ({ name: `heavy / ${name}`, conclusion });
  // success + skipped: counts
  assert.equal(heavyGreen([j('e2e', 'success'), j('changes', 'skipped'), j('Conventional commits', 'skipped')], ['heavy']), true);
  // failure or cancelled next to the skipped ones: does not count
  assert.equal(heavyGreen([j('e2e', 'success'), j('changes', 'skipped'), j('playwright', 'failure')], ['heavy']), false);
  assert.equal(heavyGreen([j('e2e', 'success'), j('changes', 'skipped'), j('playwright', 'cancelled')], ['heavy']), false);
  // every inner job skipped: does not count
  assert.equal(heavyGreen([j('e2e', 'skipped'), j('changes', 'skipped')], ['heavy']), false);
  // a skipped top-level heavy job: does not count
  assert.equal(heavyGreen([{ name: 'heavy', conclusion: 'skipped' }], ['heavy']), false);
  assert.equal(heavyGreen([{ name: 'heavy', conclusion: 'skipped' }, j('e2e', 'success')], ['heavy']), false);
});

test('jobNames: spaces split by default; commas or newlines allow names with spaces', () => {
  assert.deepEqual(jobNames('heavy e2e'), ['heavy', 'e2e']);
  assert.deepEqual(jobNames('heavy, pr checks'), ['heavy', 'pr checks']);
  assert.deepEqual(jobNames('heavy / pr-checks\ne2e\n'), ['heavy / pr-checks', 'e2e']);
});
