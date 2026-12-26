import type { Candidate, Report, SessionReport, TurnA } from './analyze.js';
import { RULES } from './analyze.js';
import { DISCLAIMER_EN, DISCLAIMER_JA } from './disclaimer.js';
import { fmtGap, fmtPct, fmtTok, fmtUsd, GLOSSARY, REASON, T, VERDICT, type Lang } from './i18n.js';
import { maskDeep } from './mask.js';
import { ticksToUsd } from './rates.js';

export const disclaimer = (lang: Lang) => (lang === 'ja' ? DISCLAIMER_JA : DISCLAIMER_EN);

function money(ticks: number, rep: Report, lang: Lang): string {
  const usd = ticksToUsd(ticks);
  let s = fmtUsd(usd);
  if (rep.params.fx) {
    const v = usd * rep.params.fx;
    const label = rep.params.fxLabel || (lang === 'ja' ? '円' : 'JPY');
    s += ' (≈' + (v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString('en-US')) + (lang === 'ja' || label.length <= 1 ? '' : ' ') + label + ')';
  }
  return s;
}

/** The restart candidate to talk about: the first worthwhile one, else none. */
function restartOf(r: SessionReport): Candidate | undefined { return r.counterfactual?.firstWorthwhile; }

export function sessionFindings(r: SessionReport, rep: Report, lang: Lang): string[] {
  if (r.usageSemantics === 'unknown') return [REASON[lang]['usage-semantics']!];
  const t = T[lang];
  const out: string[] = [];
  const cf = r.counterfactual;
  const c = restartOf(r);
  const lastTurn = r.turns.filter((a) => !a.rewound && a.inputTokens > 0).pop()?.index ?? 0;
  if (c) {
    let line = t.restart(c.N, fmtTok(c.savedTokensCons, lang), fmtTok(c.savedTokens, lang), fmtPct(c.pctCons), fmtPct(c.pct), lastTurn);
    if (cf?.dollarsShown && c.netTicksCons !== undefined && c.netTicks !== undefined) line += ' ' + t.restartUsd(money(Math.max(0, c.netTicksCons), rep, lang), money(Math.max(0, c.netTicks), rep, lang)) + '.';
    out.push(line);
    if (cf?.best && cf.best.N !== c.N) out.push(t.best(cf.best.N) + ' (≈' + fmtTok(cf.best.savedTokensCons, lang) + '–' + fmtTok(cf.best.savedTokens, lang) + ')');
  }
  if (r.carriedNow !== undefined && r.carriedNow >= RULES.heavyCarry) out.push(t.carried(fmtTok(r.carriedNow, lang)));
  for (const a of r.turns.filter((x) => x.cacheBust)) out.push(t.bust(a.index, a.gapSec !== undefined ? fmtGap(a.gapSec, lang) : '') + (a.bustExtraTicks ? ' (+≈' + money(a.bustExtraTicks, rep, lang) + ')' : ''));
  if (r.repeatedReads.count) out.push(t.rereads(r.repeatedReads.count, r.repeatedReads.files.join(', '), fmtTok(r.repeatedReads.carryTokens, lang)));
  for (const l of r.retryLoops) out.push(t.loop(l.tool, l.calls, l.turn));
  if (r.tinyPromptBigBills.length) out.push(t.tiny(r.tinyPromptBigBills.join(', ')));
  const top = r.topItems[0];
  if (top && top.carryTokens >= RULES.heavyItemCarry) out.push(t.heavyItem(top.label, fmtTok(top.tokens, lang), top.carryCalls, fmtTok(top.carryTokens, lang)));
  if (r.images.count) out.push(t.images(r.images.count, Math.round(r.images.bytes / 1024).toLocaleString('en-US')));
  if (r.images.unrecognisedLargePayloads) out.push(t.unknownPayload(r.images.unrecognisedLargePayloads));
  if (r.cancelled.turns) out.push(t.cancelled(r.cancelled.turns, fmtTok(r.cancelled.inputTokens, lang)) + ' (' + money(r.cancelled.costUsdTicks, rep, lang) + ')');
  if (r.rewound.turns) out.push(t.rewound(r.rewound.turns, fmtTok(r.rewound.inputTokens, lang)) + ' (' + money(r.rewound.costUsdTicks, rep, lang) + ')');
  return out;
}

