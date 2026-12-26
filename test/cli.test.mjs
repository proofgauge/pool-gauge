import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readdirSync, symlinkSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { synthSession, demoSpecs } from '../dist/index.js';
import { Log, tmpdir, writeSession } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'dist', 'cli.js');
const FIX = path.join(here, '..', 'fixtures', 'demo', 'sessions');
const run = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: opts.cwd ?? tmpdir(), env: { ...process.env, LANG: 'en_US.UTF-8', POOL_GAUGE_LANG: '', GROK_HOME: opts.grokHome ?? path.join(tmpdir(), 'no-grok'), ...opts.env } });
const count = (s, sub) => s.split(sub).length - 1;

test('--help and --version', () => {
  const h = run(['--help']);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /Exit codes: 0 OK/);
  assert.match(h.stdout, /cannot see your Grok Bot \/ Ultra weekly pool/);
  assert.equal(run(['--version']).stdout.trim(), '0.1.0');
});

test('usage errors exit 3', () => {
  assert.equal(run(['--bogus']).status, 3);
  assert.equal(run(['--lang', 'fr']).status, 3);
  assert.equal(run(['--tz', 'Mars/Base']).status, 3);
  assert.equal(run(['--fx-label', 'EUR', FIX]).status, 3);
  assert.equal(run(['--rates', '1,2', FIX]).status, 3);
  assert.equal(run(['--rates', '1,2,Infinity', FIX]).status, 3);
  assert.equal(run(['/definitely/not/here']).status, 3);
  assert.equal(run([]).status, 3, 'no ~/.grok/sessions folder');
  assert.equal(run(['--demo', FIX]).status, 3);
});

test('--demo writes HTML, Markdown and JSON and exits 0', () => {
  const cwd = tmpdir();
  const r = run(['--demo', '--tz', 'Asia/Tokyo'], { cwd });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['report.html', 'report.md', 'report.json']) assert.ok(existsSync(path.join(cwd, 'pool-gauge-demo-report', f)), f);
  assert.match(r.stdout, /SAMPLE DATA — not your usage/);
  assert.match(r.stdout, /NOT your Grok Bot \/ Ultra weekly pool %/);
  assert.equal(count(r.stdout, 'Disclaimer:'), 1);
  assert.match(r.stdout, /Starting a fresh session before turn \d+ would have avoided about/);
  assert.match(r.stdout, /estimate/);
  assert.ok(!/% of (your|the) weekly pool/i.test(r.stdout));
});

