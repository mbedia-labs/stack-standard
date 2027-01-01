import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';

// Runs the shell steps of ci-gate.yml as they are, against a fake gh that answers from a fixture.
// Commits, trees and parents come from a real git repo, merged with each of GitHub's three methods.
const workflow = readFileSync(new URL('../.github/workflows/ci-gate.yml', import.meta.url), 'utf8');
const step = (name) => {
  const body = workflow.split(`      - name: ${name}\n`)[1].split('\n      - name: ')[0];
  return body.split('        run: |\n')[1].replace(/^ {10}/gm, '');
};
const PR_STEP = step('Look for a green PR run of the same tree');
const PUSH_STEP = step('Require a green CI run for the commit');

const FAKE_GH = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
const url = args.find((a) => a.startsWith('repos/'));
const body = JSON.parse(process.env.FIXTURE)[url.replace('repos/o/r/', '').split('?')[0]];
if (body === undefined) { console.log('{"message":"Not Found"}'); console.error('gh: Not Found (HTTP 404) ' + url); process.exit(1); }
// Without recursive=1 GitHub lists only the top level.
if (url.includes('git/trees/') && !url.includes('recursive=1')) body.tree = body.tree.filter((e) => !e.path.includes('/'));
const pages = args.includes('--paginate') ? body : [body];
const out = pages.map((p) => JSON.stringify(p)).join('\\n');
const q = args.indexOf('--jq');
console.log(q < 0 ? out : execFileSync('jq', ['-r', args[q + 1]], { input: out, encoding: 'utf8' }).trim());
`;

let dir;
let bin;
const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
const commit = (files, msg = 'c') => {
  if (typeof files === 'function') files();
  else
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), body);
    }
  git('add', '-A');
  git('commit', '-qm', msg);
  return git('rev-parse', 'HEAD');
};

before(() => {
  bin = mkdtempSync(join(tmpdir(), 'ci-gate-bin-'));
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  chmodSync(join(bin, 'gh'), 0o755);
  dir = mkdtempSync(join(tmpdir(), 'ci-gate-'));
  git('init', '-q');
  commit({ 'a.txt': '1', 'b.txt': '1' });
  git('branch', 'root');
});
after(() => [dir, bin].forEach((d) => rmSync(d, { recursive: true, force: true })));

const run = (script, env, fixture) => {
  const output = join(bin, 'output');
  writeFileSync(output, '');
  const r = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      FIXTURE: JSON.stringify(fixture),
      GITHUB_OUTPUT: output,
      GH_REPO: 'o/r',
      ...env,
    },
  });
  return { code: r.status, log: r.stdout + r.stderr, output: readFileSync(output, 'utf8').trim() };
};

/**
 * A PR of two commits tested by CI and then merged into stg.
 * before: base commits the branch lacks when CI runs. between: base commits after CI, before the merge.
 * Each commit is a map of file to content, or a function that changes the working tree.
 */
function merged({ method = 'merge', before = [], between = [] } = {}) {
  git('checkout', '-qB', 'feature', 'root');
  commit({ 'a.txt': '2' });
  const head = commit({ 'new.txt': '1' });
  git('checkout', '-qB', 'stg', 'root');
  before.forEach((f) => commit(f));
  git('checkout', '-q', '--detach');
  git('merge', '-q', '--no-ff', '-m', 'refs/pull/7/merge', 'feature');
  const tested = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'stg');
  between.forEach((f) => commit(f));
  if (method === 'merge') git('merge', '-q', '--no-ff', '-m', 'merge', 'feature');
  if (method === 'squash') {
    git('merge', '-q', '--squash', 'feature');
    git('commit', '-qm', 'squash');
  }
  // GitHub's rebase always rewrites the commits, even when a fast-forward is possible.
  if (method === 'rebase') git('-c', 'user.name=github', 'cherry-pick', '--no-ff', 'root..feature');
  return { sha: git('rev-parse', 'HEAD'), head, tested };
}

const ok = (name) => ({ name, conclusion: 'success' });
const JOBS = [ok('lint'), ok('test (1)'), ok('test (2)'), ok('e2e / run'), { name: 'labels', conclusion: 'skipped' }];

/** Runs the PR step on a merged PR; `edit` changes the API fixture first. */
function check(pr, { edit = () => {}, jobs = 'lint\n  test\ne2e\n', ignore = '' } = {}) {
  const api = {
    pulls: [
      { number: 8, merged_at: null, merge_commit_sha: pr.sha, head: { sha: 'f'.repeat(40) } },
      { number: 7, merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: pr.sha, head: { sha: pr.head } },
    ],
    'actions/workflows/ci.yml/runs': {
      workflow_runs: [
        { id: 1, status: 'completed', conclusion: 'success', created_at: '2026-01-01T00:00:00Z', display_title: `${pr.tested} feat: x` },
      ],
    },
    'actions/runs/1/jobs': [{ jobs: JOBS.slice(0, 2) }, { jobs: JOBS.slice(2) }],
  };
  for (const sha of [pr.sha, pr.head, pr.tested]) {
    const [tree, parents] = git('show', '-s', '--format=%T|%P', sha).split('|');
    api[`git/commits/${sha}`] = { tree: { sha: tree }, parents: parents.split(' ').map((p) => ({ sha: p })) };
    api[`git/trees/${tree}`] = {
      sha: tree,
      truncated: false,
      tree: git('ls-tree', '-rtz', tree).split('\0').filter(Boolean).map((line) => {
        const [meta, path] = line.split('\t');
        const [mode, type, sha] = meta.split(' ');
        return { path, mode, type, sha };
      }),
    };
  }
  edit(api);
  const r = run(PR_STEP, { SHA: pr.sha, CI_WORKFLOW: 'ci.yml', PR_JOBS: jobs, IGNORE: ignore }, api);
  assert.equal(r.code, 0, `the gate must never fail with pr_jobs: ${r.log}`);
  return r;
}
const passes = (r) => assert.equal(r.output, 'pr_verified=true', r.log);
const needsCi = (r, why) => {
  assert.equal(r.output, 'pr_verified=false', r.log);
  assert.match(r.log, why);
};
const theRun = (api) => api['actions/workflows/ci.yml/runs'].workflow_runs[0];

for (const method of ['merge', 'squash', 'rebase']) {
  test(`${method}: branch up to date with the base: verified`, () => passes(check(merged({ method }))));

  test(`${method}: branch behind, but the base did not move after the run: verified`, () => {
    passes(check(merged({ method, before: [{ 'b.txt': '2' }] })));
  });

  test(`${method}: the base moved between the run and the merge: CI`, () => {
    needsCi(check(merged({ method, between: [{ 'b.txt': '2' }] })), /not what PR #7 tested/);
  });

  test(`${method}: head tree equals the merged tree but the run tested another one: CI`, () => {
    // The base had a change when CI ran and reverted it before the merge.
    const pr = merged({ method, before: [{ 'b.txt': '2' }], between: [{ 'b.txt': '1' }] });
    const tree = (c) => git('rev-parse', `${c}^{tree}`);
    assert.equal(tree(pr.head), tree(pr.sha));
    needsCi(check(pr), /not what PR #7 tested/);
  });
}

test('no merged PR for the commit (direct push): CI', () => {
  needsCi(check(merged(), { edit: (api) => api.pulls.pop() }), /no merged PR/);
  needsCi(check(merged(), { edit: (api) => (api.pulls = []) }), /no merged PR/);
});

test('PR run missing, pending or red: CI', () => {
  const runs = (edit) => check(merged(), { edit });
  needsCi(runs((api) => (api['actions/workflows/ci.yml/runs'].workflow_runs = [])), /has no ci.yml run/);
  needsCi(runs((api) => Object.assign(theRun(api), { status: 'in_progress', conclusion: null })), /-\/in_progress/);
  for (const conclusion of ['failure', 'cancelled', 'skipped'])
    needsCi(runs((api) => Object.assign(theRun(api), { conclusion })), new RegExp(`${conclusion}/completed`));
});

test('a newer red run beats an older green one: CI', () => {
  const edit = (api) =>
    api['actions/workflows/ci.yml/runs'].workflow_runs.push({ ...theRun(api), id: 2, conclusion: 'failure', created_at: '2026-01-02T00:00:00Z' });
  needsCi(check(merged(), { edit }), /run 2 of PR #7 is failure/);
});

test('run-name without the tested commit, or with one that is not a merge of the head: CI', () => {
  const pr = merged();
  const title = (t) => check(pr, { edit: (api) => (theRun(api).display_title = t) });
  needsCi(title('feat: x'), /run-name of ci.yml run 1 does not start with github.sha/);
  needsCi(title(`feat: x ${pr.tested}`), /run-name of ci.yml run 1 does not start with github.sha/);
  needsCi(title(`${pr.head} feat: x`), /does not declare a merge commit/);
});

test('required jobs skipped, failed or missing: CI', () => {
  const jobs = (list) => check(merged(), { edit: (api) => (api['actions/runs/1/jobs'] = [{ jobs: list }]) });
  const without = (name) => JOBS.filter((j) => j.name !== name);
  // A Markdown-only PR: the run is green and the heavy jobs are skipped. A skipped matrix is one job.
  needsCi(jobs([ok('lint'), { name: 'test', conclusion: 'skipped' }, { name: 'e2e', conclusion: 'skipped' }]), /test=skipped, e2e=skipped/);
  needsCi(jobs([...without('test (2)'), { name: 'test (2)', conclusion: 'skipped' }]), /test=skipped/);
  needsCi(jobs([...without('test (2)'), { name: 'test (2)', conclusion: 'failure' }]), /test=failure/);
  needsCi(jobs([...without('e2e / run'), { name: 'e2e / run', conclusion: 'skipped' }]), /e2e=skipped/);
  needsCi(jobs(without('lint')), /lint=missing/);
  needsCi(jobs([...without('lint'), ok('lint-docs')]), /lint=missing/);
});

test('pr_jobs: one matrix job by its full name; a blank list proves nothing', () => {
  passes(check(merged(), { jobs: 'test (2)' }));
  needsCi(check(merged(), { jobs: 'test (3)' }), /test \(3\)=missing/);
  needsCi(check(merged(), { jobs: ' \n' }), /pr_jobs is blank/);
});

test('an API error in any call: CI', () => {
  const pr = merged();
  const calls = ['pulls', 'actions/workflows/ci.yml/runs', 'actions/runs/1/jobs', `git/commits/${pr.sha}`, `git/commits/${pr.tested}`];
  for (const call of calls) needsCi(check(pr, { edit: (api) => delete api[call] }), /cannot read|cannot list/);
});

// pr_ignore_paths: the base got a changelog commit between the PR's run and the merge.
const LOG = { 'CHANGELOG.md': '# v2' };
const ignoring = (between, opts = {}) =>
  check(merged({ before: [{ 'CHANGELOG.md': '# v1' }], between, ...opts.pr }), { ignore: 'CHANGELOG.md', ...opts });
const treeOf = (commit) => `git/trees/${git('rev-parse', `${commit}^{tree}`)}`;

for (const method of ['merge', 'squash', 'rebase']) {
  test(`${method}: only an ignored file changed after the run: verified; with the default, CI`, () => {
    passes(ignoring([LOG], { pr: { method } }));
    needsCi(ignoring([LOG], { pr: { method }, ignore: '' }), /not what PR #7 tested \(the base branch changed after run 1\)\. Running/);
    needsCi(ignoring([LOG], { pr: { method }, ignore: ' \n' }), /not what PR #7 tested \(the base branch changed after run 1\)\. Running/);
  });
}

test('pr_ignore_paths: added or deleted ignored files, and a list with lines and nested paths: verified', () => {
  passes(check(merged({ between: [LOG] }), { ignore: 'CHANGELOG.md' }));
  passes(ignoring([() => rmSync(join(dir, 'CHANGELOG.md'))]));
  passes(ignoring([LOG, { 'docs/api/CHANGELOG.md': '1' }], { ignore: '\n  docs/api/CHANGELOG.md\n  CHANGELOG.md\n' }));
});

test('pr_ignore_paths: any other file added, deleted or changed in content, mode or type: CI, and it is named', () => {
  const only = (name) => new RegExp(`changed outside pr_ignore_paths: "${name}"\\. Running`);
  const b = () => join(dir, 'b.txt');
  needsCi(ignoring([LOG, { 'b.txt': '2' }]), only('b.txt'));
  needsCi(ignoring([LOG, { 'docs/x.md': '1' }]), only('docs/x.md'));
  needsCi(ignoring([LOG, () => rmSync(b())]), only('b.txt'));
  needsCi(ignoring([LOG, () => chmodSync(b(), 0o755)]), only('b.txt'));
  needsCi(ignoring([LOG, () => (rmSync(b()), symlinkSync('a.txt', b()))]), only('b.txt'));
  // Exact paths: neither the same name elsewhere nor a directory in the list counts.
  needsCi(ignoring([LOG, { 'docs/CHANGELOG.md': '1' }]), only('docs/CHANGELOG.md'));
  needsCi(ignoring([LOG, { 'docs/x.md': '1' }], { ignore: 'CHANGELOG.md docs docs/' }), only('docs/x.md'));
  needsCi(ignoring([() => rmSync(join(dir, 'CHANGELOG.md')), { 'CHANGELOG.md/x': '1' }]), only('CHANGELOG.md/x'));
});

test('pr_ignore_paths: a rename from or to the ignored file is a change of the other file: CI', () => {
  const mv = (from, to) => () => renameSync(join(dir, from), join(dir, to));
  needsCi(ignoring([mv('CHANGELOG.md', 'OLD.md')]), /pr_ignore_paths: "OLD.md"\./);
  needsCi(ignoring([mv('b.txt', 'CHANGELOG.md')]), /pr_ignore_paths: "b.txt"\./);
  passes(ignoring([mv('CHANGELOG.md', 'OLD.md')], { ignore: 'CHANGELOG.md OLD.md' }));
});

test('pr_ignore_paths: the notice names at most 10 files and cannot be split by a file name', () => {
  const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${String(i).padStart(2, '0')}`, '1']));
  needsCi(ignoring([LOG, files]), /"f00", .*"f09" and 2 more\./);
  const r = ignoring([{ 'x\n::error::y': '1' }]);
  needsCi(r, /"x\\n::error::y"/);
  assert.doesNotMatch(r.log, /^::error/m);
});

