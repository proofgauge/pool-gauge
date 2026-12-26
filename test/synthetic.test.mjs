// Multi-turn behaviour, verified on SYNTHETIC sessions (real local sessions are all single-turn).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, analyzeSession, nowCheck, parseText, synthSession, demoSpecs, demoFiles, DEFAULT_PARAMS, findSessionFiles, loadSession, SYNTH_BASELINE } from '../dist/index.js';
import { Log, usage, workedExample, tmpdir, writeSession } from './helpers.mjs';

const P = { ...DEFAULT_PARAMS, tz: 'Asia/Tokyo' };
const here = path.dirname(fileURLToPath(import.meta.url));
const sideOf = (f) => ({ usageJson: f.files['usage.json'] && JSON.parse(f.files['usage.json']), signals: JSON.parse(f.files['signals.json']), summary: JSON.parse(f.files['summary.json']) });
const parseSynth = (f) => parseText(f.files['updates.jsonl'], sideOf(f), f.dir + '/updates.jsonl', { id: f.dir.split('/')[1], project: 'p' });

test('worked example from the design: X, savings, first worthwhile restart (turn 5), best (turn 7), best by $ (turn 6)', () => {
  const { log, rows, B, side } = workedExample();
  const rep = analyze([parseText(log.text(), side)], { ...P, tz: 'UTC' });
  const r = rep.sessions[0];
  assert.equal(r.baseline, B);
  assert.deepEqual(rep.rates.unknown && [rep.rates.unknown.uncached, rep.rates.unknown.cached, rep.rates.unknown.output], [20000, 5000, 60000]);
  const cf = r.counterfactual;
  const byN = Object.fromEntries(cf.candidates.map((c) => [c.N, c]));
  // values from the design document table
  assert.deepEqual([byN[3].X, byN[3].savedTokens], [8800, 545600]);
  assert.deepEqual([byN[4].X, byN[4].savedTokens], [15800, 900600]);
  assert.deepEqual([byN[5].X, byN[5].savedTokens], [23800, 1213800]);
  assert.deepEqual([byN[6].X, byN[6].savedTokens], [32800, 1443200]);
  assert.deepEqual([byN[7].X, byN[7].savedTokens], [42800, 1540800]);
  assert.equal(cf.penaltyTicks, (15200 + 3000) * 20000);
  // gross $ for N=6 in the design: $1.2047 → net = gross − penalty
  assert.equal(Math.round((byN[6].netTicks + cf.penaltyTicks) / 1e6), 12047);
  assert.equal(cf.firstWorthwhile.N, 5);
  assert.equal(cf.best.N, 7);
  assert.equal(cf.bestByTicks.N, 6);
  assert.equal(r.verdict, 'restart');
  // no files were read, so conservative == optimistic
  for (const c of cf.candidates) assert.equal(c.savedTokensCons, c.savedTokens);
  // the decomposition adds up exactly on every turn
  for (const a of r.turns) assert.equal(a.parts.baseline + a.parts.history + a.parts.work, a.inputTokens);
  assert.equal(rows.length, 10);
});

test('fresh-start identity: X_N equals the history removed from every later call', () => {
  const { log, side } = workedExample();
  const r = analyze([parseText(log.text(), side)], { ...P, handoffTokens: 0 }).sessions[0];
  for (const c of r.counterfactual.candidates) {
    const prev = r.turns.find((a) => a.index === c.N - 1);
    assert.equal(c.X, prev.ctxEnd - r.baseline);
    const later = r.turns.filter((a) => a.index >= c.N);
    assert.equal(c.savedTokens, later.reduce((s, a) => s + a.modelCalls * c.X, 0));
  }
});

test('thresholds and hand-off size change the result as documented', () => {
  const { log, side } = workedExample();
  const s = parseText(log.text(), side);
  assert.equal(analyze([s], { ...P, minSavingPct: 40 }).sessions[0].counterfactual.firstWorthwhile.N, 6);
  assert.equal(analyze([s], { ...P, minSavingTokens: 2_000_000 }).sessions[0].counterfactual.firstWorthwhile, undefined);
  const big = analyze([s], { ...P, handoffTokens: 20000 }).sessions[0].counterfactual;
  assert.ok(big.candidates.every((c, i) => c.X <= analyze([s], P).sessions[0].counterfactual.candidates[i].X));
});