test('HTML report: self-contained, no scripts, no outside URLs, strict CSP, banner, one disclaimer', () => {
  const cwd = tmpdir();
  run(['--demo'], { cwd });
  const html = readFileSync(path.join(cwd, 'pool-gauge-demo-report', 'report.html'), 'utf8');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(!/<script/i.test(html), 'no scripts');
  assert.ok(!/https?:\/\//i.test(html), 'no outside URLs');
  assert.ok(!/<link|<img|@import|url\(/i.test(html), 'no outside resources');
  assert.equal(count(html, '<h2>Disclaimer</h2>'), 1);
  assert.match(html, /class="scope"/);
  assert.match(html, /class="demo"/);
  assert.match(html, /restart here/);
});

test('JSON report: schema, basis of numbers, scope that excludes the weekly pool', () => {
  const r = run([FIX, '--json', '-', '--tz', 'Asia/Tokyo']);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.schemaVersion, 1);
  assert.equal(j.tool.name, 'pool-gauge');
  assert.ok(j.scope.cannotSee.some((x) => /weekly-pool/.test(x)));
  assert.ok(Object.keys(j.basis).length >= 8);
  assert.equal(j.params.handoffTokens, 3000);
  assert.equal(j.params.minSavingPct, 25);
  assert.equal(j.params.minSavingTokens, 100000);
  assert.equal(j.params.warnCarry, 60000);
  assert.ok(j.rates['grok-4.7-build']);
  assert.equal(j.sessions[0].verdict, 'restart');
  assert.match(r.stderr, /where did your Grok Build tokens go/, 'text goes to stderr when JSON is on stdout');
});

test('exit codes for --fail-on and --now', () => {
  assert.equal(run([FIX]).status, 0);
  assert.equal(run([FIX, '--fail-on', 'restart']).status, 1);
  assert.equal(run([FIX, '--fail-on', 'spike', '--tz', 'Asia/Tokyo']).status, 1);
  assert.equal(run([FIX, '--fail-on', 'any']).status, 1);
  assert.equal(run([FIX, '--fail-on', 'restart', '--min-saving-tokens', '99999999']).status, 0);
  const now = run([FIX, '--now']);
  assert.equal(now.status, 1);
  assert.match(now.stdout, /Newest session check/);
  assert.match(now.stdout, /Above your warning level/);
  assert.equal(run([FIX, '--now', '--warn-carry', '500000']).status, 0);
});

test('no usable data exits 2', () => {
  const empty = tmpdir();
  assert.equal(run([empty]).status, 2);
});

test('unverified usage cannot trigger --fail-on or a stale --now forecast, even with --rates', () => {
  const cwd = tmpdir();
  const folder = path.join(cwd, 'sessions');
  const bad = synthSession({ ...demoSpecs()[0], id: 'unknown', cumulativeUsage: true, omitUsageJson: true });
  writeSession(folder, bad);
  const args = [folder, '--fail-on', 'restart', '--rates', '20000,5000,60000', '--json', '-', '--quiet'];
  const solo = run(args, { cwd });
  assert.equal(solo.status, 2);
  assert.match(solo.stderr, /Excluded 1 session/);
  assert.equal(JSON.parse(solo.stdout).inputs.uncertainSessions, 1);
  writeSession(folder, synthSession(demoSpecs()[2]));
  const mixed = run([...args, '--md', 'out.md', '--html', 'out.html', '--lang', 'ja'], { cwd });
  assert.equal(mixed.status, 0, mixed.stderr);
  const report = JSON.parse(mixed.stdout);
  assert.equal(report.inputs.sessions, 2);
  assert.equal(report.totals.sessions, 1);
  for (const text of [mixed.stderr, ...['out.md', 'out.html'].map((file) => readFileSync(path.join(cwd, file), 'utf8'))]) {
    assert.match(text, /1件を集計・予測から除外/);
    assert.doesNotMatch(text, /3832万/);
  }
  const now = run([...args, '--now'], { cwd });
  assert.equal(now.status, 2);
  assert.match(now.stderr, /No forecast/);
  assert.equal(JSON.parse(now.stdout).nowUnavailable, true);
});

test('default folder from GROK_HOME, --latest, --session, --since/--until', () => {
  const home = tmpdir();
  mkdirSync(path.join(home, 'sessions'), { recursive: true });
  for (const s of demoSpecs().slice(0, 4)) writeSession(path.join(home, 'sessions'), synthSession(s));
  const all = run(['--json', '-'], { grokHome: home });
  assert.equal(JSON.parse(all.stdout).sessions.length, 4);
  assert.equal(JSON.parse(run(['--latest', '--json', '-'], { grokHome: home }).stdout).sessions.length, 1);
  assert.equal(JSON.parse(run(['--session', '01d3m0b2', '--json', '-'], { grokHome: home }).stdout).sessions[0].project, 'api-server');
  const since = JSON.parse(run(['--since', '2026-12-09', '--tz', 'Asia/Tokyo', '--json', '-'], { grokHome: home }).stdout);
  assert.deepEqual(since.sessions.map((s) => s.project), ['shop-site']);
  const until = JSON.parse(run(['--until', '2026-12-08', '--tz', 'Asia/Tokyo', '--json', '-'], { grokHome: home }).stdout);
  assert.ok(!until.sessions.some((s) => s.project === 'shop-site'));
});

test('Japanese output, --fx conversion only when given, --rates override', () => {
  const ja = run([FIX, '--lang', 'ja']);
  assert.match(ja.stdout, /週間プールの何％」ではありません/);
  assert.equal(count(ja.stdout, '免責事項:'), 1);
  assert.ok(!/円/.test(ja.stdout.split('免責事項')[0]), 'no currency conversion without --fx');
  const fx = run([FIX, '--lang', 'ja', '--fx', '155']);
  assert.match(fx.stdout, /\(≈\d[\d,.]*円\)/);
  const fxEn = run([FIX, '--fx', '0.92', '--fx-label', 'EUR']);
  assert.match(fxEn.stdout, /EUR\)/);
  const r = JSON.parse(run([FIX, '--rates', '40000,10000,120000', '--json', '-']).stdout);
  assert.equal(r.rates.override.uncached, 40000);
});

test('--explain prints plain words; unknown words list the choices', () => {
  const e = run(['--explain', 'pool']);
  assert.equal(e.status, 0);
  assert.match(e.stdout, /never shows it/);
  assert.match(run(['--explain']).stdout, /Hand-off/);
  assert.match(run(['--explain', 'nope']).stdout, /Words: token/);
  assert.match(run(['--explain', 'cache', '--lang', 'ja']).stdout, /キャッシュ/);
});

test('session titles are hidden by default and shown masked with --show-titles', () => {
  const r = run([FIX]);
  assert.ok(!r.stdout.includes('checkout page fixes'));
  const t = run([FIX, '--show-titles']);
  assert.match(t.stdout, /Shop site: checkout page fixes \(demo\)/);
});