const flagged = (r: SessionReport) => r.usageSemantics !== 'unknown' && (r.verdict === 'restart' || r.verdict === 'heavy' || sessionHasNotes(r));
function sessionHasNotes(r: SessionReport): boolean { return r.cacheBusts > 0 || r.repeatedReads.count > 0 || r.cancelled.turns > 0 || r.rewound.turns > 0 || r.images.count > 0; }

function headline(rep: Report, lang: Lang): string[] {
  const t = T[lang]; const x = rep.totals;
  const lines = [t.summary(x.sessions, x.turns) + ' · ' + fmtTok(x.inputTokens, lang) + ' ' + t.input + ' (' + t.cached + ' ' + fmtPct(100 * x.cacheRatio) + ') · ' + fmtTok(x.outputTokens, lang) + ' ' + t.output + ' · ' + t.apiEq + ' ' + money(x.costUsdTicks, rep, lang)];
  const p = x.parts; const ps = p.baseline + p.history + p.work;
  if (ps) lines.push(t.whereWent + ': ' + t.partsShort.baseline + ' ' + fmtPct((100 * p.baseline) / ps) + ' · ' + t.partsShort.history + ' ' + fmtPct((100 * p.history) / ps) + ' · ' + t.partsShort.work + ' ' + fmtPct((100 * p.work) / ps));
  const rk = Object.entries(rep.rates);
  if (rk.length) lines.push(t.rates + ': ' + rk.map(([k, r]) => k + ' ' + fmtUsd(r.uncached / 1e4) + ' / ' + fmtUsd(r.cached / 1e4) + ' / ' + fmtUsd(r.output / 1e4) + (r.source === 'fit' ? ' (' + t.fitErr + ' ' + fmtPct(100 * r.maxRelResidual) + ')' : ' (--rates)')).join(' · '));
  else if (x.turns) lines.push(t.noRates);
  return lines;
}

function dayLines(rep: Report, lang: Lang): string[] {
  const t = T[lang];
  const out: string[] = [];
  if (!rep.days.length) return out;
  if (rep.spikeRule.applied) {
    for (const d of rep.days.filter((x) => x.spike)) {
      out.push(t.spikeLine(d.date, fmtTok(d.inputTokens, lang), fmtTok(rep.spikeRule.median, lang)));
      const p = d.parts; const ps = p ? p.baseline + p.history + p.work : 0;
      if (p && ps) out.push('  ' + t.partsShort.baseline + ' ' + fmtPct((100 * p.baseline) / ps) + ' · ' + t.partsShort.history + ' ' + fmtPct((100 * p.history) / ps) + ' · ' + t.partsShort.work + ' ' + fmtPct((100 * p.work) / ps));
    }
  } else {
    out.push(t.noSpikeRule(rep.spikeRule.activeDays));
    out.push(t.busiest + ': ' + [...rep.days].sort((a, b) => b.inputTokens - a.inputTokens || a.date.localeCompare(b.date)).slice(0, 3).map((d) => d.date + ' ' + fmtTok(d.inputTokens, lang)).join(' · '));
  }
  for (const w of rep.windows) if (w.inputTokens) out.push(t.window(t.win[w.label] ?? w.label, fmtTok(w.inputTokens, lang)) + ' ' + w.top.slice(0, 3).map((x) => x.project + ' ' + x.id8 + ' ' + fmtPct(100 * x.share)).join(' · '));
  return out;
}

function sessionHead(r: SessionReport, rep: Report, lang: Lang): string {
  const t = T[lang];
  return VERDICT[lang][r.verdict] + ' · ' + r.project + ' · ' + r.id8 + (r.title ? ' · "' + r.title + '"' : '') + ' · ' + r.activeTurns + ' ' + t.turns + ' · ' + fmtTok(r.totals.inputTokens, lang) + ' ' + t.input + ' · ' + money(r.totals.costUsdTicks, rep, lang);
}

export function nowLines(rep: Report, lang: Lang): string[] {
  const n = rep.now; const t = T[lang];
  if (!n) return [];
  const out = [t.nowTitle + ': ' + n.project + ' · ' + n.id8, t.now(fmtTok(n.carriedNow, lang), fmtTok(n.ctxEnd, lang))];
  let proj = t.nowProj(n.medianCalls, fmtTok(n.projectedInput, lang), fmtTok(n.freshInput, lang));
  if (n.projectedTicks !== undefined && n.freshTicks !== undefined) proj += ' ' + t.apiEq + ' ' + money(n.projectedTicks, rep, lang) + ' / ' + money(n.freshTicks, rep, lang) + '.';
  out.push(proj);
  if (n.projectedInput <= n.freshInput) out.push(t.nowNoGain);
  out.push(n.warn ? t.nowWarn(fmtTok(n.warnCarry, lang)) : t.nowOk(fmtTok(n.warnCarry, lang)));
  return out;
}

