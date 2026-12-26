import type { Session } from './model.js';

/**
 * Rates in costUsdTicks per token (10^10 ticks = 1 USD, as documented for "grok usage").
 * They are inferred from the user's own logs by an exact least-squares fit:
 *   ticks = uncached * (input - cachedRead) + cached * cachedRead + output * outputTokens
 * No price list is shipped. When the fit is not exact enough, dollars for estimates are hidden.
 */
export const TICKS_PER_USD = 1e10;
export const MAX_REL_RESIDUAL = 0.005;

export interface Rates { uncached: number; cached: number; output: number; source: 'fit' | 'override'; rows: number; maxRelResidual: number }

type Row = [number, number, number, number];

function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-9) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k < 4; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return [0, 1, 2].map((i) => M[i]![3]! / M[i]![i]!);
}

function maxRel(rows: Row[], w: number[]): number {
  let worst = 0;
  for (const [u, c, o, y] of rows) {
    const pred = u * w[0]! + c * w[1]! + o * w[2]!;
    const rel = y === 0 ? (pred === 0 ? 0 : 1) : Math.abs(pred - y) / y;
    if (rel > worst) worst = rel;
  }
  return worst;
}

/** Fits rates from rows [uncachedInput, cachedInput, output, ticks]. Returns null when the data cannot pin them down. */
export function fitRates(rows: Row[]): Rates | null {
  const data = rows.filter((r) => r[0] + r[1] + r[2] > 0);
  if (data.length < 3) return null;
  // scale columns to keep the normal equations well conditioned
  const scale = [0, 1, 2].map((j) => Math.max(1, ...data.map((r) => r[j]!)));
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  for (const r of data) {
    const x = [r[0] / scale[0]!, r[1] / scale[1]!, r[2] / scale[2]!];
    for (let i = 0; i < 3; i++) { b[i]! += x[i]! * r[3]; for (let j = 0; j < 3; j++) A[i]![j]! += x[i]! * x[j]!; }
  }
  const z = solve3(A, b);
  if (!z) return null;
  const w = z.map((v, i) => v / scale[i]!);
  if (w.some((v) => !(v > 0))) return null;
  const rounded = w.map((v) => Math.round(v));
  const rr = maxRel(data, rounded);
  if (rounded.every((v) => v > 0) && rr <= MAX_REL_RESIDUAL) return { uncached: rounded[0]!, cached: rounded[1]!, output: rounded[2]!, source: 'fit', rows: data.length, maxRelResidual: rr };
  const fr = maxRel(data, w);
  if (fr <= MAX_REL_RESIDUAL) return { uncached: w[0]!, cached: w[1]!, output: w[2]!, source: 'fit', rows: data.length, maxRelResidual: fr };
  return null;
}

/** One fit per billed model key (modelUsage key), across all given sessions. */
export function fitRatesByModel(sessions: Session[]): Record<string, Rates> {
  const rows = new Map<string, Row[]>();
  for (const s of sessions) for (const t of s.turns) {
    const u = t.usage;
    if (!u || s.usageSemantics === 'unknown') continue;
    const entries = Object.entries(u.byModel);
    const list = entries.length ? entries : [['unknown', u] as const];
    for (const [k, c] of list) {
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k)!.push([c.inputTokens - c.cachedReadTokens, c.cachedReadTokens, c.outputTokens, c.costUsdTicks]);
    }
  }
  const out: Record<string, Rates> = {};
  for (const [k, r] of [...rows.entries()].sort((a, b) => a[0].localeCompare(b[0]))) { const f = fitRates(r); if (f) out[k] = f; }
  return out;
}

export function parseRatesOption(v: string): Rates | null {
  const p = v.split(',').map((x) => Number(x.trim()));
  if (p.length !== 3 || p.some((x) => !Number.isFinite(x) || !(x > 0))) return null;
  return { uncached: p[0]!, cached: p[1]!, output: p[2]!, source: 'override', rows: 0, maxRelResidual: 0 };
}

export function ticksToUsd(t: number): number { return t / TICKS_PER_USD; }