test('pr_ignore_paths: a wildcard is refused, even when the trees are equal: CI', () => {
  for (const ignore of ['*.md', 'CHANGELOG.md docs/**', 'CHANGELOG.m?', 'CHANGELOG.[m]d']) {
    needsCi(ignoring([LOG], { ignore }), /exact file paths, not wildcards/);
    needsCi(ignoring([], { ignore }), /exact file paths, not wildcards/);
  }
});

test('pr_ignore_paths: truncated, failed or malformed tree on either side: CI', () => {
  const pr = merged({ between: [LOG, { 'docs/CHANGELOG.md': '1' }] });
  const ignore = 'CHANGELOG.md docs/CHANGELOG.md';
  passes(check(pr, { ignore }));
  for (const side of [treeOf(pr.tested), treeOf(pr.sha)]) {
    const broken = (change) => needsCi(check(pr, { ignore, edit: (api) => change(api, api[side]) }), /trees cannot be compared/);
    broken((_, t) => (t.truncated = true));
    broken((_, t) => delete t.truncated);
    broken((_, t) => delete t.tree);
    broken((_, t) => (t.tree = []));
    broken((_, t) => delete t.tree[0].mode);
    broken((_, t) => t.tree.push({ ...t.tree[0] }));
    broken((_, t) => (t.sha = 'f'.repeat(40)));
    broken((api) => (api[side] = []));
    broken((api) => (api[side] = null));
    broken((api) => delete api[side]);
  }
  // Same files listed on both sides although the trees differ.
  const same = (api) => (api[treeOf(pr.sha)].tree = api[treeOf(pr.tested)].tree);
  needsCi(check(pr, { ignore, edit: same }), /trees cannot be compared/);
});

