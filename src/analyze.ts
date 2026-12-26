import type { Session, ToolCall, Turn } from './model.js';
import { fitRatesByModel, type Rates } from './rates.js';
import { mask } from './mask.js';
import { median, sum } from './util.js';
import { VERSION } from './version.js';

export interface Params {
  handoffTokens: number;      // H
  minSavingPct: number;       // first worthwhile restart: share of remaining input tokens
  minSavingTokens: number;
  warnCarry: number;          // --now warning threshold
  tz: string;
  fx?: number;                // user-supplied currency units per USD (display only)
  fxLabel?: string;
  showTitles: boolean;
  ratesOverride?: Rates;
}
export const DEFAULT_PARAMS: Params = { handoffTokens: 3000, minSavingPct: 25, minSavingTokens: 100_000, warnCarry: 60_000, tz: 'UTC', showTitles: false };

/** Thresholds used by the signals (shown in the report "method" box). */
export const RULES = {
  baselineMin: 4000,
  compactionDrop: 0.7,
  bustRatio: 0.5,
  bustDrop: 0.3,
  tinyPromptChars: 200,
  tinyPromptFactor: 3,
  heavyCarry: 30_000,
  heavyItemCarry: 100_000,
  retryMin: 3,
  spikeMinDays: 7,
  spikeMad: 3.5,
  spikeFactor: 2,
  spikeFloor: 500_000,
  bytesPerToken: 4,
} as const;

export interface TurnA {
  index: number; rewound: boolean; stopReason: string; startMs?: number; endMs?: number; gapSec?: number; promptChars: number;
  modelCalls: number; inputTokens: number; cachedReadTokens: number; outputTokens: number; reasoningTokens: number; costUsdTicks: number;
  cacheRatio: number; ctxStart?: number; ctxEnd?: number; carried?: number;
  parts?: { baseline: number; history: number; work: number; overcount: number };
  compactedBefore: boolean; cacheBust: boolean; bustExtraTicks?: number; tinyPromptBigBill: boolean;
  images: number; imageBytes: number;
}
export interface Item { turn: number; tool: string; label: string; outBytes: number; tokens: number; tokensBasis: 'measured-interval' | 'estimate-bytes'; carryCalls: number; carryTokens: number; repeatedRead: boolean; images: number }
export interface Candidate { N: number; X: number; Xcons: number; R: number; savedTokens: number; savedTokensCons: number; remainingInput: number; pctCons: number; pct: number; penaltyTicks?: number; netTicks?: number; netTicksCons?: number }
export interface Counterfactual {
  handoffTokens: number; baseline: number; penaltyTicks?: number; candidates: Candidate[];
  firstWorthwhile?: Candidate; best?: Candidate; bestByTicks?: Candidate; dollarsShown: boolean; note?: string;
}
export type Verdict = 'restart' | 'heavy' | 'fine' | 'not-enough-data';
export interface SessionReport {
  id: string; id8: string; project: string; title?: string; kind?: string; forked: boolean;
  turnsTotal: number; activeTurns: number; usageSource: string; usageSemantics: string; warnings: string[];
  baseline?: number; contextWindow: number; compactions: number;
  totals: { inputTokens: number; cachedReadTokens: number; outputTokens: number; reasoningTokens: number; costUsdTicks: number; modelCalls: number; cacheRatio: number };
  parts?: { baseline: number; history: number; work: number };
  turns: TurnA[]; topItems: Item[];
  repeatedReads: { count: number; carryTokens: number; files: string[] };
  retryLoops: Array<{ turn: number; tool: string; calls: number; failed: number; carryTokens: number }>;
  failedToolCalls: number;
  images: { count: number; bytes: number; userImages: number; unrecognisedLargePayloads: number };
  cancelled: { turns: number; inputTokens: number; costUsdTicks: number };
  rewound: { turns: number; inputTokens: number; costUsdTicks: number };
  cacheBusts: number; tinyPromptBigBills: number[];
  counterfactual: Counterfactual | null;
  carriedNow?: number;
  verdict: Verdict; reasons: string[];
  lastActiveMs?: number;
}
export interface DayRow { date: string; inputTokens: number; costUsdTicks: number; turns: number; sessions: number; spike: boolean; parts?: { baseline: number; history: number; work: number } }
export interface Window { label: '24h' | '7d'; fromMs: number; toMs: number; inputTokens: number; top: Array<{ id8: string; project: string; inputTokens: number; share: number }> }
export interface NowCheck { id8: string; project: string; carriedNow: number; ctxEnd: number; baseline: number; medianCalls: number; projectedInput: number; freshInput: number; projectedTicks?: number; freshTicks?: number; warn: boolean; warnCarry: number }
export interface Report {
  schemaVersion: 1; tool: { name: 'pool-gauge'; version: string }; demo: boolean;
  scope: { covers: string; cannotSee: string[] };
  params: Omit<Params, 'ratesOverride' | 'showTitles'> & { showTitles: boolean };
  inputs: { sessions: number; uncertainSessions: number; skipped: Array<{ file: string; reason: string }> };
  rates: Record<string, Rates>;
  totals: { sessions: number; turns: number; inputTokens: number; cachedReadTokens: number; outputTokens: number; reasoningTokens: number; costUsdTicks: number; cacheRatio: number; parts: { baseline: number; history: number; work: number }; cancelledTicks: number; rewoundTicks: number };
  days: DayRow[]; spikeRule: { applied: boolean; activeDays: number; median: number; mad: number; threshold?: number };
  windows: Window[];
  sessions: SessionReport[];
  now?: NowCheck;
  nowUnavailable?: boolean;
  basis: Record<string, string>;
}