test('demo hero session: restart, cache drop after 52 min idle, re-read, retry loop, screenshots, cancelled turn, short-prompt-big-bill', () => {
  const files = demoFiles();
  const rep = analyze(files.map(parseSynth), P);
  const hero = rep.sessions.find((r) => r.id.includes('hero'));
  assert.equal(hero.verdict, 'restart');
  assert.equal(hero.activeTurns, 14);
  assert.equal(hero.baseline, SYNTH_BASELINE + Math.ceil(demoSpecs()[0].turns[0].prompt.length / 4), 'baseline + first prompt');
  const bust = hero.turns.filter((a) => a.cacheBust);
  assert.deepEqual(bust.map((a) => a.index), [8]);
  assert.ok(bust[0].gapSec >= 52 * 60 && bust[0].gapSec < 54 * 60);
  assert.ok(bust[0].bustExtraTicks > 0);
  assert.equal(hero.repeatedReads.count, 1, 'pricing.ts read twice without an edit in between');
  assert.deepEqual(hero.repeatedReads.files, ['src/pricing.ts']);
  assert.equal(hero.retryLoops.length, 1);
  assert.deepEqual([hero.retryLoops[0].turn, hero.retryLoops[0].calls], [10, 4]);
  assert.equal(hero.images.count, 3);
  assert.equal(hero.cancelled.turns, 1);
  assert.ok(hero.tinyPromptBigBills.includes(9));
  assert.ok(hero.counterfactual.firstWorthwhile.savedTokensCons <= hero.counterfactual.firstWorthwhile.savedTokens);
  assert.ok(hero.counterfactual.firstWorthwhile.R > 0, 'files read earlier are charged back in the conservative estimate');
  assert.ok(hero.carriedNow > 60000);
});

test('re-read after an edit is legitimate and not counted', () => {
  const log = new Log().user('a').say('x', 1000).think(15000).read('/p/a.ts', 'y'.repeat(4000), 15000).edit('/p/a.ts', 15000).read('/p/a.ts', 'y'.repeat(4000), 15000).think(17000).done(usage(47000, 30000, 100, 3))
    .user('b').think(17500).read('/p/a.ts', 'y'.repeat(4000), 17500).think(18500).done(usage(36000, 30000, 100, 2));
  const r = analyze([parseText(log.text())], P).sessions[0];
  assert.equal(r.repeatedReads.count, 1, 'only the read in turn 2 repeats an unchanged file');
});

test('a shell command that mentions a file also resets the re-read check', () => {
  const log = new Log().user('a').say('x', 1000).think(15000).read('/p/b.ts', 'y'.repeat(400), 15000).bash('sed -i s/x/y/ /p/b.ts', 0, '', 15000).read('/p/b.ts', 'y'.repeat(400), 15000).think(15600).done(usage(45000, 30000, 100, 3));
  assert.equal(analyze([parseText(log.text())], P).sessions[0].repeatedReads.count, 0);
});

test('rewound branch: excluded from the curve, counted as rewound spend (demo api-server)', () => {
  const api = demoFiles().find((f) => f.dir.includes('apisv'));
  const r = analyze([parseSynth(api)], P).sessions[0];
  assert.equal(r.turnsTotal, 4);
  assert.equal(r.activeTurns, 2);
  assert.equal(r.rewound.turns, 2);
  assert.ok(r.turns[3].ctxStart < r.turns[2].ctxEnd, 'context went back after the rewind');
  assert.equal(r.turns[2].carried, undefined, 'rewound turns are not part of the curve');
});

test('compaction: a context drop marks the turn and stops restart savings at that point', () => {
  const base = demoSpecs()[0];
  const spec = { ...base, id: 'compact-test', turns: base.turns.map((t, i) => (i === 9 ? { ...t, compactTo: 20000 } : t)) };
  const r = analyze([parseSynth(synthSession(spec))], P).sessions[0];
  assert.ok(r.turns[9].compactedBefore);
  assert.ok(r.compactions >= 1);
  const c = r.counterfactual.candidates.find((x) => x.N === 3);
  const untilCompaction = r.turns.filter((a) => a.index >= 3 && a.index < 10).reduce((s, a) => s + a.modelCalls * c.X, 0);
  assert.equal(c.savedTokens, untilCompaction);
  assert.ok(!r.counterfactual.candidates.some((x) => x.N === 10));
  assert.ok(r.counterfactual.candidates.some((x) => x.N === 11));
});

test('a restart at a compaction cannot save 224,000 tokens on 40,000 input', () => {
  const a = usage(300000, 120000, 200, 4), b = usage(40000, 10000, 300, 2);
  const log = new Log().user('a').think(15000).think(40000).think(130000).done(a).user('b').think(20000).done(b);
  const s = parseText(log.text(), { usageJson: { turns: [a, b] } });
  const r = analyze([s], P).sessions[0];
  assert.equal(r.turns[1].compactedBefore, true);
  assert.deepEqual(r.counterfactual.candidates, []);
  assert.equal(r.verdict, 'fine');
});