function coverageNotes(rep: Report, lang: Lang): string[] {
  const notes: string[] = [];
  if (rep.inputs.uncertainSessions) notes.push(T[lang].uncertain(rep.inputs.uncertainSessions));
  if (rep.nowUnavailable) notes.push(T[lang].nowUnavailable);
  if (!rep.totals.turns && !rep.inputs.uncertainSessions) notes.push(T[lang].noData);
  return notes;
}

function sessionAmounts(r: SessionReport, rep: Report, lang: Lang): string[] {
  return r.usageSemantics === 'unknown' ? ['–', '–'] : [fmtTok(r.totals.inputTokens, lang), money(r.totals.costUsdTicks, rep, lang)];
}

export function renderText(rep: Report, lang: Lang, opts: { maxSessions?: number; quiet?: boolean } = {}): string {
  const t = T[lang];
  const notes = coverageNotes(rep, lang);
  if (opts.quiet) return [t.title, ...notes, ...(rep.totals.turns ? headline(rep, lang).slice(0, 1) : [])].join('\n') + '\n';
  const L: string[] = [t.title, t.scope];
  if (rep.demo) L.push('*** ' + t.demo + ' ***');
  L.push(...notes, '');
  if (!rep.totals.turns) { L.push(t.disclaimer + ': ' + disclaimer(lang)); return L.join('\n') + '\n'; }
  L.push(...headline(rep, lang), '');
  const now = nowLines(rep, lang);
  if (now.length) L.push(...now, '');
  const shown = rep.sessions.filter(flagged).slice(0, opts.maxSessions ?? 5);
  if (shown.length) {
    L.push(t.topSessions);
    shown.forEach((r, i) => {
      L.push((i + 1) + '. ' + sessionHead(r, rep, lang));
      for (const f of sessionFindings(r, rep, lang)) L.push('   - ' + f);
    });
    const rest = rep.sessions.length - shown.length;
    if (rest > 0) L.push(t.more(rest));
    L.push('');
  } else {
    L.push(t.more(rep.sessions.length), '');
  }
  const d = dayLines(rep, lang);
  if (d.length) L.push(t.days, ...d.map((x) => '  ' + x), '');
  const warns = [...new Set(rep.sessions.flatMap((r) => r.warnings))].slice(0, 5);
  if (warns.length) L.push(t.warnings + ': ' + warns.join(' / '), '');
  L.push(t.next, '', t.disclaimer + ': ' + disclaimer(lang));
  return L.join('\n') + '\n';
}

export function renderJson(rep: Report): string { return JSON.stringify(maskDeep(rep), null, 2) + '\n'; }

// ---------- Markdown ----------
const mdEsc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function renderMarkdown(rep: Report, lang: Lang): string {
  const t = T[lang];
  const L: string[] = ['# ' + t.title, '', '> ' + t.scope, ''];
  if (rep.demo) L.push('> **' + t.demo + '**', '');
  for (const note of coverageNotes(rep, lang)) L.push('> ' + note, '');
  if (!rep.totals.turns) { L.push('## ' + t.disclaimer, '', disclaimer(lang), ''); return L.join('\n'); }
  for (const h of headline(rep, lang)) L.push('- ' + mdEsc(h));
  L.push('');
  const now = nowLines(rep, lang);
  if (now.length) L.push('## ' + t.nowTitle, '', ...now.slice(1).map((x) => '- ' + mdEsc(x)), '');
  L.push('## ' + t.topSessions, '');
  L.push('| # | ' + (lang === 'ja' ? '判定' : 'Verdict') + ' | ' + (lang === 'ja' ? 'プロジェクト' : 'Project') + ' | ID | ' + t.turns + ' | ' + t.input + ' | ' + t.apiEq + ' |', '|---|---|---|---|---|---|---|');
  rep.sessions.forEach((r, i) => L.push('| ' + (i + 1) + ' | ' + VERDICT[lang][r.verdict] + ' | ' + mdEsc(r.project) + ' | ' + r.id8 + ' | ' + r.activeTurns + ' | ' + sessionAmounts(r, rep, lang).join(' | ') + ' |'));
  L.push('');
  for (const r of rep.sessions.filter(flagged).slice(0, 10)) {
    L.push('### ' + mdEsc(r.project) + ' · ' + r.id8, '');
    for (const f of sessionFindings(r, rep, lang)) L.push('- ' + mdEsc(f));
    L.push('');
  }
  const d = dayLines(rep, lang);
  if (d.length) L.push('## ' + t.days, '', ...d.map((x) => '- ' + mdEsc(x.trim())), '');
  L.push('## ' + (lang === 'ja' ? '計算方法' : 'Method'), '', ...methodLines(rep, lang).map((x) => '- ' + mdEsc(x)), '');
  L.push('## ' + t.disclaimer, '', disclaimer(lang), '');
  return L.join('\n');
}