test('pr_ignore_paths: a changed directory whose changed files are not listed: CI', () => {
  const pr = merged({ between: [LOG, { 'docs/x.md': '1' }] });
  const edit = (api) => (api[treeOf(pr.sha)].tree = api[treeOf(pr.sha)].tree.filter((e) => e.path !== 'docs/x.md'));
  needsCi(check(pr, { ignore: 'CHANGELOG.md', edit }), /pr_ignore_paths: "docs"/);
});

test('pr_ignore_paths: a run that is not green, or a required job that did not succeed, never counts: CI', () => {
  const edited = (edit) => ignoring([LOG], { edit });
  for (const conclusion of ['failure', 'cancelled', 'skipped'])
    needsCi(edited((api) => Object.assign(theRun(api), { conclusion })), new RegExp(`${conclusion}/completed`));
  needsCi(edited((api) => Object.assign(theRun(api), { status: 'in_progress', conclusion: null })), /-\/in_progress/);
  const newerRed = (api) =>
    api['actions/workflows/ci.yml/runs'].workflow_runs.push({ ...theRun(api), id: 2, conclusion: 'failure', created_at: '2026-01-02T00:00:00Z' });
  needsCi(edited(newerRed), /run 2 of PR #7 is failure/);
  for (const conclusion of ['skipped', 'failure', 'cancelled', null])
    needsCi(
      edited((api) => (api['actions/runs/1/jobs'] = [{ jobs: [...JOBS.slice(1), { name: 'lint', conclusion }] }])),
      new RegExp(`lint=${conclusion ?? 'pending'}`),
    );
  needsCi(edited((api) => (api['actions/runs/1/jobs'] = [{ jobs: JOBS.slice(1) }])), /lint=missing/);
});

test('promotion: a green push run of the deploy passes the gate, whether or not it repeated the CI', () => {
  const sha = 'a'.repeat(40);
  const gate = (conclusion) =>
    run(PUSH_STEP, { SHA: sha, CI_WORKFLOWS: 'deploy.yml', PATHS: '', BRANCHES: 'stg main' }, {
      'actions/workflows/deploy.yml/runs': {
        workflow_runs: [{ path: '.github/workflows/deploy.yml', status: 'completed', conclusion, head_branch: 'stg', html_url: 'u', created_at: '1' }],
      },
    });
  assert.equal(gate('success').code, 0);
  assert.equal(gate('failure').code, 1);
});

test('without pr_jobs only the push run check runs', () => {
  assert.match(workflow, /id: pr\n {8}if: inputs\.pr_jobs != ''\n/);
  assert.match(workflow, /- name: Require a green CI run for the commit\n {8}if: inputs\.pr_jobs == ''\n/);
});