test('savings and costs respect paid history, missing context and the model at restart', () => {
  const a = usage(300000, 0, 200, 4, 'first'), b = usage(40000, 10000, 300, 2, 'second');
  const c = usage(200000, 0, 100, 2, 'third');
  const log = new Log().user('a').think(15000).think(40000).think(130000).done(a)
    .user('b').think(100000).done(b).user('c').think(100000).done(c);
  const rates = { first: { uncached: 20000, cached: 5000 }, second: { uncached: 4000, cached: 2000 }, third: { uncached: 2000, cached: 500 } };
  const s = parseText(log.text(), { usageJson: { turns: [a, b, c] } });
  const cf = analyzeSession(s, rates, P).counterfactual;
  const [before2, before3] = cf.candidates;
  assert.equal(before2.savedTokens, 4000 + 164000);
  assert.equal(before2.penaltyTicks, 18000 * 4000);
  assert.equal(before3.penaltyTicks, 18000 * 2000);
  assert.equal(cf.penaltyTicks, undefined, 'different models have different start costs');
  assert.equal(before2.netTicks, 4000 * 3500 + 164000 * 2000 - before2.penaltyTicks);
  s.turns[2].ctx = [];
  const missing = analyzeSession(s, rates, P);
  const [bounded] = missing.counterfactual.candidates;
  assert.equal(missing.counterfactual.candidates.length, 1);
  assert.equal(bounded.savedTokens, 4000);
  assert.equal(bounded.remainingInput, 240000);
  assert.equal(bounded.netTicksCons, 4000 * 3500 - bounded.penaltyTicks);
  assert.equal(nowCheck(missing, rates, P, s), undefined, 'do not project from a stale counter');
});

test('cumulative usage with no usage.json → unknown semantics, tokens only, no restart verdict', () => {
  const spec = { ...demoSpecs()[0], id: 'cum-test', cumulativeUsage: true, omitUsageJson: true };
  const r = analyze([parseSynth(synthSession(spec))], P).sessions[0];
  assert.equal(r.usageSemantics, 'unknown');
  assert.equal(r.counterfactual.dollarsShown, false);
  assert.deepEqual(r.counterfactual.candidates, []);
  assert.equal(r.verdict, 'not-enough-data');
});

test('unknown cumulative rows stay inspectable and cannot inflate verified totals, windows, spikes or rates', () => {
  const unverified = parseSynth(synthSession({ ...demoSpecs()[0], id: 'unverified', cumulativeUsage: true, omitUsageJson: true }));
  const good = demoFiles().slice(1).map(parseSynth);
  const before = analyze(good, P);
  const mixed = analyze([...good, unverified], P);
  assert.equal(mixed.inputs.uncertainSessions, 1);
  for (const key of ['totals', 'days', 'windows', 'spikeRule', 'rates']) assert.deepEqual(mixed[key], before[key], key);
  const raw = mixed.sessions.find((s) => s.id === 'unverified');
  assert.equal(raw.turns.at(-1).inputTokens, unverified.turns.at(-1).usage.inputTokens);
  assert.equal(nowCheck(raw, mixed.rates, P, unverified), undefined);
});

test('cumulative usage with usage.json → per-turn values restored', () => {
  const spec = { ...demoSpecs()[0], id: 'cum-test2', cumulativeUsage: true };
  const s = parseSynth(synthSession(spec));
  assert.equal(s.usageSource, 'usage.json');
  assert.equal(s.usageSemantics, 'per-turn');
  const plain = parseSynth(synthSession({ ...demoSpecs()[0], id: 'cum-test2' }));
  assert.deepEqual(s.turns.map((t) => t.usage.inputTokens), plain.turns.map((t) => t.usage.inputTokens));
});

test('fork: a warning about inherited history is shown', () => {
  const spec = { ...demoSpecs()[2], id: 'fork-test', parent: 'parent-session' };
  const r = analyze([parseSynth(synthSession(spec))], P).sessions[0];
  assert.ok(r.forked);
  assert.ok(r.warnings.some((w) => /forked/.test(w)));
});

test('spike rule: demo has 9 active days and one spike day; with fewer than 7 days no spike verdict', () => {
  const files = demoFiles();
  const rep = analyze(files.map(parseSynth), P);
  assert.equal(rep.spikeRule.applied, true);
  assert.equal(rep.days.length, 9);
  assert.deepEqual(rep.days.filter((d) => d.spike).map((d) => d.date), ['2026-12-09']);
  const few = analyze(files.slice(0, 8).map(parseSynth), P);
  assert.ok(few.days.length < 7);
  assert.equal(few.spikeRule.applied, false);
  assert.ok(few.days.every((d) => !d.spike));
  const w24 = rep.windows.find((w) => w.label === '24h');
  assert.equal(w24.top[0].id8, '01d3m0a1');
});

test('flat history: no spike when every day is the same', () => {
  const specs = Array.from({ length: 8 }, (_, d) => ({ ...demoSpecs()[2], id: 'flat-' + d, startMs: demoSpecs()[2].startMs + d * 86400000 }));
  const rep = analyze(specs.map((s) => parseSynth(synthSession(s))), P);
  assert.equal(rep.spikeRule.applied, true);
  assert.equal(rep.spikeRule.mad, 0);
  assert.ok(rep.days.every((d) => !d.spike));
});

