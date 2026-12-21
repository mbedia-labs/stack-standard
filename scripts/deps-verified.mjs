#!/usr/bin/env node
// Says whether the dependency manifests of a commit were already exercised by the heavy tests (e2e,
// Playwright) that Renovate PRs skip. Evidence: a successful workflow_dispatch run of the caller's
// nightly workflow on the integration branch whose heavy jobs all succeeded. A noop nightly (heavy
// jobs skipped) is not evidence. The commit is verified when its manifests are identical to those of
// a commit such a run tested; identical content, so ancestry does not matter.
// Used by nightly-heavy-checks.yml (decides whether to run the heavy jobs) and by
// promote-stg-to-main.yml with deps_verified: true (refuses to promote an unverified commit).
//
// Usage: node deps-verified.mjs <sha>
//   cwd: a full-history checkout of the caller's repo.
//   env: GH_TOKEN, GH_REPO (owner/repo), DEPS_WORKFLOW (nightly workflow file),
//        DEPS_BRANCH (default stg), DEPS_JOBS (heavy job names, default "heavy"; space-separated, or comma/newline-separated
//        when a name has spaces),
//        DEPS_PATHS (space-separated git pathspecs, default DEFAULT_PATHS).
// Exit 0: verified. Exit 1: unverified (reason on stdout). Exit 2: usage or API error.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PATHS = [
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.nvmrc',
  ':(glob)**/package.json',
];

/**
 * True when every heavy job name has at least one job in the run and all of them succeeded. A job
 * that calls a reusable workflow shows up as "<name> / <inner job>", so those count under <name>:
 * inner jobs skipped by their own `if` (e.g. PR-only jobs of a called pr-checks.yml) are fine as long
 * as at least one inner job succeeded and none ended otherwise. A skipped top-level job never counts.
 */
export function heavyGreen(jobs, names) {
  const ok = (j) => j.conclusion === 'success';
  return names.every((name) => {
    const top = jobs.filter((j) => j.name === name);
    const inner = jobs.filter((j) => j.name.startsWith(`${name} / `));
    return (
      top.length + inner.length > 0 &&
      top.every(ok) &&
      inner.every((j) => ok(j) || j.conclusion === 'skipped') &&
      (inner.length === 0 || inner.some(ok))
    );
  });
}

/** 'same' | 'changed' | 'missing' (base not in this checkout's history). */
export function compareManifests(base, sha, paths, cwd = process.cwd()) {
  try {
    execFileSync('git', ['diff', '--quiet', base, sha, '--', ...paths], {
      cwd,
      stdio: 'ignore',
    });
    return 'same';
  } catch (err) {
    // git diff --quiet exits 1 on a difference; anything else (unknown commit) is not evidence.
    return err.status === 1 ? 'changed' : 'missing';
  }
}

/**
 * Walks the successful nightly runs, newest first, and returns the first one whose heavy jobs were
 * green and whose tested commit has the same manifests as `sha`.
 * runs: [{ id, head_sha }], newest first. jobsOf(runId) -> [{ name, conclusion }].
 */
export async function verify({ sha, runs, jobsOf, jobs, paths, cwd }) {
  let evidence = 0;
  for (const run of runs) {
    if (!heavyGreen(await jobsOf(run.id), jobs)) continue;
    evidence++;
    if (compareManifests(run.head_sha, sha, paths, cwd) === 'same')
      return { ok: true, reason: `verified: manifests match ${run.head_sha.slice(0, 7)} (run ${run.id})` };
  }
  return {
    ok: false,
    reason:
      evidence === 0
        ? `unverified: no nightly run with green heavy jobs [${jobs.join(', ')}]`
        : `unverified: dependency manifests of ${sha.slice(0, 7)} differ from every commit a green nightly tested`,
  };
}

async function gh(path) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

const words = (s) => (s ?? '').split(/\s+/).filter(Boolean);

/** Job names: comma- or newline-separated when the value has either (names may contain spaces), else space-separated. */
export const jobNames = (s) =>
  /[,\n]/.test(s ?? '') ? s.split(/[,\n]/).map((n) => n.trim()).filter(Boolean) : words(s);

async function main() {
  const sha = process.argv[2];
  const { GH_REPO: repo, GH_TOKEN: token, DEPS_WORKFLOW: workflow } = process.env;
  if (!sha || !repo || !token || !workflow) {
    console.error('usage: GH_TOKEN=… GH_REPO=owner/repo DEPS_WORKFLOW=<file> node deps-verified.mjs <sha>');
    return 2;
  }
  const branch = process.env.DEPS_BRANCH || 'stg';
  const jobs = jobNames(process.env.DEPS_JOBS || 'heavy');
  const paths = words(process.env.DEPS_PATHS).length ? words(process.env.DEPS_PATHS) : DEFAULT_PATHS;
  try {
    // shortcut: only the newest 30 successful nightly runs are evidence; enough for a daily nightly.
    const { workflow_runs: runs } = await gh(
      `repos/${repo}/actions/workflows/${workflow}/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&status=success&per_page=30`,
    );
    const jobsOf = async (id) => (await gh(`repos/${repo}/actions/runs/${id}/jobs?per_page=100`)).jobs;
    const { ok, reason } = await verify({ sha, runs, jobsOf, jobs, paths });
    console.log(reason);
    return ok ? 0 : 1;
  } catch (err) {
    console.error(`GitHub API error: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main();
}
