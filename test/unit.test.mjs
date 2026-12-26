import test from 'node:test';
import assert from 'node:assert/strict';
import { parseText, dropPlaceholder, fitRates, mask, maskDeep, analyze, DEFAULT_PARAMS, DISCLAIMER_EN, DISCLAIMER_JA } from '../dist/index.js';
import { fmtTok, fmtUsd, GLOSSARY, T } from '../dist/i18n.js';
import { dayKey, commandLabel } from '../dist/analyze.js';
import { Log, usage } from './helpers.mjs';

const P = { ...DEFAULT_PARAMS, tz: 'UTC' };

test('parser: turns, usage, counter, tool calls; prompt text is not kept', () => {
  const log = new Log().user('please fix the secret thing').say('ok', 1300).think(16000).read('/w/a.ts', 'x'.repeat(400), 16000).think(16500).bash('npm test', 0, 'ok', 16500).say('done', 16800)
    .done(usage(48000, 30000, 900, 3, 'grok-4.7-build'));
  const s = parseText(log.text());
  assert.equal(s.turns.length, 1);
  const t = s.turns[0];
  assert.equal(t.promptChars, 'please fix the secret thing'.length);
  assert.deepEqual(t.ctx, [16000, 16000, 16000, 16500, 16500, 16500, 16800]);
  assert.equal(t.usage.inputTokens, 48000);
  assert.equal(t.usage.byModel['grok-4.7-build'].costUsdTicks, t.usage.costUsdTicks);
  assert.equal(t.tools.length, 2);
  assert.equal(t.tools[0].isRead, true);
  assert.equal(t.tools[0].path, '/w/a.ts');
  assert.equal(t.tools[0].outBytes, 400);
  assert.equal(t.tools[1].isShell, true);
  assert.equal(s.usageSemantics, 'per-turn');
  assert.ok(!JSON.stringify(s).includes('secret thing'), 'prompt text must not be stored');
});

test('parser: BOM, CRLF, blank lines, a bad middle line and a truncated last line', () => {
  const log = new Log().user('a').say('b', 1000).think(15000).done(usage(15000, 0, 10, 1));
  const lines = log.text().trim().split('\n');
  const text = '\uFEFF' + lines[0] + '\r\n\r\n{bad json\r\n' + lines.slice(1).join('\r\n') + '\r\n{"truncated":';
  const s = parseText(text);
  assert.equal(s.badLines, 1);
  assert.equal(s.truncatedTail, true);
  assert.equal(s.turns[0].usage.inputTokens, 15000);
});

test('parser: works without timestamp_us (older lines) and orders by line', () => {
  const log = new Log().user('a').say('b', 1000).think(15000).done(usage(15000, 0, 10, 1));
  const text = log.lines.map((l) => { const o = JSON.parse(l); delete o.timestamp_us; return JSON.stringify(o); }).join('\n');
  const s = parseText(text);
  assert.ok(s.turns[0].startMs > 0);
  assert.equal(s.turns[0].endMs % 1000, 0);
});

test('placeholder rule: first counter value under 25% of the next one is dropped', () => {
  assert.deepEqual(dropPlaceholder([1284, 1284, 16065, 16086]), [16065, 16086]);
  assert.deepEqual(dropPlaceholder([15000, 16000]), [15000, 16000]);
  assert.deepEqual(dropPlaceholder([5000]), [5000]);
  assert.deepEqual(dropPlaceholder([]), []);
});

test('rewind marker: turns at or after the target prompt are marked rewound', () => {
  const log = new Log().user('one').say('x', 1000).think(15000).done(usage(15000, 0, 10, 1))
    .user('two').think(16000).done(usage(16000, 12000, 10, 1))
    .rewind(1)
    .user('two again').think(15500).done(usage(15500, 12000, 10, 1));
  const s = parseText(log.text());
  assert.equal(s.rewinds, 1);
  assert.deepEqual(s.turns.map((t) => t.rewound), [false, true, false]);
  const r = analyze([s], P).sessions[0];
  assert.equal(r.rewound.turns, 1);
  assert.equal(r.rewound.inputTokens, 16000);
  assert.equal(r.activeTurns, 2);
});

test('cancelled turn: usage is still counted', () => {
  const log = new Log().user('go').say('x', 1000).think(15000).done(usage(60000, 40000, 100, 4), 'cancelled');
  const r = analyze([parseText(log.text())], P).sessions[0];
  assert.equal(r.cancelled.turns, 1);
  assert.equal(r.cancelled.inputTokens, 60000);
});