export const BASIS: Record<string, string> = {
  'totals, days, windows, rates': 'exclude sessions with unknown usage semantics. Within those sessions the counters and subtotals are raw and may include cumulative values.',
  'turns[].inputTokens/outputTokens/cachedReadTokens/reasoningTokens/modelCalls/costUsdTicks': 'measured (turn_completed.usage or usage.json)',
  'turns[].ctxStart/ctxEnd': 'measured (params._meta.totalTokens context counter; placeholder first value dropped)',
  'baseline': 'measured (first context value of turn 1 = system prompt + tool definitions)',
  'turns[].carried, parts.*': 'derived (exact arithmetic: baseline = calls × B, history = calls × carried, work = input − baseline − history)',
  'cacheRatio': 'derived (cachedReadTokens / inputTokens)',
  'items[].tokens': 'measured-interval (counter growth split by output bytes) or estimate-bytes (bytes ÷ 4)',
  'items[].carryTokens, retryLoops[].carryTokens, repeatedReads.carryTokens': 'estimate (tokens × model calls that re-sent them)',
  'counterfactual.*': 'estimate (formula S7 in docs/method.md)',
  'bustExtraTicks': 'estimate (input × (median cache share − this turn) × (uncached − cached rate))',
  'rates': 'derived (exact least-squares fit of your own costUsdTicks; 10^10 ticks = 1 USD)',
  'now.*': 'estimate (projection from the last 3 turns)',
};

const active = (s: Session): Turn[] => s.turns.filter((t) => !t.rewound && t.completed && t.usage);

function dominantRates(t: Turn, rates: Record<string, Rates>, override?: Rates): Rates | undefined {
  if (override) return override;
  const u = t.usage!;
  const keys = Object.keys(u.byModel);
  if (!keys.length) return rates['unknown'];
  const k = keys.sort((a, b) => u.byModel[b]!.inputTokens - u.byModel[a]!.inputTokens || a.localeCompare(b))[0]!;
  return rates[k];
}
const priceOf = (rho: number, r: Rates) => rho * r.cached + (1 - rho) * r.uncached;

