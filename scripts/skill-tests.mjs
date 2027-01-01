/**
 * Tests of a skill system at a save (report-4870fa9d, operator 2026-12-14: "ano" to the proposal that a save of a skill
 * runs its tests). The rule of a commit applied to a skill: a save that changes code of a skill runs, in a copy of the
 * skill store with the saved files, the `// keep: core` tests of the skill and of its system (root and parts,
 * skills-sync.mjs PART_GUIDE) and the test files it saves.
 *
 * Only a regression refuses the save: a test that fails after the save and passed before it (the failing files run once
 * more, in a copy without the save). A test that fails before the save too (an environment only the project has, e.g.
 * a module in its node_modules: measured 1 of 3 core tests of a shop system on a clean brain) or a new test that fails
 * is a warning: a gate that refused for the environment would block every save of the system.
 *
 * Cost (P-079): a run only when the save changes code (74 saves with a script in 7 days in the brain of that system);
 * 3 core tests of a system of 20 skills ran 7 s; the run before the save only on a failure.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { header, isTestFile, CODE_FILE } from './test-header.mjs';
import { skillPartOf, SKILL_GUIDE } from './skills-sync.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { siblingSkills } from './skill-check.mjs';

export const SKILL_TESTS_TIMEOUT_MS = 120000;
const SHOWN_PER_FILE = 3;

/** Test files of `dir` with the header `// keep: core` (names relative to dir). */
function coreTests(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((f) => {
    if (!/\.(mjs|js)$/.test(f)) return false;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    return isTestFile(f, text) && header(text).keep === true;
  });
}

/**
 * Run `files` (relative to root) with node --test in one process (its files run in parallel). Returns null on a timeout,
 * else Map<file, [line]> of the failing files: the TAP result of a top-level test names its file in `location`.
 */