test('usage.json per-turn rows win; cumulative turn_completed is detected', () => {
  const u1 = usage(20000, 0, 100, 1), u2 = usage(30000, 20000, 100, 1);
  const cum2 = Object.fromEntries(Object.keys(u2).map((k) => [k, u1[k] + u2[k]]));
  const log = new Log().user('a').say('x', 1000).think(15000).done(u1).user('b').think(20000).done(cum2);
  const s = parseText(log.text(), { usageJson: { sessionId: 'sess-0001', turns: [u1, u2] } });
  assert.equal(s.usageSource, 'usage.json');
  assert.equal(s.usageSemantics, 'per-turn');
  assert.equal(s.turns[1].usage.inputTokens, 30000);
  assert.ok(s.warnings.some((w) => /cumulative/.test(w)));
});

test('usage semantics: totals-only usage.json decides per-turn vs cumulative; none → unknown', () => {
  const u1 = usage(20000, 0, 100, 1), u2 = usage(30000, 20000, 100, 1);
  const cum2 = Object.fromEntries(Object.keys(u2).map((k) => [k, u1[k] + u2[k]]));
  const mk = (second) => new Log().user('a').say('x', 1000).think(15000).done(u1).user('b').think(20000).done(second).text();
  const perTurn = parseText(mk(u2), { usageJson: { session: Object.fromEntries(Object.keys(u2).map((k) => [k, u1[k] + u2[k]])) } });
  assert.equal(perTurn.usageSemantics, 'per-turn');
  const cumulative = parseText(mk(cum2), { usageJson: { session: cum2 } });
  assert.equal(cumulative.usageSemantics, 'cumulative-converted');
  assert.equal(cumulative.turns[1].usage.inputTokens, 30000);
  const unknown = parseText(mk(u2));
  assert.equal(unknown.usageSemantics, 'unknown');
  assert.equal(analyze([unknown], P).sessions[0].verdict, 'not-enough-data');
});

test('usage.json from another session is ignored', () => {
  const log = new Log('sess-A').user('a').say('x', 1000).think(15000).done(usage(15000, 0, 10, 1));
  const s = parseText(log.text(), { usageJson: { sessionId: 'sess-B', turns: [usage(1, 0, 1, 1)] } });
  assert.equal(s.turns[0].usage.inputTokens, 15000);
  assert.ok(s.warnings.some((w) => /another session/.test(w)));
});

test('numbered usage.json rows recover missing usage without shifting later turns', () => {
  const a = usage(300000, 120000, 200, 4), b = usage(40000, 10000, 300, 2), c = usage(70000, 20000, 100, 3);
  const log = new Log().user('a').think(15000).done(a).user('b').think(20000).done().user('c').think(25000).done(c);
  const parse = (turns) => parseText(log.text(), { usageJson: { turns } });
  const rows = [a, b, c].map((u, i) => ({ turnNumber: i + 1, ...u }));
  const recovered = parse([rows[2], rows[0], rows[1]]);
  assert.equal(recovered.usageSource, 'usage.json');
  assert.deepEqual(recovered.turns.map((t) => t.usage.inputTokens), [300000, 40000, 70000]);
  assert.equal(analyze([recovered], P).totals.inputTokens, 410000);
  for (const broken of [[a, b], [rows[0], rows[0], rows[2]], [a, rows[1], c], [a, { ...b, costUsdTicks: -1 }, c]]) {
    const s = parse(broken);
    assert.equal(s.usageSemantics, 'unknown');
    assert.deepEqual(s.turns.map((t) => t.usage?.inputTokens), [300000, undefined, 70000]);
  }
});

test('a session total reconciles cumulative side rows and rejects impossible deltas', () => {
  const first = usage(20000, 5000, 200, 1);
  const total = usage(50000, 20000, 300, 2);
  const parse = (end) => {
    const log = new Log().user('a').think(15000).done(first).user('b').think(20000).done(end);
    return parseText(log.text(), { usageJson: { turns: [first, end], session: end } });
  };
  const s = parse(total);
  assert.equal(s.usageSemantics, 'cumulative-converted');
  assert.equal(s.turns[1].usage.inputTokens, 30000);
  assert.equal(analyze([s], P).totals.costUsdTicks, total.costUsdTicks);
  for (const invalid of [{ outputTokens: 180, reasoningTokens: 170 }, { cachedReadTokens: 39000 }, { reasoningTokens: 280 }, { modelCalls: 0 }]) {
    const bad = parse({ ...total, ...invalid });
    assert.equal(bad.usageSemantics, 'unknown');
    assert.equal(analyze([bad], P).inputs.uncertainSessions, 1);
  }
});