/** Shell commands are shown by their program and sub-command only (arguments can hold paths or secrets). */
export function commandLabel(cmd: string): string {
  const words = cmd.trim().split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    if (out.length >= 3 || /[\/\\.'"=$`|;&<>(){}]/.test(w) || w.length > 24) break;
    out.push(w);
  }
  if (!out.length) return words[0] ? 'command …' : 'command';
  return mask(out.join(' ')) + (out.length < words.length ? ' …' : '');
}

function pathLabel(p: string): string {
  const seg = p.split('/').filter(Boolean);
  return mask(seg.slice(-2).join('/') || p);
}

/** Splits the measured counter growth after each completion among the calls that completed at that counter value. */
function attribute(t: Turn): Map<ToolCall, { tokens: number; basis: Item['tokensBasis'] }> {
  const out = new Map<ToolCall, { tokens: number; basis: Item['tokensBasis'] }>();
  const offset = t.counter.length - t.ctx.length;
  const groups = new Map<number, ToolCall[]>();
  for (const c of t.tools) {
    if (!c.completed) continue;
    const last = c.counterPos - 1 - offset;
    let start = last;
    if (last >= 0) while (start > 0 && t.ctx[start - 1] === t.ctx[last]) start--;
    let next = -1;
    if (last >= 0) for (let j = last + 1; j < t.ctx.length; j++) if (t.ctx[j]! > t.ctx[last]!) { next = j; break; }
    if (last < 0 || next < 0) { out.set(c, { tokens: Math.ceil(c.outBytes / RULES.bytesPerToken), basis: 'estimate-bytes' }); continue; }
    const g = groups.get(start) ?? []; g.push(c); groups.set(start, g);
  }
  for (const [start, calls] of groups) {
    let next = -1;
    for (let j = start + 1; j < t.ctx.length; j++) if (t.ctx[j]! > t.ctx[start]!) { next = j; break; }
    const growth = t.ctx[next]! - t.ctx[start]!;
    const bytes = sum(calls.map((c) => c.outBytes));
    let given = 0;
    const shares = calls.map((c) => Math.floor(bytes ? (growth * c.outBytes) / bytes : growth / calls.length));
    given = sum(shares);
    let big = 0; calls.forEach((c, i) => { if (c.outBytes > calls[big]!.outBytes) big = i; });
    shares[big]! += growth - given;
    calls.forEach((c, i) => out.set(c, { tokens: shares[i]!, basis: 'measured-interval' }));
  }
  return out;
}

function estimateRestarts(turns: TurnA[], reads: Map<string, number>[], rates: (Rates | undefined)[], B: number, p: Params): Counterfactual {
  const H = p.handoffTokens;
  const dollars = rates.every(Boolean);
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  let rereadTokens = 0;
  let remaining = sum(turns.map((a) => a.inputTokens));
  for (let n = 1; n < turns.length; n++) {
    const prev = turns[n - 1]!, next = turns[n]!;
    remaining -= prev.inputTokens;
    for (const [path, tokens] of reads[n - 1]!) {
      if (seen.has(path)) continue;
      seen.add(path);
      rereadTokens += tokens;
    }
    // A restart cannot discard history already removed by a compaction.
    if (next.compactedBefore || !prev.ctxEnd || !next.ctxStart || !next.modelCalls) continue;
    const history = Math.max(0, Math.min(prev.ctxEnd, next.ctxStart) - B);
    const R = Math.min(history, rereadTokens);
    const X = Math.max(0, history - H);
    const Xcons = Math.max(0, X - R);
    let savedTokens = 0, savedTokensCons = 0, ticks = 0, ticksCons = 0;
    for (let t = n; t < turns.length; t++) {
      const a = turns[t]!;
      if (a.compactedBefore || !a.ctxStart || !a.parts) break;
      // Limit the removable prefix to paid history, then charge the hand-off and re-reads.
      const m = a.modelCalls;
      const saved = Math.min(m * X, Math.max(0, a.parts.history - m * H));
      const conservative = Math.max(0, saved - m * R);
      savedTokens += saved;
      savedTokensCons += conservative;
      if (dollars) {
        const price = priceOf(a.cacheRatio, rates[t]!);
        ticks += saved * price;
        ticksCons += conservative * price;
      }
    }
    const c: Candidate = {
      N: next.index, X, Xcons, R, savedTokens, savedTokensCons, remainingInput: remaining,
      pct: remaining ? (100 * savedTokens) / remaining : 0, pctCons: remaining ? (100 * savedTokensCons) / remaining : 0,
    };
    if (dollars) {
      const penalty = (B + H) * rates[n]!.uncached;
      c.penaltyTicks = Math.round(penalty);
      c.netTicks = Math.round(ticks - penalty);
      c.netTicksCons = Math.round(ticksCons - penalty);
    }
    candidates.push(c);
  }
  const cf: Counterfactual = { handoffTokens: H, baseline: B, candidates, dollarsShown: dollars };
  if (!dollars) cf.note = 'no rates for this model';
  else if (candidates.length && candidates.every((c) => c.penaltyTicks === candidates[0]!.penaltyTicks)) cf.penaltyTicks = candidates[0]!.penaltyTicks;
  cf.firstWorthwhile = candidates.find((c) => c.savedTokensCons > 0 && c.pctCons >= p.minSavingPct && c.savedTokensCons >= p.minSavingTokens && (c.netTicksCons === undefined || c.netTicksCons > 0));
  for (const c of candidates) {
    if (c.savedTokensCons > (cf.best?.savedTokensCons ?? 0)) cf.best = c;
    if ((c.netTicksCons ?? 0) > (cf.bestByTicks?.netTicksCons ?? 0)) cf.bestByTicks = c;
  }
  return cf;
}

export function analyzeSession(s: Session, rates: Record<string, Rates>, p: Params): SessionReport {
  const turns = s.turns;
  const verified = s.usageSemantics !== 'unknown';
  const act = active(s);
  const first = act[0];
  const B = first && first.ctx.length && first.ctx[0]! >= RULES.baselineMin ? first.ctx[0]! : undefined;
  const reasons: string[] = [];
  const ta: TurnA[] = [];
  let prevActive: Turn | undefined;
  let prevA: TurnA | undefined;
  for (const t of turns) {
    const u = t.usage;
    const I = u?.inputTokens ?? 0;
    const a: TurnA = {
      index: t.index, rewound: t.rewound, stopReason: t.stopReason, startMs: t.startMs, endMs: t.endMs, promptChars: t.promptChars,
      modelCalls: u?.modelCalls ?? 0, inputTokens: I, cachedReadTokens: u?.cachedReadTokens ?? 0, outputTokens: u?.outputTokens ?? 0,
      reasoningTokens: u?.reasoningTokens ?? 0, costUsdTicks: u?.costUsdTicks ?? 0, cacheRatio: I ? (u!.cachedReadTokens / I) : 0,
      ctxStart: t.ctx[0], ctxEnd: t.ctx[t.ctx.length - 1], compactedBefore: false, cacheBust: false, tinyPromptBigBill: false,
      images: t.userImages + sum(t.tools.map((c) => c.imageCount)), imageBytes: t.userImageBytes + sum(t.tools.map((c) => c.imageBytes)),
    };
    if (verified && !t.rewound && t.completed && u) {
      if (prevActive && prevActive.endMs !== undefined && t.startMs !== undefined) a.gapSec = Math.max(0, Math.round((t.startMs - prevActive.endMs) / 1000));
      if (B !== undefined && a.ctxStart !== undefined) {
        a.carried = t === first ? 0 : Math.max(0, a.ctxStart - B);
        const m = a.modelCalls;
        const base = Math.min(m * B, I);
        const hist = Math.min(m * a.carried, I - base);
        a.parts = { baseline: base, history: hist, work: I - base - hist, overcount: m * B + m * a.carried - base - hist };
      }
      if (prevA && prevA.ctxEnd !== undefined && a.ctxStart !== undefined && a.ctxStart < RULES.compactionDrop * prevA.ctxEnd) a.compactedBefore = true;
      if (prevA && a.cacheRatio < RULES.bustRatio && a.cacheRatio < prevA.cacheRatio - RULES.bustDrop) a.cacheBust = true;
      prevActive = t; prevA = a;
    }
    ta.push(a);
  }
  const actA = act.map((t) => ta[t.index - 1]!);
  const k1 = actA[0]?.costUsdTicks ?? 0;
  actA.forEach((a, i) => { if (verified && i > 0 && a.promptChars <= RULES.tinyPromptChars && k1 > 0 && a.costUsdTicks >= RULES.tinyPromptFactor * k1) a.tinyPromptBigBill = true; });
  // cache-bust extra cost (needs rates and >= 2 reference turns)
  const refs = actA.filter((a, i) => i > 0 && !a.cacheBust).map((a) => a.cacheRatio);
  if (refs.length >= 2) {
    const rhoRef = median(refs);
    for (const a of actA) if (a.cacheBust) {
      const r = dominantRates(turns[a.index - 1]!, rates, p.ratesOverride);
      if (r) a.bustExtraTicks = Math.max(0, Math.round(a.inputTokens * (rhoRef - a.cacheRatio) * (r.uncached - r.cached)));
    }
  }
  // items, carry, repeated reads, retry loops
  const items: Item[] = [];
  const readTokensByTurn: Array<Map<string, number>> = [];
  const lastRead = new Map<string, true>();
  let repeatCount = 0, repeatCarry = 0; const repeatFiles = new Set<string>();
  const loops: SessionReport['retryLoops'] = [];
  // Count calls up to the same boundary as the restart estimate, once for all items.
  const callsAfter = new Array<number>(act.length).fill(0);
  for (let i = actA.length - 2; i >= 0; i--) {
    const next = actA[i + 1]!;
    if (actA[i]!.ctxEnd && next.ctxStart && !next.compactedBefore) callsAfter[i] = next.modelCalls + callsAfter[i + 1]!;
  }
  act.forEach((t, i) => {
    const a = actA[i]!;
    const att = attribute(t);
    const done = t.tools.filter((c) => c.completed).sort((x, y) => x.order - y.order);
    const k = done.length;
    const reads = new Map<string, number>();
    const itemOf = new Map<ToolCall, Item>();
    for (const c of done) {
      const at = att.get(c)!;
      const inTurn = a.modelCalls ? Math.ceil((a.modelCalls * (k - c.order)) / (k + 1)) : 0;
      const carryCalls = verified ? inTurn + callsAfter[i]! : 0;
      let repeated = false;
      if (c.isRead && c.path) {
        if (lastRead.has(c.path)) { repeated = true; repeatCount++; repeatFiles.add(pathLabel(c.path)); }
        lastRead.set(c.path, true);
        if (!reads.has(c.path)) reads.set(c.path, at.tokens);
      }
      for (const w of c.writes) lastRead.delete(w);
      if (c.isShell && c.command) for (const pth of [...lastRead.keys()]) { const base = pth.split('/').pop(); if (base && c.command.includes(base)) lastRead.delete(pth); }
      const label = c.path ? pathLabel(c.path) : c.command ? commandLabel(c.command) : c.name;
      const it: Item = { turn: t.index, tool: c.name || 'tool', label, outBytes: c.outBytes, tokens: at.tokens, tokensBasis: at.basis, carryCalls, carryTokens: at.tokens * carryCalls, repeatedRead: repeated, images: c.imageCount };
      if (repeated) repeatCarry += it.carryTokens;
      items.push(it); itemOf.set(c, it);
    }
    readTokensByTurn.push(reads);
    const byKey = new Map<string, ToolCall[]>();
    for (const c of done) { const g = byKey.get(c.key) ?? []; g.push(c); byKey.set(c.key, g); }
    for (const g of byKey.values()) {
      if (g.length < RULES.retryMin) continue;
      const failed = g.filter((c) => c.failed).length;
      const hashes = new Map<string, number>(); for (const c of g) hashes.set(c.outHash, (hashes.get(c.outHash) ?? 0) + 1);
      if (failed >= 2 || Math.max(...hashes.values()) >= 2) loops.push({ turn: t.index, tool: g[0]!.name, calls: g.length, failed, carryTokens: sum(g.map((c) => itemOf.get(c)!.carryTokens)) });
    }
  });
  let cf: Counterfactual | null = null;
  if (B !== undefined && act.length >= 2) {
    cf = verified
      ? estimateRestarts(actA, readTokensByTurn, act.map((t) => dominantRates(t, rates, p.ratesOverride)), B, p)
      : { handoffTokens: p.handoffTokens, baseline: B, candidates: [], dollarsShown: false, note: 'usage semantics unknown' };
  }
  // totals
  const T = (f: (a: TurnA) => number, list = actA) => sum(list.map(f));
  const allUsage = ta.filter((a) => turns[a.index - 1]!.usage);
  const totals = {
    inputTokens: T((a) => a.inputTokens, allUsage), cachedReadTokens: T((a) => a.cachedReadTokens, allUsage), outputTokens: T((a) => a.outputTokens, allUsage),
    reasoningTokens: T((a) => a.reasoningTokens, allUsage), costUsdTicks: T((a) => a.costUsdTicks, allUsage), modelCalls: T((a) => a.modelCalls, allUsage), cacheRatio: 0,
  };
  totals.cacheRatio = totals.inputTokens ? totals.cachedReadTokens / totals.inputTokens : 0;
  const withParts = actA.filter((a) => a.parts);
  const parts = withParts.length ? { baseline: T((a) => a.parts!.baseline, withParts), history: T((a) => a.parts!.history, withParts), work: T((a) => a.parts!.work, withParts) } : undefined;
  const cancelledA = allUsage.filter((a) => a.stopReason === 'cancelled');
  const rewA = allUsage.filter((a) => a.rewound);
  const last = ta.filter((a) => !a.rewound).at(-1);
  const carriedNow = verified && B !== undefined && last?.ctxEnd && last.inputTokens ? Math.max(0, last.ctxEnd - B) : undefined;
  const topItems = [...items].sort((a, b) => b.carryTokens - a.carryTokens || a.turn - b.turn).slice(0, 5).filter((i) => i.carryTokens > 0);
  // verdict
  let verdict: Verdict;
  if (!verified) { verdict = 'not-enough-data'; reasons.push('usage-semantics'); }
  else if (cf?.firstWorthwhile) { verdict = 'restart'; reasons.push('restart-point'); }
  else if ((carriedNow ?? 0) >= RULES.heavyCarry || topItems.some((i) => i.carryTokens >= RULES.heavyItemCarry) || loops.length) {
    verdict = 'heavy';
    if ((carriedNow ?? 0) >= RULES.heavyCarry) reasons.push('carried-context');
    if (topItems.some((i) => i.carryTokens >= RULES.heavyItemCarry)) reasons.push('heavy-item');
    if (loops.length) reasons.push('retry-loop');
  } else if (act.length < 2 || B === undefined) {
    verdict = 'not-enough-data';
    reasons.push(!act.length ? 'no-usage' : act.length < 2 ? 'single-turn' : 'no-baseline');
  } else verdict = 'fine';
  const id = s.meta.id;
  return {
    id, id8: id.slice(0, 8), project: mask(s.meta.project), title: p.showTitles && s.meta.title ? mask(s.meta.title).slice(0, 80) : undefined, kind: s.meta.kind,
    forked: !!s.meta.parentSessionId, turnsTotal: turns.length, activeTurns: act.length, usageSource: s.usageSource, usageSemantics: s.usageSemantics,
    warnings: s.warnings.map(mask), baseline: B, contextWindow: s.meta.contextWindowTokens ?? 256_000, compactions: Math.max(s.meta.compactionCount ?? 0, actA.filter((a) => a.compactedBefore).length),
    totals, parts, turns: ta, topItems,
    repeatedReads: { count: repeatCount, carryTokens: repeatCarry, files: [...repeatFiles].slice(0, 10) },
    retryLoops: loops, failedToolCalls: sum(act.map((t) => t.tools.filter((c) => c.failed).length)),
    images: { count: T((a) => a.images, ta), bytes: T((a) => a.imageBytes, ta), userImages: sum(turns.map((t) => t.userImages)), unrecognisedLargePayloads: sum(turns.map((t) => t.unrecognisedLargePayloads)) },
    cancelled: { turns: cancelledA.length, inputTokens: T((a) => a.inputTokens, cancelledA), costUsdTicks: T((a) => a.costUsdTicks, cancelledA) },
    rewound: { turns: rewA.length, inputTokens: T((a) => a.inputTokens, rewA), costUsdTicks: T((a) => a.costUsdTicks, rewA) },
    cacheBusts: actA.filter((a) => a.cacheBust).length, tinyPromptBigBills: actA.filter((a) => a.tinyPromptBigBill).map((a) => a.index),
    counterfactual: cf, carriedNow, verdict, reasons,
    lastActiveMs: Math.max(0, ...ta.map((a) => a.endMs ?? a.startMs ?? 0)) || undefined,
  };
}

const dayFmt = new Map<string, Intl.DateTimeFormat>();
export function dayKey(ms: number, tz: string): string {
  let f = dayFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }); dayFmt.set(tz, f); }
  return f.format(new Date(ms));
}