export function methodLines(rep: Report, lang: Lang): string[] {
  const H = rep.params.handoffTokens;
  if (lang === 'ja') return [
    '実測：入力・出力・キャッシュ・costUsdTicks（turn_completed.usage / usage.json）、文脈の大きさ（params._meta.totalTokens）。',
    'B は最初のターンの文脈の大きさです。各ターンの入力のうち、呼び出し回数 × B までを土台、残りのうち呼び出し回数 × (開始時の文脈 − B) までを持ち越しとし、残りを作業に割り当てます。',
    '切り替え時の削減上限は、直前の終了時と次の開始時の文脈のうち小さい方から B と引き継ぎ分 H を引いた量です。保守的な見積もりではファイルを読み直す分も引きます。各ターンの削減量は、実際の持ち越しから引き継ぎ分を引いた量が上限です。文脈の圧縮または記録の欠落があれば、そこで計算を止めます。H = ' + H.toLocaleString('en-US') + '。',
    'ドル換算にはログの costUsdTicks から推定した単価か指定した単価を使います。新しいセッションの最初はキャッシュなしとして (B + H) × 切り替え先のモデルのキャッシュなし単価を差し引きます。100億 ticks = 1ドル。',
    '切り替え位置：保守的な節約が以後の入力の ' + rep.params.minSavingPct + '% 以上、かつ ' + rep.params.minSavingTokens.toLocaleString('en-US') + ' トークン以上になる最初のターン。',
    '急増日：使った日が7日以上あるとき、中央値 + 3.5 × 1.4826 × MAD 以上、かつ中央値の2倍以上、かつ50万トークン以上。',
  ];
  return [
    'Measured: input, output, cached tokens and costUsdTicks (turn_completed.usage / usage.json); context size (params._meta.totalTokens).',
    'B is the first context size of turn 1. Allocate up to calls × B to the baseline, then up to calls × (starting context − B) to carried history. The rest is work.',
    'A restart can remove at most the smaller of the previous ending context and the next starting context, minus B and the hand-off H. The conservative estimate also deducts file re-reads. Savings are capped at paid history less the hand-off on each turn. Counting stops at compaction or a missing context counter. H = ' + H.toLocaleString('en-US') + '.',
    'Use rates fitted to your costUsdTicks or supplied with --rates. A fresh session pays (B + H) × the restart model’s uncached rate. 10,000,000,000 ticks = $1.',
    'Restart point: first turn where the conservative saving is at least ' + rep.params.minSavingPct + '% of the later input and at least ' + rep.params.minSavingTokens.toLocaleString('en-US') + ' tokens.',
    'Spike day: with at least 7 active days, at least median + 3.5 × 1.4826 × MAD, 2× the median and 500,000 tokens.',
  ];
}

// ---------- HTML (no scripts, no external resources) ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const COLORS = { baseline: '#8a94a6', history: '#d9822b', work: '#2b7bb9' };

function stackBar(parts: { baseline: number; history: number; work: number }, lang: Lang, w = 640): string {
  const t = T[lang]; const total = parts.baseline + parts.history + parts.work;
  if (!total) return '';
  let x = 0; const segs: string[] = [];
  for (const k of ['baseline', 'history', 'work'] as const) {
    const sw = (w * parts[k]) / total;
    segs.push('<rect x="' + x.toFixed(1) + '" y="0" width="' + sw.toFixed(1) + '" height="28" fill="' + COLORS[k] + '"' + (k === 'history' ? ' fill-opacity="0.95"' : '') + '><title>' + esc(t.partsShort[k] + ' ' + fmtPct((100 * parts[k]) / total)) + '</title></rect>');
    x += sw;
  }
  const legend = (['baseline', 'history', 'work'] as const).map((k) => '<li><span class="sw" style="background:' + COLORS[k] + '"></span>' + esc(t.parts[k]) + ': <b>' + fmtPct((100 * parts[k]) / total) + '</b> (' + fmtTok(parts[k], lang) + ')</li>').join('');
  return '<svg class="bar" viewBox="0 0 ' + w + ' 28" preserveAspectRatio="none" role="img" aria-label="' + esc(t.whereWent) + '">' + segs.join('') + '</svg><ul class="legend">' + legend + '</ul>';
}

