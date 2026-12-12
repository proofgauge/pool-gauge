// Local smoke test on YOUR real Grok Build sessions (~/.grok/sessions or GROK_HOME).
// Prints aggregate numbers and pass/fail checks only. It never prints or saves prompt text, paths or titles,
// and it writes nothing to disk. Not run in CI (CI has no real sessions).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyze, DEFAULT_PARAMS, defaultSessionsDir, findSessionFiles, loadSession, renderHtml, renderJson, renderMarkdown, renderText } from '../dist/index.js';

const root = process.argv[2] || defaultSessionsDir();
const files = await findSessionFiles(root);
const checks = [];
const ok = (name, pass, detail = '') => { checks.push({ name, pass, detail }); };
const sessions = []; let errors = 0;
for (const f of files) { try { sessions.push(await loadSession(f.file)); } catch { errors++; } }
ok('every updates.jsonl parsed without an exception', errors === 0, files.length + ' files, ' + errors + ' errors');
const badLines = sessions.reduce((a, s) => a + s.badLines, 0);
ok('no unreadable lines', badLines === 0, String(badLines));
const turns = sessions.flatMap((s) => s.turns);
const withUsage = turns.filter((t) => t.usage);
ok('every completed turn has usage', turns.filter((t) => t.completed).every((t) => t.usage), withUsage.length + '/' + turns.length + ' turns');
// usage.json vs updates.jsonl
let same = 0, diff = 0;
for (const f of files) {
  try {
    const uj = JSON.parse(readFileSync(path.join(path.dirname(f.file), 'usage.json'), 'utf8'));
    const lines = readFileSync(f.file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const tc = lines.filter((o) => o.params?.update?.sessionUpdate === 'turn_completed').map((o) => o.params.update.usage);
    const rows = uj.turns || [];
    const keys = ['inputTokens', 'outputTokens', 'cachedReadTokens', 'reasoningTokens', 'modelCalls', 'costUsdTicks'];
    if (rows.length === tc.length && rows.every((r, i) => keys.every((k) => r[k] === tc[i][k]))) same++; else diff++;
  } catch { diff++; }
}
ok('usage.json turns == turn_completed.usage', diff === 0, same + ' same, ' + diff + ' different/missing');
const inv = withUsage.every((t) => t.usage.cachedReadTokens <= t.usage.inputTokens && t.usage.reasoningTokens <= t.usage.outputTokens);
ok('cached <= input and reasoning <= output on every turn', inv);
const rep = analyze(sessions, { ...DEFAULT_PARAMS, tz: 'UTC' });
const rates = Object.entries(rep.rates).map(([k, r]) => k + ' ' + r.uncached + '/' + r.cached + '/' + r.output + ' ticks, residual ' + r.maxRelResidual);
ok('rate fit found for every billed model', Object.keys(rep.rates).length > 0, rates.join('; '));
const ctxMatch = sessions.filter((s) => s.meta.contextTokensUsed !== undefined && s.turns.length && s.turns[s.turns.length - 1].ctx.slice(-1)[0] === s.meta.contextTokensUsed).length;
ok('context counter end == signals.contextTokensUsed (most sessions)', ctxMatch >= Math.floor(sessions.length * 0.9), ctxMatch + '/' + sessions.length);
const single = sessions.filter((s) => s.turns.length === 1).length;
const singleVerdicts = rep.sessions.filter((r) => r.activeTurns === 1).map((r) => r.verdict);
ok('single-turn sessions never get restart advice', singleVerdicts.every((v) => v !== 'restart'), single + ' single-turn sessions; verdicts: ' + JSON.stringify(singleVerdicts.reduce((a, v) => ((a[v] = (a[v] || 0) + 1), a), {})));
// leak canaries: random long strings taken from the real logs must not appear in any output
const outputs = [renderText(rep, 'en'), renderText(rep, 'ja'), renderMarkdown(rep, 'en'), renderHtml(rep, 'ja'), renderJson(rep)].join('\n');
const canaries = [];
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (const f of files) {
  const lines = readFileSync(f.file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  for (const o of lines) {
    const u = o.params?.update; if (!u) continue;
    const texts = [];
    if (u.sessionUpdate === 'user_message_chunk' || u.sessionUpdate === 'agent_message_chunk') texts.push(u.content?.text || '');
    if (u.rawOutput?.Content?.content) texts.push(u.rawOutput.Content.content);
    if (u.rawOutput?.output_for_prompt) texts.push(u.rawOutput.output_for_prompt);
    for (const t of texts) if (t.length >= 40 && rnd() < 0.25) { const i = Math.floor(rnd() * (t.length - 24)); const c = t.slice(i, i + 24); if (/\S{3}/.test(c) && !/^[\s\d.,:%$()-]+$/.test(c)) canaries.push(c); }
  }
}
const leaked = canaries.filter((c) => outputs.includes(c));
ok('no canary text from real logs appears in any output', leaked.length === 0, canaries.length + ' canaries checked, ' + leaked.length + ' found');
ok('no home folder path in any output', !outputs.includes(process.env.HOME || '/nonexistent-home'), '');
console.log('pool-gauge real-session smoke test');
console.log('sessions: ' + sessions.length + ' · turns: ' + turns.length + ' · single-turn: ' + single + ' · multi-turn: ' + (sessions.length - single));
console.log('totals: input ' + rep.totals.inputTokens + ' · cached ' + rep.totals.cachedReadTokens + ' (' + (100 * rep.totals.cacheRatio).toFixed(1) + '%) · output ' + rep.totals.outputTokens + ' · API-equivalent $' + (rep.totals.costUsdTicks / 1e10).toFixed(2));
console.log('input split: baseline ' + rep.totals.parts.baseline + ' · carried ' + rep.totals.parts.history + ' · work ' + rep.totals.parts.work);
console.log('baselines: min ' + Math.min(...rep.sessions.map((r) => r.baseline ?? Infinity)) + ' · max ' + Math.max(...rep.sessions.map((r) => r.baseline ?? 0)));
console.log('cancelled turns: ' + rep.sessions.reduce((a, r) => a + r.cancelled.turns, 0) + ' ($' + (rep.totals.cancelledTicks / 1e10).toFixed(3) + ')');
for (const c of checks) console.log((c.pass ? 'PASS ' : 'FAIL ') + c.name + (c.detail ? ' — ' + c.detail : ''));
process.exit(checks.every((c) => c.pass) ? 0 : 1);