export function analyze(sessions: Session[], p: Params, opts: { demo?: boolean; skipped?: Array<{ file: string; reason: string }> } = {}): Report {
  const rates = fitRatesByModel(sessions);
  const reps = sessions.map((s) => analyzeSession(s, rates, p));
  const verified = reps.filter((r) => r.usageSemantics !== 'unknown');
  // days
  const dayMap = new Map<string, DayRow & { ids: Set<string> }>();
  verified.forEach((r) => {
    for (const a of r.turns) {
      const ms = a.endMs ?? a.startMs;
      if (ms === undefined || (!a.inputTokens && !a.outputTokens && !a.costUsdTicks)) continue;
      const d = dayKey(ms, p.tz);
      const row = dayMap.get(d) ?? { date: d, inputTokens: 0, costUsdTicks: 0, turns: 0, sessions: 0, spike: false, ids: new Set<string>(), parts: { baseline: 0, history: 0, work: 0 } };
      row.inputTokens += a.inputTokens; row.costUsdTicks += a.costUsdTicks; row.turns++; row.ids.add(r.id);
      if (a.parts && row.parts) { row.parts.baseline += a.parts.baseline; row.parts.history += a.parts.history; row.parts.work += a.parts.work; }
      dayMap.set(d, row);
    }
  });
  const days: DayRow[] = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)).map(({ ids, ...d }) => ({ ...d, sessions: ids.size }));
  const vals = days.map((d) => d.inputTokens);
  const med = median(vals);
  const mad = median(vals.map((v) => Math.abs(v - med)));
  const spikeRule: Report['spikeRule'] = { applied: days.length >= RULES.spikeMinDays, activeDays: days.length, median: med, mad };
  if (spikeRule.applied) {
    const thr = Math.max(med + RULES.spikeMad * 1.4826 * mad, RULES.spikeFactor * med, RULES.spikeFloor);
    spikeRule.threshold = thr;
    for (const d of days) d.spike = d.inputTokens >= thr && (mad > 0 || d.inputTokens > med);
  }
  // rolling windows relative to the newest turn in the data
  const newest = Math.max(0, ...verified.map((r) => r.lastActiveMs ?? 0));
  const windows: Window[] = [];
  if (newest) for (const [label, span] of [['24h', 86_400_000], ['7d', 7 * 86_400_000]] as const) {
    const from = newest - span;
    const per = verified.map((r) => ({ r, v: sum(r.turns.filter((a) => { const ms = a.endMs ?? a.startMs; return ms !== undefined && ms > from && ms <= newest; }).map((a) => a.inputTokens)) })).filter((x) => x.v > 0);
    const total = sum(per.map((x) => x.v));
    windows.push({ label, fromMs: from, toMs: newest, inputTokens: total, top: per.sort((a, b) => b.v - a.v || a.r.id.localeCompare(b.r.id)).slice(0, 5).map((x) => ({ id8: x.r.id8, project: x.r.project, inputTokens: x.v, share: total ? x.v / total : 0 })) });
  }
  const order: Record<Verdict, number> = { restart: 0, heavy: 1, fine: 2, 'not-enough-data': 3 };
  reps.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.counterfactual?.best?.savedTokensCons ?? 0) - (a.counterfactual?.best?.savedTokensCons ?? 0) || b.totals.inputTokens - a.totals.inputTokens || a.id.localeCompare(b.id));
  const tot = (f: (r: SessionReport) => number) => sum(verified.map(f));
  const inputTokens = tot((r) => r.totals.inputTokens);
  const cached = tot((r) => r.totals.cachedReadTokens);
  const { ratesOverride, ...pub } = p;
  return {
    schemaVersion: 1, tool: { name: 'pool-gauge', version: VERSION }, demo: !!opts.demo,
    scope: { covers: 'local Grok Build sessions on this computer', cannotSee: ['weekly-pool-percent (Grok Bot / Ultra plan usage)', 'other devices and cloud chats', 'deleted sessions', 'how your plan weights cached tokens'] },
    params: pub,
    inputs: { sessions: sessions.length, uncertainSessions: reps.length - verified.length, skipped: opts.skipped ?? [] },
    rates: ratesOverride ? { override: ratesOverride } : rates,
    totals: {
      sessions: verified.length, turns: tot((r) => r.turnsTotal), inputTokens, cachedReadTokens: cached, outputTokens: tot((r) => r.totals.outputTokens),
      reasoningTokens: tot((r) => r.totals.reasoningTokens), costUsdTicks: tot((r) => r.totals.costUsdTicks), cacheRatio: inputTokens ? cached / inputTokens : 0,
      parts: { baseline: tot((r) => r.parts?.baseline ?? 0), history: tot((r) => r.parts?.history ?? 0), work: tot((r) => r.parts?.work ?? 0) },
      cancelledTicks: tot((r) => r.cancelled.costUsdTicks), rewoundTicks: tot((r) => r.rewound.costUsdTicks),
    },
    days, spikeRule, windows, sessions: reps, basis: BASIS,
  };
}