test('images: ACP image blocks are counted with their byte size; unknown large base64 is reported', () => {
  const img = 'A'.repeat(4000);
  const log = new Log().user('see', [{ type: 'text', text: 'see' }, { type: 'image', mimeType: 'image/png', data: img }]).say('x', 1000).think(15000)
    .tool('browser_screenshot', { url: 'http://localhost' }, { status: 'completed', content: [{ type: 'image', mimeType: 'image/png', data: img }] }, 15000)
    .tool('weird', {}, { status: 'completed', rawOutput: { blob: 'QUJD'.repeat(20000) } }, 15000)
    .done(usage(30000, 0, 10, 2));
  const s = parseText(log.text());
  const t = s.turns[0];
  assert.equal(t.userImages, 1);
  assert.equal(t.userImageBytes, 3000);
  assert.equal(t.tools[0].imageCount, 1);
  assert.equal(t.unrecognisedLargePayloads, 1);
  const r = analyze([s], P).sessions[0];
  assert.equal(r.images.count, 2);
});

test('rate fit: exact recovery, rejection of too few or degenerate rows', () => {
  const rows = [[59387, 132480, 4457], [28154, 109568, 4670], [10000, 0, 300], [5000, 20000, 900]].map(([u, c, o]) => [u, c, o, u * 20000 + c * 5000 + o * 60000]);
  const r = fitRates(rows);
  assert.deepEqual([r.uncached, r.cached, r.output, r.maxRelResidual], [20000, 5000, 60000, 0]);
  assert.equal(fitRates(rows.slice(0, 2)), null);
  assert.equal(fitRates([[1, 1, 1, 10], [2, 2, 2, 20], [3, 3, 3, 30]]), null, 'collinear rows cannot pin down three rates');
  const noisy = rows.map((x, i) => [x[0], x[1], x[2], x[3] * (i % 2 ? 1.2 : 0.8)]);
  assert.equal(fitRates(noisy), null, 'inexact data must not produce rates');
});

test('mask: secrets, e-mail and home folders are hidden', () => {
  const s = 'key xai-' + 'a'.repeat(30) + ' gh ghp_' + 'b'.repeat(36) + ' sk-proj-' + 'c'.repeat(24) + ' Authorization: Bearer ' + 'd'.repeat(30) + ' mail me@example.com path /home/alice/x API_KEY=hunter2hunter2';
  const m = mask(s);
  for (const leak of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd', 'me@example.com', '/home/alice', 'hunter2']) assert.ok(!m.includes(leak), leak + ' leaked: ' + m);
  assert.deepEqual(maskDeep({ a: ['/Users/bob/z'], n: 5 }), { a: ['~/z'], n: 5 });
});

test('number formats (EN/JA) and money', () => {
  assert.equal(fmtTok(1234, 'en'), '1,234');
  assert.equal(fmtTok(56789, 'en'), '56.8k');
  assert.equal(fmtTok(3417127, 'en'), '3.42M');
  assert.equal(fmtTok(100_000_000, 'en'), '100M');
  assert.equal(fmtTok(1_000_000_000, 'en'), '1000M');
  assert.equal(fmtTok(3417127, 'ja'), '342万');
  assert.equal(fmtTok(56789, 'ja'), '5.7万');
  assert.equal(fmtUsd(0.0276), '$0.03');
  assert.equal(fmtUsd(0.0012), '$0.0012');
  assert.equal(fmtUsd(3.27), '$3.27');
});

test('shell commands are shown by program and sub-command only', () => {
  assert.equal(commandLabel('npm run lint'), 'npm run lint');
  assert.equal(commandLabel('python3 -c "print(open(\'keys/server.pem\').read())"'), 'python3 -c …');
  assert.equal(commandLabel('curl -H "Authorization: Bearer abc" https://x'), 'curl -H …');
  assert.equal(commandLabel('./deploy.sh --prod'), 'command …');
});

test('day keys follow the chosen time zone', () => {
  const ms = Date.UTC(2026, 11, 1, 16, 0, 0); // 01:00 on Dec 2 in Tokyo
  assert.equal(dayKey(ms, 'UTC'), '2026-12-01');
  assert.equal(dayKey(ms, 'Asia/Tokyo'), '2026-12-02');
});

test('i18n: EN and JA string tables and glossaries have the same keys', () => {
  assert.deepEqual(Object.keys(T.en).sort(), Object.keys(T.ja).sort());
  assert.deepEqual(GLOSSARY.en.map((g) => g[0]), GLOSSARY.ja.map((g) => g[0]));
});

test('disclaimer: one paragraph each, covers as-is, change, pool, estimate, secrets and liability', () => {
  for (const w of ['as is', 'change', 'weekly pool', 'estimates', 'API keys', 'no liability']) assert.ok(DISCLAIMER_EN.includes(w), w);
  for (const w of ['無保証', '変わる', '週間プール', '見積もり', 'APIキー', '一切責任を負いません']) assert.ok(DISCLAIMER_JA.includes(w), w);
  assert.ok(!DISCLAIMER_EN.includes('\n') && !DISCLAIMER_JA.includes('\n'));
});