function runTests(root, files, timeoutMs) {
  // NODE_TEST_CONTEXT of an outer test run (a save run by a test) would make this run a child that reports no TAP.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { windowsHide: true, cwd: root, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 << 20 });
  if (r.error || r.signal) return null;
  const real = fs.realpathSync(root);
  const failed = new Map();
  // cur: the failing top-level result being read; its YAML block (2 spaces) names the file and the error.
  let cur = null;
  let lastError = '';
  let errorNext = false;
  const describe = (why) => { cur.lines[cur.at] = (cur.name === cur.file ? why : `${cur.name}: ${why}`).slice(0, 200); };
  for (const line of String(r.stdout).split('\n')) {
    const top = /^(not )?ok \d+ - (.*?)(?: # .*)?$/.exec(line);
    if (top) { cur = top[1] ? { name: top[2] } : null; errorNext = false; if (!cur) lastError = ''; continue; }
    // A file that fails before its tests (an import) prints its error on stderr lines before its result.
    if (/^# \S*Error\b/.test(line)) { lastError = line.slice(2).trim(); continue; }
    if (!cur) continue;
    if (errorNext && line.trim()) { describe(line.trim()); errorNext = false; continue; }
    const loc = /^ {2}location: '(.*?)(?::\d+:\d+)?'$/.exec(line);
    if (loc) {
      cur.file = path.relative(real, loc[1]).split(path.sep).join('/');
      cur.lines = failed.get(cur.file) || [];
      cur.at = cur.lines.length;
      failed.set(cur.file, cur.lines);
      describe(lastError || 'failed');
      continue;
    }
    const err = /^ {2}error: (.*)$/.exec(line);
    if (err && cur.file) {
      if (/^[|>]-?$/.test(err[1])) errorNext = true;
      else if (!(err[1] === "'test failed'" && lastError)) describe(err[1].replace(/^'(.*)'$/, '$1'));
      lastError = '';
    }
  }
  // A failing run with no parsed result (a crash of the runner) fails every file.
  if (r.status !== 0 && !failed.size) for (const f of files) failed.set(f, [String(r.stderr || r.stdout).trim().split('\n').pop()?.slice(0, 200) || 'failed']);
  return failed;
}

const shown = (file, lines) => `${file} (${lines.slice(0, SHOWN_PER_FILE).join('; ')}${lines.length > SHOWN_PER_FILE ? '; …' : ''})`;

/**
 * The gate of one save. skillDir: the skill folder in its store (<store>/<owner>/<name> in a brain, <store>/<name> in a
 * repo), storeDir: the folder copied (it holds every skill of the system), ops: [{ base, content } | { base, remove }]
 * of files in skillDir; `expired: true` marks a test the test budget removes: it is applied, but alone it runs nothing.
 * Returns { refuse: text | null, lines: [text] } (lines: the result for the agent).
 */
export function skillTestGate({ skillDir, storeDir, ops, timeoutMs = SKILL_TESTS_TIMEOUT_MS }) {
  if (!ops.some((o) => CODE_FILE.test(o.base) && !o.expired)) return { refuse: null, lines: [] };
  // The tests are chosen in the store before any copy: a system without core tests costs no copy.
  const name = path.basename(skillDir);
  const guide = ops.find((o) => o.base === SKILL_GUIDE && !o.remove);
  const root = (guide ? String(parseFrontmatter(guide.content).data.part_of || '').trim() : skillPartOf(skillDir)) || name;
  const members = [skillDir, ...siblingSkills(skillDir).filter((s) => s.name === root || skillPartOf(s.dir) === root).map((s) => s.dir)];
  const removed = new Set(ops.filter((o) => o.remove).map((o) => o.base));
  const rel = (dir, f) => path.relative(storeDir, path.join(dir, f)).split(path.sep).join('/');
  const saved = ops.filter((o) => !o.remove && isTestFile(o.base, o.content)).map((o) => rel(skillDir, o.base));
  const core = members.flatMap((d) => coreTests(d).filter((f) => !(d === skillDir && removed.has(f))).map((f) => rel(d, f)));
  const files = [...new Set([...core, ...saved])].sort();
  if (!files.length) return { refuse: null, lines: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tests-'));
  try {
    const selfRel = path.relative(storeDir, skillDir);
    const copy = (dir, withSave) => {
      const copyRoot = path.join(tmp, dir);
      fs.cpSync(storeDir, copyRoot, { recursive: true });
      if (withSave) {
        for (const o of ops) {
          const file = path.join(copyRoot, selfRel, o.base);
          if (o.remove) fs.rmSync(file, { force: true });
          else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, o.content); }
        }
      }
      return copyRoot;
    };
    const after = copy('after', true);
    const start = Date.now();
    const failedAfter = runTests(after, files, timeoutMs);
    const secs = Math.round((Date.now() - start) / 1000);
    const what = `${files.length} test file(s): the core tests of the skill system${saved.length ? ' and the saved tests' : ''}`;
    if (failedAfter === null) return { refuse: null, lines: [`skill tests: ${what} gave no result in ${Math.round(timeoutMs / 1000)} s; saved without them: run them yourself (node --test)`] };
    if (!failedAfter.size) return { refuse: null, lines: [`skill tests: ${what} pass (${secs} s, a copy of the store with this save)`] };
    const before = copy('before', false);
    const old = [...failedAfter.keys()].filter((f) => fs.existsSync(path.join(before, f)));
    const failedBefore = old.length ? runTests(before, old, timeoutMs) : new Map();
    const regressions = failedBefore === null ? [] : old.filter((f) => !failedBefore.has(f));
    const lines = [];
    const other = [...failedAfter.keys()].filter((f) => !regressions.includes(f));
    const pre = other.filter((f) => failedBefore?.has(f));
    const fresh = other.filter((f) => !old.includes(f));
    if (pre.length) lines.push(`skill tests warn: fail before this save too (environment of the project or an older fault; this save is not refused for them): ${pre.map((f) => shown(f, failedAfter.get(f))).join(', ')}`);
    if (fresh.length) lines.push(`skill tests warn: new test(s) fail: ${fresh.map((f) => shown(f, failedAfter.get(f))).join(', ')}; fix them and save again`);
    if (failedBefore === null) lines.push(`skill tests warn: the run before this save gave no result in ${Math.round(timeoutMs / 1000)} s; failing after it: ${old.join(', ')}`);
    const refuse = regressions.length
      ? `skill tests: this save breaks ${regressions.map((f) => shown(f, failedAfter.get(f))).join(', ')}: they pass before the save and fail after it (core tests of the skill system and the saved tests, run in a copy of the store)`
      : null;
    return { refuse, lines };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