/** Forward-looking check of one session (the newest, usually). */
export function nowCheck(r: SessionReport, rates: Record<string, Rates>, p: Params, s: Session): NowCheck | undefined {
  if (r.baseline === undefined || r.usageSemantics === 'unknown') return undefined;
  const act = r.turns.filter((a) => !a.rewound);
  const last = act[act.length - 1];
  if (!last || !last.ctxEnd || !last.modelCalls || !last.inputTokens) return undefined;
  const recent = act.filter((a) => a.inputTokens > 0 && a.modelCalls > 0).slice(-3);
  const m = Math.max(1, Math.round(median(recent.map((a) => a.modelCalls))));
  const projectedInput = m * last.ctxEnd!;
  const freshInput = m * (r.baseline + p.handoffTokens);
  const out: NowCheck = { id8: r.id8, project: r.project, carriedNow: Math.max(0, last.ctxEnd! - r.baseline), ctxEnd: last.ctxEnd!, baseline: r.baseline, medianCalls: m, projectedInput, freshInput, warn: false, warnCarry: p.warnCarry };
  const turn = s.turns[last.index - 1];
  const rt = turn ? dominantRates(turn, rates, p.ratesOverride) : undefined;
  if (rt) {
    const pr = sum(recent.map((a) => priceOf(a.cacheRatio, rt))) / recent.length;
    out.projectedTicks = Math.round(projectedInput * pr);
    // a fresh session pays its first call without cache, later calls at the recent cache mix
    out.freshTicks = Math.round((r.baseline + p.handoffTokens) * rt.uncached + (m - 1) * (r.baseline + p.handoffTokens) * pr);
  }
  out.warn = out.carriedNow >= p.warnCarry;
  return out;
}