test('property check on 60 seeded random sessions: sums, ranges and monotone estimates', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 60; k++) {
    const turns = Array.from({ length: 2 + Math.floor(rnd() * 12) }, (_, i) => ({
      calls: 1 + Math.floor(rnd() * 9), prompt: 'p'.repeat(5 + Math.floor(rnd() * 300)), cache: Math.round(rnd() * 90) / 100, outPerCall: 50 + Math.floor(rnd() * 500), gapMin: Math.floor(rnd() * 90),
      tools: Array.from({ length: Math.floor(rnd() * 5) }, (_, j) => (rnd() < 0.5 ? { name: 'read_file', input: { target_file: '/r/f' + Math.floor(rnd() * 4) + '.ts' }, outBytes: 200 + Math.floor(rnd() * 30000) } : { name: 'run_terminal_command', input: { command: 'npm test ' + j }, outBytes: 100 + Math.floor(rnd() * 8000), failed: rnd() < 0.3 })),
    }));
    const s = parseSynth(synthSession({ id: 'rand-' + k, cwd: '/r/p' + k, title: 't', startMs: Date.UTC(2026, 11, 1) + k * 3600000, turns }));
    const r = analyze([s], P).sessions[0];
    for (const a of r.turns) {
      if (!a.parts) continue;
      assert.equal(a.parts.baseline + a.parts.history + a.parts.work, a.inputTokens);
      assert.ok(a.parts.work >= 0 && a.parts.history >= 0 && a.cacheRatio >= 0 && a.cacheRatio <= 1);
    }
    const cands = r.counterfactual?.candidates ?? [];
    for (const c of cands) {
      assert.ok(c.savedTokensCons <= c.savedTokens && c.savedTokensCons >= 0 && c.Xcons <= c.X);
      assert.ok(c.savedTokens <= c.remainingInput && c.pct <= 100 && c.pctCons <= c.pct);
    }
    for (let i = 1; i < cands.length; i++) assert.ok(cands[i].X >= cands[i - 1].X, 'X never shrinks as context grows (no compaction here)');
    assert.equal(r.totals.costUsdTicks, s.turns.reduce((x, t) => x + t.usage.costUsdTicks, 0));
  }
});

test('committed demo fixtures match the generator byte for byte', () => {
  const root = path.join(here, '..', 'fixtures', 'demo', 'sessions');
  for (const f of demoFiles()) for (const [name, body] of Object.entries(f.files)) {
    assert.equal(readFileSync(path.join(root, ...f.dir.split('/'), name), 'utf8'), body, f.dir + '/' + name);
  }
});

test('reading the fixture folder from disk gives the same report as the in-memory demo', async () => {
  const root = path.join(here, '..', 'fixtures', 'demo', 'sessions');
  const found = await findSessionFiles(root);
  assert.equal(found.length, demoFiles().length);
  const disk = analyze(await Promise.all(found.map((f) => loadSession(f.file))), P);
  const mem = analyze(demoFiles().map(parseSynth), P);
  assert.equal(disk.totals.inputTokens, mem.totals.inputTokens);
  assert.equal(disk.totals.costUsdTicks, mem.totals.costUsdTicks);
  assert.deepEqual(disk.sessions.map((s) => s.verdict), mem.sessions.map((s) => s.verdict));
  assert.ok(disk.sessions.some((s) => s.project === 'shop-site'));
});

test('large log (about 40,000 lines) is read by streaming within a few seconds', async () => {
  const turns = Array.from({ length: 400 }, (_, i) => ({ calls: 8, prompt: 'step ' + i, cache: 0.85, outPerCall: 50, gapMin: 1, compactTo: i % 50 === 49 ? 30000 : undefined, tools: Array.from({ length: 30 }, (_, j) => ({ name: 'run_terminal_command', input: { command: 'echo ' + i + '-' + j }, outBytes: 200 })) }));
  const f = synthSession({ id: 'big', cwd: '/big/proj', title: 'big', startMs: Date.UTC(2026, 11, 1), turns });
  const dir = writeSession(tmpdir(), f);
  const t0 = Date.now();
  const s = await loadSession(path.join(dir, 'updates.jsonl'));
  const r = analyze([s], P);
  assert.equal(s.turns.length, 400);
  assert.ok(statSync(path.join(dir, 'updates.jsonl')).size > 5_000_000);
  assert.ok(Date.now() - t0 < 20000, 'took ' + (Date.now() - t0) + ' ms');
  assert.ok(r.sessions[0].compactions >= 7);
  assert.ok(readdirSync(dir).includes('usage.json'));
});