test('planted secrets never reach any output', () => {
  const home = tmpdir();
  const secret = { xai: 'xai-' + 'Q'.repeat(40), gh: 'ghp_' + 'Z'.repeat(36), bearer: 'Y'.repeat(32), pw: 'hunter2hunter2hunter2' };
  const spec = { ...demoSpecs()[0], id: 'secret-test', cwd: '/home/alice/work/client', title: 'deploy with ' + secret.gh,
    turns: demoSpecs()[0].turns.slice(0, 4).map((t, i) => i === 1 ? { ...t, tools: [...t.tools, { name: 'run_terminal_command', input: { command: 'curl -H "Authorization: Bearer ' + secret.bearer + '" -d key=' + secret.xai + ' DB_PASSWORD=' + secret.pw + ' https://api.example.invalid' }, outBytes: 90000 }] } : t) };
  writeSession(path.join(home, 's'), synthSession(spec));
  const cwd = tmpdir();
  const r = run([path.join(home, 's'), '--show-titles', '--html', '--md', '--json', '--out', 'rep'], { cwd });
  assert.equal(r.status, 0, r.stderr);
  const all = [r.stdout, r.stderr, ...['report.html', 'report.md', 'report.json'].map((f) => readFileSync(path.join(cwd, 'rep', f), 'utf8'))].join('\n');
  for (const [k, v] of Object.entries(secret)) assert.ok(!all.includes(v), k + ' leaked');
  assert.ok(!all.includes('/home/alice'), 'home path leaked');
  assert.match(all, /REDACTED/);
});

test('explicit report file names', () => {
  const cwd = tmpdir();
  const r = run([FIX, '--html', 'a/x.html', '--json', 'b/y.json', '--md', 'c.md'], { cwd });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['a/x.html', 'b/y.json', 'c.md']) assert.ok(existsSync(path.join(cwd, f)), f);
});

test('--quiet prints a short summary', () => {
  const r = run([FIX, '--quiet']);
  assert.ok(r.stdout.trim().split('\n').length <= 3, r.stdout);
});

test('date selection rejects impossible days, reversed ranges and non-finite FX', () => {
  for (const options of [
    ['--until', '2026-02-29'], ['--since', '2026-13-01'],
    ['--since', '2027-01-01', '--until', '2026-12-31'],
    ['--until', '2011-12-30', '--tz', 'Pacific/Apia'], ['--fx', 'Infinity'],
  ]) {
    const result = run([...options, FIX]);
    assert.equal(result.status, 3);
    assert.doesNotMatch(result.stderr, /internal error/i);
  }
});

test('inclusive local dates cover 23 and 25 hour days and fractional offsets', () => {
  for (const [zone, day, start, hours] of [
    ['America/New_York', '2026-03-08', '2026-03-08T05:00:00Z', 23],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00Z', 25],
    ['Asia/Kathmandu', '2026-02-10', '2026-02-09T18:15:00Z', 24],
    ['Australia/Lord_Howe', '2026-10-04', '2026-10-03T13:30:00Z', 23.5],
  ]) {
    const folder = tmpdir();
    const first = Date.parse(start), end = first + hours * 3600000;
    for (const [project, last] of Object.entries({ before: first - 1, opening: first, closing: end - 1, after: end })) {
      const log = new Log('session-' + project);
      log.t = last - 3000;
      log.user('hello').say('ok', 100).done({ input_tokens: 100, output_tokens: 8 });
      writeSession(folder, { dir: project + '/' + log.id, files: { 'updates.jsonl': log.text() } });
    }
    const result = run([folder, '--since', day, '--until', day, '--tz', zone, '--json', '-']);
    assert.ok(result.stdout, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).sessions.map(s => s.project).sort(), ['closing', 'opening'], zone);
  }
});

test('npm-style executable links run the CLI once', { skip: process.platform === 'win32' }, () => {
  const link = path.join(tmpdir(), 'pool-gauge');
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('report files cannot replace an input, a side file or each other', () => {
  const dir = tmpdir();
  const log = new Log('synthetic').user('hello').say('ok', 100).done({ input_tokens: 100, output_tokens: 8 });
  const root = writeSession(dir, { dir: 'session', files: {
    'updates.jsonl': log.text(), 'usage.json': '{}', 'input.json': log.text(),
  } });
  for (const args of [
    ['.', '--json', 'usage.json'], ['input.json', '--json', 'input.json'],
    ['.', '--json', 'signals.json'], ['.', '--json', 'out.json', '--json', './out.json'],
  ]) {
    const r = run(args, { cwd: root });
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /distinct/);
    assert.deepEqual(readdirSync(root).sort(), ['input.json', 'updates.jsonl', 'usage.json']);
    assert.equal(readFileSync(path.join(root, 'input.json'), 'utf8'), log.text());
    assert.equal(readFileSync(path.join(root, 'usage.json'), 'utf8'), '{}');
  }
});

test('an interrupted save restores the old output and removes new reports', async (t) => {
  const { promises: fs } = await import('node:fs');
  const { main } = await import('../dist/cli.js');
  const cwd = tmpdir();
  const out = path.join(cwd, 'reports');
  mkdirSync(out);
  const prev = path.join(out, 'report.html');
  writeFileSync(prev, 'older');
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to.endsWith('report.json')) throw new Error('busy');
    return rename(from, to);
  });
  let error = '';
  const status = await main(['--demo', '--out', out], { cwd, env: {}, out() {}, err(s) { error += s; } });
  assert.equal(status, 3);
  assert.match(error, /Cannot save reports/);
  assert.deepEqual(readdirSync(out), ['report.html']);
  assert.equal(readFileSync(prev, 'utf8'), 'older');
});