function turnChart(r: SessionReport, lang: Lang): string {
  const act = r.turns.filter((a) => !a.rewound && a.inputTokens > 0);
  if (act.length < 2) return '';
  const W = 640, H = 200, padL = 46, padB = 22, padT = 10;
  const maxI = Math.max(...act.map((a) => a.inputTokens));
  const bw = (W - padL - 6) / act.length;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / maxI);
  const bars: string[] = [];
  act.forEach((a, i) => {
    const x = padL + i * bw + 2;
    const parts = a.parts ?? { baseline: 0, history: 0, work: a.inputTokens, overcount: 0 };
    let base = 0;
    for (const k of ['baseline', 'history', 'work'] as const) {
      const v = parts[k];
      if (v <= 0) continue;
      bars.push('<rect x="' + x.toFixed(1) + '" y="' + y(base + v).toFixed(1) + '" width="' + (bw - 4).toFixed(1) + '" height="' + (y(base) - y(base + v)).toFixed(1) + '" fill="' + COLORS[k] + '"><title>' + esc((lang === 'ja' ? 'ターン' : 'turn ') + a.index + ' · ' + T[lang].partsShort[k] + ' ' + fmtTok(v, lang)) + '</title></rect>');
      base += v;
    }
    if (a.cacheBust) bars.push('<text x="' + (x + bw / 2 - 2).toFixed(1) + '" y="' + (y(a.inputTokens) - 3).toFixed(1) + '" class="mark" text-anchor="middle">◆</text>');
    bars.push('<text x="' + (x + bw / 2 - 2).toFixed(1) + '" y="' + (H - 6) + '" class="ax" text-anchor="middle">' + a.index + '</text>');
  });
  const c = r.counterfactual?.firstWorthwhile;
  if (c) {
    const i = act.findIndex((a) => a.index === c.N);
    if (i >= 0) { const x = padL + i * bw; bars.push('<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + padT + '" y2="' + (H - padB) + '" class="restart"/><text x="' + (x + 4).toFixed(1) + '" y="' + (padT + 12) + '" class="restart-t">' + esc(lang === 'ja' ? 'ここで切り替え' : 'restart here') + '</text>'); }
  }
  const axis = '<text x="4" y="' + (padT + 10) + '" class="ax">' + fmtTok(maxI, lang) + '</text><text x="4" y="' + (H - padB) + '" class="ax">0</text>';
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(lang === 'ja' ? 'ターンごとの入力トークン' : 'Input tokens per turn') + '">' + axis + bars.join('') + '</svg>';
}

function dayChart(rep: Report, lang: Lang): string {
  if (rep.days.length < 2) return '';
  const W = 640, H = 160, padL = 46, padB = 22, padT = 8;
  const max = Math.max(...rep.days.map((d) => d.inputTokens), rep.spikeRule.threshold ?? 0);
  const bw = (W - padL - 6) / rep.days.length;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const out: string[] = [];
  rep.days.forEach((d, i) => {
    const x = padL + i * bw + 2;
    out.push('<rect x="' + x.toFixed(1) + '" y="' + y(d.inputTokens).toFixed(1) + '" width="' + (bw - 4).toFixed(1) + '" height="' + (y(0) - y(d.inputTokens)).toFixed(1) + '" fill="' + (d.spike ? '#c0392b' : '#2b7bb9') + '"><title>' + esc(d.date + ' · ' + fmtTok(d.inputTokens, lang)) + '</title></rect>');
    if (rep.days.length <= 31) out.push('<text x="' + (x + bw / 2 - 2).toFixed(1) + '" y="' + (H - 6) + '" class="ax" text-anchor="middle">' + esc(d.date.slice(5)) + '</text>');
  });
  if (rep.spikeRule.threshold) out.push('<line x1="' + padL + '" x2="' + W + '" y1="' + y(rep.spikeRule.threshold).toFixed(1) + '" y2="' + y(rep.spikeRule.threshold).toFixed(1) + '" class="thr"/>');
  out.push('<text x="4" y="' + (padT + 10) + '" class="ax">' + fmtTok(max, lang) + '</text>');
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(T[lang].days) + '">' + out.join('') + '</svg>';
}

function turnTable(r: SessionReport, rep: Report, lang: Lang): string {
  const ja = lang === 'ja';
  const head = ja ? ['ターン', '呼び出し', '入力', 'キャッシュ', '文脈（開始→終了）', '持ち越し', 'API換算', 'メモ'] : ['Turn', 'Calls', 'Input', 'Cached', 'Context (start→end)', 'Carried', 'API-eq.', 'Notes'];
  const rows = r.turns.map((a: TurnA) => {
    const notes: string[] = [];
    if (a.rewound) notes.push(ja ? '巻き戻し' : 'rewound');
    if (a.stopReason === 'cancelled') notes.push(ja ? '中断' : 'cancelled');
    if (a.cacheBust) notes.push((ja ? 'キャッシュ低下' : 'cache drop') + (a.gapSec !== undefined ? ' (' + fmtGap(a.gapSec, lang) + ')' : ''));
    if (a.compactedBefore) notes.push(ja ? '圧縮' : 'compacted');
    if (a.tinyPromptBigBill) notes.push(ja ? '短い指示・高い' : 'short prompt, big bill');
    if (a.images) notes.push((ja ? '画像' : 'images') + ' ' + a.images);
    return '<tr' + (a.rewound ? ' class="dim"' : '') + '><td>' + a.index + '</td><td>' + a.modelCalls + '</td><td>' + fmtTok(a.inputTokens, lang) + '</td><td>' + fmtPct(100 * a.cacheRatio) + '</td><td>' + (a.ctxStart !== undefined ? fmtTok(a.ctxStart, lang) + '→' + fmtTok(a.ctxEnd ?? a.ctxStart, lang) : '–') + '</td><td>' + (a.carried !== undefined ? fmtTok(a.carried, lang) : '–') + '</td><td>' + money(a.costUsdTicks, rep, lang) + '</td><td>' + esc(notes.join(', ')) + '</td></tr>';
  });
  return '<table><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
}

function itemTable(r: SessionReport, lang: Lang): string {
  if (!r.topItems.length) return '';
  const ja = lang === 'ja';
  const head = ja ? ['ターン', 'ツール', '対象', '大きさ', '送り直し', '送り直しコスト（見積もり）'] : ['Turn', 'Tool', 'What', 'Size', 'Re-sent', 'Carry cost (estimate)'];
  const rows = r.topItems.map((i) => '<tr><td>' + i.turn + '</td><td>' + esc(i.tool) + '</td><td>' + esc(i.label) + (i.repeatedRead ? ' <span class="tag">' + (ja ? '読み直し' : 're-read') + '</span>' : '') + '</td><td>' + (i.tokensBasis === 'estimate-bytes' ? '≈' : '') + fmtTok(i.tokens, lang) + '</td><td>' + i.carryCalls + '×</td><td>≈' + fmtTok(i.carryTokens, lang) + '</td></tr>');
  return '<h4>' + (ja ? '重い項目（上位5件）' : 'Heaviest items (top 5)') + '</h4><table><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
}

function cfTable(r: SessionReport, rep: Report, lang: Lang): string {
  const cf = r.counterfactual;
  if (!cf || !cf.candidates.length) return '';
  const ja = lang === 'ja';
  const head = ja ? ['切り替え位置', '削減上限/回', '減らせる入力（保守的〜楽観的）', '以後の入力に対して', 'API換算（保守的〜楽観的）'] : ['Fresh start before turn', 'Maximum removed per call', 'Input avoided (conservative–optimistic)', 'Of later input', 'API-eq. (conservative–optimistic)'];
  const rows = cf.candidates.map((c) => '<tr' + (cf.firstWorthwhile?.N === c.N ? ' class="hl"' : '') + '><td>' + c.N + '</td><td>' + fmtTok(c.Xcons, lang) + '–' + fmtTok(c.X, lang) + '</td><td>≈' + fmtTok(c.savedTokensCons, lang) + '–' + fmtTok(c.savedTokens, lang) + '</td><td>' + fmtPct(c.pctCons) + '–' + fmtPct(c.pct) + '</td><td>' + (cf.dollarsShown && c.netTicksCons !== undefined ? '≈' + money(Math.max(0, c.netTicksCons), rep, lang) + '–' + money(Math.max(0, c.netTicks ?? 0), rep, lang) : '–') + '</td></tr>');
  return '<details><summary>' + (ja ? '切り替え位置ごとの見積もり（式は下の「計算方法」）' : 'Estimate for every restart point (formula under "Method")') + '</summary><table><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></details>';
}

const CSS = [
  ':root{color-scheme:light dark;--fg:#1d2330;--bg:#fff;--muted:#5d6675;--card:#f4f6f9;--line:#d7dce3}',
  '@media (prefers-color-scheme:dark){:root{--fg:#e6e9ef;--bg:#14171c;--muted:#a3abb8;--card:#1e232b;--line:#333a45}}',
  'body{font-family:system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;color:var(--fg);background:var(--bg);max-width:980px;margin:0 auto;padding:24px 18px 60px;line-height:1.6}',
  'h1{font-size:1.5rem;margin:0 0 8px}h2{margin-top:36px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{margin-bottom:4px}',
  '.scope{background:#fff4d6;color:#4a3800;border-left:5px solid #e0a800;padding:10px 14px;border-radius:6px}',
  '.demo{background:#ffe1e1;color:#6b0000;border-left:5px solid #c0392b;padding:8px 14px;border-radius:6px;font-weight:700;margin-top:8px}',
  '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:18px 0}.card{background:var(--card);border-radius:8px;padding:12px}.card b{display:block;font-size:1.35rem}.card span{color:var(--muted);font-size:.85rem}',
  'svg.bar{width:100%;height:28px;border-radius:4px}svg.chart{width:100%;height:auto;background:var(--card);border-radius:6px}',
  '.legend{list-style:none;padding:0;margin:8px 0}.legend li{margin:2px 0}.sw{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:6px;vertical-align:-1px}',
  'table{border-collapse:collapse;width:100%;font-size:.9rem;margin:8px 0}th,td{border-bottom:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}th{color:var(--muted);font-weight:600}tr.dim td{opacity:.55}tr.hl td{background:rgba(217,130,43,.18)}',
  '.ax{font-size:10px;fill:var(--muted)}.mark{font-size:11px;fill:#c0392b}.restart{stroke:#c0392b;stroke-width:2;stroke-dasharray:5 4}.restart-t{font-size:11px;fill:#c0392b}.thr{stroke:#c0392b;stroke-dasharray:4 4}',
  '.session{background:var(--card);border-radius:8px;padding:6px 16px 12px;margin:14px 0}.findings li{margin:3px 0}.tag{font-size:.75rem;background:#d9822b;color:#fff;border-radius:3px;padding:0 4px}',
  '.muted{color:var(--muted);font-size:.9rem}dt{font-weight:700;margin-top:8px}dd{margin:0 0 0 0}footer{margin-top:40px;font-size:.85rem;color:var(--muted)}',
  '@media print{.session{break-inside:avoid}}',
].join('\n');

export function renderHtml(rep: Report, lang: Lang): string {
  const t = T[lang]; const ja = lang === 'ja'; const x = rep.totals;
  const B: string[] = [];
  B.push('<h1>' + esc(t.title) + '</h1>', '<p class="scope">' + esc(t.scope) + '</p>');
  if (rep.demo) B.push('<p class="demo">' + esc(t.demo) + '</p>');
  for (const note of coverageNotes(rep, lang)) B.push('<p class="scope">' + esc(note) + '</p>');
  if (x.turns) {
    B.push('<div class="cards">' + [
      [String(x.sessions), ja ? 'セッション' : 'sessions'], [fmtTok(x.inputTokens, lang), t.input], [fmtPct(100 * x.cacheRatio), ja ? 'キャッシュの割合' : 'cached share of input'], [money(x.costUsdTicks, rep, lang), t.apiEq + (ja ? '（請求額ではありません）' : ' (not your bill)')],
    ].map(([v, l]) => '<div class="card"><b>' + esc(v!) + '</b><span>' + esc(l!) + '</span></div>').join('') + '</div>');
    for (const h of headline(rep, lang).slice(2)) B.push('<p class="muted">' + esc(h) + '</p>');
    const now = nowLines(rep, lang);
    if (now.length) B.push('<h2>' + esc(t.nowTitle) + '</h2><ul>' + now.slice(1).map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>');
    B.push('<h2>' + esc(t.whereWent) + '</h2>', stackBar(x.parts, lang));
    B.push('<h2>' + esc(t.topSessions) + '</h2>');
    const thead = '<table><thead><tr><th>#</th><th>' + (ja ? '判定' : 'Verdict') + '</th><th>' + (ja ? 'プロジェクト' : 'Project') + '</th><th>ID</th><th>' + esc(t.turns) + '</th><th>' + esc(t.input) + '</th><th>' + esc(t.apiEq) + '</th><th>' + (ja ? '節約できた見込み' : 'Avoidable (estimate)') + '</th></tr></thead><tbody>';
    const judged = rep.sessions.filter((r) => r.verdict !== 'not-enough-data');
    const rest = rep.sessions.filter((r) => r.verdict === 'not-enough-data');
    const rowsOf = (list: SessionReport[], start: number) => list.slice(0, 200).map((r, i) => { const c = r.counterfactual?.firstWorthwhile; return '<tr><td>' + (start + i + 1) + '</td><td>' + esc(VERDICT[lang][r.verdict]) + '</td><td>' + esc(r.project) + (r.title ? '<br><span class="muted">' + esc(r.title) + '</span>' : '') + '</td><td>' + esc(r.id8) + '</td><td>' + r.activeTurns + '</td><td>' + sessionAmounts(r, rep, lang).map(esc).join('</td><td>') + '</td><td>' + (c ? '≈' + fmtTok(c.savedTokensCons, lang) + '–' + fmtTok(c.savedTokens, lang) + ' (' + (ja ? 'ターン' + c.N + 'の前' : 'before turn ' + c.N) + ')' : '–') + '</td></tr>'; }).join('');
    if (judged.length) B.push(thead + rowsOf(judged, 0) + '</tbody></table>');
    if (rest.length) B.push('<details' + (judged.length ? '' : ' open') + '><summary>' + esc(ja ? '判定できるデータが足りないセッション ' + rest.length + '件（1ターンだけ、など）' : rest.length + ' session(s) with too little data to judge (for example only one turn)') + '</summary>' + thead + rowsOf(rest, judged.length) + '</tbody></table></details>');
    if (rest.length > 200 || judged.length > 200) B.push('<p class="muted">' + esc(ja ? '各一覧は200件まで表示しています。全件はJSONレポートにあります。' : 'Each list shows up to 200 sessions. The JSON report has all of them.') + '</p>');
    for (const r of rep.sessions.filter(flagged).slice(0, 10)) {
      B.push('<section class="session"><h3>' + esc(VERDICT[lang][r.verdict] + ' · ' + r.project + ' · ' + r.id8) + '</h3>');
      if (r.reasons.length) B.push('<p class="muted">' + esc(r.reasons.map((k) => REASON[lang][k] ?? k).join(' / ')) + '</p>');
      B.push('<ul class="findings">' + sessionFindings(r, rep, lang).map((f) => '<li>' + esc(f) + '</li>').join('') + '</ul>');
      B.push(turnChart(r, lang));
      if (r.parts) B.push(stackBar(r.parts, lang));
      B.push(cfTable(r, rep, lang), itemTable(r, lang), '<details><summary>' + (ja ? 'ターンごとの数字' : 'Numbers per turn') + '</summary>' + turnTable(r, rep, lang) + '</details>');
      if (r.warnings.length) B.push('<p class="muted">' + esc(t.warnings + ': ' + r.warnings.join(' / ')) + '</p>');
      B.push('</section>');
    }
    B.push('<h2>' + esc(t.days) + '</h2>', dayChart(rep, lang), '<ul>' + dayLines(rep, lang).map((l) => '<li>' + esc(l.trim()) + '</li>').join('') + '</ul>');
  }
  B.push('<h2>' + (ja ? '計算方法' : 'Method') + '</h2><ul>' + methodLines(rep, lang).map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>');
  B.push('<p class="muted">' + esc(ja ? '「≈」は見積もり、それ以外はログの実測値か、実測値からの計算です。JSON出力には各数字の根拠（basis）も入っています。' : '"≈" marks estimates; other numbers are measured from the log or calculated exactly from measured numbers. The JSON output lists the basis of every number.') + '</p>');
  B.push('<h2>' + (ja ? '用語' : 'Words used') + '</h2><dl>' + GLOSSARY[lang].map(([, n, d]) => '<dt>' + esc(n) + '</dt><dd>' + esc(d) + '</dd>').join('') + '</dl>');
  B.push('<h2>' + esc(t.disclaimer) + '</h2><p>' + esc(disclaimer(lang)) + '</p>');
  B.push('<footer>pool-gauge ' + esc(rep.tool.version) + ' · MIT · proofgauge.github.io · x.com/proofgauge</footer>');
  return '<!doctype html>\n<html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">' +
    '<title>' + esc(t.title) + '</title><style>' + CSS + '</style></head><body>\n' + B.filter(Boolean).join('\n') + '\n</body></html>\n';
}
