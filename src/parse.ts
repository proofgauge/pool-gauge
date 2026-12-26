import type { Session, SessionMeta, ToolCall, Turn, Usage, UsageCore, UsageSemantics } from './model.js';
import { hash, num, obj, str, textOf, utf8Bytes } from './util.js';

/**
 * Grok Build session parser: ~/.grok/sessions/<encoded-cwd>/<session-id>/updates.jsonl
 * It keeps numbers, tool names, paths and sizes only. Prompt and answer text is measured (length) and dropped.
 */
const SHELL_NAMES = new Set(['run_terminal_command', 'run_terminal_cmd', 'bash', 'shell']);
const READ_NAMES = new Set(['read_file', 'read', 'view_file', 'readfile']);
const EDIT_NAMES = new Set(['write', 'search_replace', 'edit', 'hashline_edit', 'multi_edit', 'delete_file', 'apply_patch', 'create_file']);
const NOISE_KEYS = new Set(['description', 'explanation', 'reason', 'title']);
const LARGE_PAYLOAD = 50_000;

export function normPath(p: string): string {
  let s = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[a-zA-Z]:\//.test(s)) s = s.toLowerCase();
  return s;
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
  const o = obj(v);
  if (o) return '{' + Object.keys(o).filter((k) => !NOISE_KEYS.has(k)).sort().map((k) => JSON.stringify(k) + ':' + stableJson(o[k])).join(',') + '}';
  if (typeof v === 'string') return JSON.stringify(v.replace(/\s+/g, ' ').trim());
  return JSON.stringify(v ?? null);
}

function emptyCore(): UsageCore {
  return { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0, modelCalls: 0, costUsdTicks: 0 };
}
const fields = Object.keys(emptyCore()) as Array<keyof UsageCore>;
function core(o: Record<string, unknown>): UsageCore | null {
  const c = emptyCore();
  for (const k of fields) {
    if (o[k] === undefined) continue;
    const value = num(o[k]);
    if (value === undefined || !Number.isSafeInteger(value) || value < 0) return null;
    c[k] = value;
  }
  return c;
}
export function parseUsage(v: unknown): Usage | null {
  const o = obj(v);
  if (!o || num(o.inputTokens) === undefined) return null;
  const totals = core(o);
  if (!totals) return null;
  const byModel: Record<string, UsageCore> = {};
  const mu = obj(o.modelUsage);
  if (mu) for (const [k, x] of Object.entries(mu)) {
    const row = obj(x);
    if (!row) continue;
    const parsed = core(row);
    if (!parsed) return null;
    byModel[k] = parsed;
  }
  return { ...totals, byModel };
}
function validCore(c: UsageCore): boolean {
  return fields.every((k) => c[k] >= 0) && c.cachedReadTokens <= c.inputTokens && c.reasoningTokens <= c.outputTokens;
}
function validUsage(u: Usage): boolean { return validCore(u) && Object.values(u.byModel).every(validCore); }
function subUsage(a: Usage, b: Usage): Usage {
  const d = (x: UsageCore, y: UsageCore): UsageCore => {
    const c = emptyCore();
    for (const k of fields) c[k] = x[k] - y[k];
    return c;
  };
  const byModel: Record<string, UsageCore> = {};
  for (const k of new Set([...Object.keys(a.byModel), ...Object.keys(b.byModel)])) {
    byModel[k] = d(a.byModel[k] ?? emptyCore(), b.byModel[k] ?? emptyCore());
  }
  return { ...d(a, b), byModel };
}
function sameCore(a: UsageCore, b: UsageCore): boolean {
  return fields.every((k) => a[k] === b[k]);
}

/** Never shift a row over a missing event. Numbered rows must cover 1..count exactly once. */
function orderedRows(raw: unknown[], count: number): Usage[] | undefined {
  if (raw.length !== count) return;
  const numbered = raw.some((v) => obj(v)?.turnNumber !== undefined);
  const rows: Usage[] = [];
  for (const [i, v] of raw.entries()) {
    const n = numbered ? num(obj(v)?.turnNumber) : i + 1;
    const u = parseUsage(v);
    if (!n || !Number.isInteger(n) || n < 1 || n > count || rows[n - 1] || !u) return;
    rows[n - 1] = u;
  }
  return rows;
}

/** A matching last row alone cannot prove cumulative usage if any delta is impossible. */
function reconcile(rows: Usage[], total: Usage | null): { rows: Usage[]; semantics: UsageSemantics } | undefined {
  if (!rows.length || !rows.every(validUsage)) return;
  if (!total || sameCore(rows.reduce(addUsage), total)) return { rows, semantics: 'per-turn' };
  if (!sameCore(rows[rows.length - 1]!, total)) return;
  const deltas = rows.map((u, i) => i ? subUsage(u, rows[i - 1]!) : u);
  if (deltas.every(validUsage)) return { rows: deltas, semantics: 'cumulative-converted' };
}

/** Images: ACP blocks {type:"image", data, mimeType}; also image_url / mimeType image/* forms. */
function scanPayloads(v: unknown, acc: { images: number; imageBytes: number; large: number }, depth = 0, inImage = false): void {
  if (depth > 8 || v == null) return;
  if (typeof v === 'string') {
    if (!inImage && v.length >= LARGE_PAYLOAD && /^[A-Za-z0-9+/=\r\n]+$/.test(v.slice(0, 200)) && /^[A-Za-z0-9+/=\r\n]+$/.test(v.slice(-200))) acc.large++;
    return;
  }
  if (Array.isArray(v)) { for (const x of v) scanPayloads(x, acc, depth + 1, inImage); return; }
  const o = obj(v);
  if (!o) return;
  const mime = str(o.mimeType) || str(o.mime_type) || str(o.media_type) || '';
  const isImage = o.type === 'image' || o.type === 'image_url' || o.type === 'input_image' || /^image\//.test(mime);
  if (isImage && !inImage) {
    acc.images++;
    const data = str(o.data) || str(o.image_url) || str(obj(o.image_url)?.url) || str(obj(o.source)?.data) || '';
    const b64 = data.replace(/^data:[^,]*,/, '');
    acc.imageBytes += Math.floor((b64.length * 3) / 4);
  }
  for (const x of Object.values(o)) scanPayloads(x, acc, depth + 1, inImage || isImage);
}

function lineTimeMs(line: Record<string, unknown>, params?: Record<string, unknown>): number | undefined {
  const us = num(line.timestamp_us);
  if (us !== undefined) return Math.floor(us / 1000);
  const s = num(line.timestamp);
  if (s !== undefined) return s * 1000;
  return num(obj(params?._meta)?.agentTimestampMs);
}

interface CallState { call: ToolCall; input: Record<string, unknown>; ro?: Record<string, unknown>; text: string }

export class GrokParser {
  turns: Turn[] = [];
  rewinds = 0;
  badLines = 0;
  truncatedTail = false;
  sessionId?: string;
  isGrok = false;
  private cur: Turn | null = null;
  private inUser = false;
  private calls = new Map<string, CallState>();
  private completions = 0;
  private pendingBad = 0;

  /** Feed one raw line. Unparsable lines are counted; a broken last line is treated as a live session's unfinished write. */
  line(raw: string): void {
    const t = raw.replace(/^\uFEFF/, '').trim();
    if (!t) return;
    let o: unknown;
    try { o = JSON.parse(t); } catch { this.pendingBad++; return; }
    if (this.pendingBad) { this.badLines += this.pendingBad; this.pendingBad = 0; }
    this.push(o);
  }

  push(o: unknown): void {
    const line = obj(o); const params = obj(line?.params); const u = obj(params?.update);
    if (!line || !params || !u) return;
    const method = str(line.method) || '';
    if (method === 'session/update' || method === '_x.ai/session/update') this.isGrok = true;
    this.sessionId = this.sessionId || str(params.sessionId);
    const su = str(u.sessionUpdate) || '';
    const tMs = lineTimeMs(line, params);
    const counter = num(obj(params._meta)?.totalTokens);
    if (su === 'user_message_chunk') {
      if (!this.inUser) this.startTurn(u, tMs);
      const turn = this.cur!;
      turn.promptChars += textOf(u.content).length;
      const acc = { images: 0, imageBytes: 0, large: 0 };
      scanPayloads(u.content, acc);
      turn.userImages += acc.images; turn.userImageBytes += acc.imageBytes; turn.unrecognisedLargePayloads += acc.large;
      return;
    }
    this.inUser = false;
    if (su === 'rewind_marker') {
      const target = num(u.target_prompt_index);
      if (target !== undefined) {
        this.rewinds++;
        for (const tr of this.turns) if (!tr.rewound && (tr.promptIndex ?? tr.index - 1) >= target) tr.rewound = true;
      }
      return;
    }
    const turn = this.cur;
    if (!turn) return;
    if (counter !== undefined) turn.counter.push(counter);
    if (su === 'tool_call' || su === 'tool_call_update') { this.tool(turn, u); return; }
    if (su === 'turn_completed') {
      turn.usage = parseUsage(u.usage);
      turn.stopReason = str(u.stop_reason) || 'unknown';
      turn.endMs = tMs;
      turn.completed = true;
      return;
    }
  }

  private startTurn(u: Record<string, unknown>, tMs?: number) {
    this.inUser = true;
    this.completions = 0;
    const pi = num(obj(u._meta)?.promptIndex);
    const turn: Turn = {
      index: this.turns.length + 1, promptIndex: pi, startMs: tMs, promptChars: 0, stopReason: 'unfinished', usage: null,
      counter: [], ctx: [], tools: [], userImages: 0, userImageBytes: 0, unrecognisedLargePayloads: 0, rewound: false, completed: false,
    };
    this.turns.push(turn);
    this.cur = turn;
  }

  private tool(turn: Turn, u: Record<string, unknown>) {
    const id = str(u.toolCallId);
    if (!id) return;
    let st = this.calls.get(id);
    if (!st) {
      st = { call: { id, name: '', writes: [], isRead: false, isShell: false, failed: false, key: '', outBytes: 0, outHash: '', counterPos: 0, order: -1, completed: false, imageCount: 0, imageBytes: 0 }, input: {}, text: '' };
      this.calls.set(id, st);
      turn.tools.push(st.call);
    }
    const meta = obj(obj(u._meta)?.['x.ai/tool']);
    if (meta) { st.call.name = str(meta.name) || st.call.name; Object.assign(st.input, obj(meta.input) || {}); }
    if (!st.call.name && str(u.title)) st.call.name = str(u.title)!;
    const kind = str(u.kind) || str(meta?.kind) || '';
    Object.assign(st.input, obj(u.rawInput) || {});
    if (obj(u.rawOutput)) st.ro = obj(u.rawOutput);
    const status = str(u.status);
    if (status === 'completed' || status === 'failed') {
      const c = st.call;
      const ro = st.ro;
      const text = str(ro?.output_for_prompt) ?? str(obj(ro?.Content)?.content) ?? (textOf(u.content) || (ro ? JSON.stringify(ro) : ''));
      c.outBytes = utf8Bytes(text);
      c.outHash = hash(text);
      const acc = { images: 0, imageBytes: 0, large: 0 };
      scanPayloads(u.content, acc); scanPayloads(ro, acc);
      c.imageCount = acc.images; c.imageBytes = acc.imageBytes; turn.unrecognisedLargePayloads += acc.large;
      const exit = num(ro?.exit_code);
      c.failed = status === 'failed' || (exit !== undefined && exit !== 0) || ro?.timed_out === true;
      c.completed = true;
      c.counterPos = turn.counter.length;
      c.order = this.completions++;
    }
    const name = st.call.name.toLowerCase();
    const inp = st.input;
    st.call.isShell = SHELL_NAMES.has(name) || kind === 'execute';
    st.call.isRead = READ_NAMES.has(name);
    const p = str(inp.target_file) || str(inp.file_path) || str(inp.path) || str(inp.filePath);
    if ((st.call.isRead || EDIT_NAMES.has(name)) && p) st.call.path = normPath(p);
    if (EDIT_NAMES.has(name)) {
      const patch = str(inp.patch) || str(inp.input) || (name === 'apply_patch' ? str(inp.content) : undefined);
      const w = new Set<string>();
      if (patch) for (const m of patch.matchAll(/\*\*\* (?:Add|Update|Delete) File: (.+)/g)) w.add(normPath(m[1]!));
      if (st.call.path) w.add(st.call.path);
      st.call.writes = [...w];
    }
    if (st.call.isShell) { const cmd = str(inp.command); if (cmd) st.call.command = cmd.slice(0, 400); }
    st.call.key = st.call.name + '|' + hash(stableJson(inp));
  }

  finish(): { turns: Turn[]; rewinds: number; badLines: number; truncatedTail: boolean } {
    if (this.pendingBad) { this.truncatedTail = true; this.badLines += this.pendingBad - 1; this.pendingBad = 0; }
    for (const t of this.turns) t.ctx = dropPlaceholder(t.counter);
    return { turns: this.turns, rewinds: this.rewinds, badLines: this.badLines, truncatedTail: this.truncatedTail };
  }
}

/** The first counter value of a turn is a placeholder when it is under 25% of the next different value (seen in 93/93 real sessions). */
export function dropPlaceholder(counter: number[]): number[] {
  if (counter.length < 2) return [...counter];
  const first = counter[0]!;
  let i = 0;
  while (i < counter.length && counter[i] === first) i++;
  if (i < counter.length && first < 0.25 * counter[i]!) return counter.slice(i);
  return [...counter];
}

export interface SideFiles { usageJson?: unknown; signals?: unknown; summary?: unknown; cwdFile?: string }

/** Builds a Session from parsed turns and the optional side files of the session folder. */
export function buildSession(file: string, p: GrokParser, side: SideFiles, fallback: { id: string; project: string }): Session {
  const r = p.finish();
  const warnings: string[] = [];
  const sum = obj(side.summary);
  const sig = obj(side.signals);
  const meta: SessionMeta = {
    id: str(obj(sum?.info)?.id) || p.sessionId || fallback.id,
    project: fallback.project,
    title: str(sum?.generated_title) || str(sum?.session_summary),
    kind: str(sum?.session_kind),
    parentSessionId: str(sum?.parent_session_id),
    compactionCount: num(sig?.compactionCount),
    contextTokensUsed: num(sig?.contextTokensUsed),
    contextWindowTokens: num(sig?.contextWindowTokens),
  };
  const completed = r.turns.filter((t) => t.completed);
  const updates = completed.flatMap((t) => t.usage ? [t.usage] : []);
  let usageSource: Session['usageSource'] = updates.length ? 'updates.jsonl' : 'none';
  let semantics: UsageSemantics = 'unknown';
  const uj = obj(side.usageJson);
  const ujId = str(uj?.sessionId);
  const logId = p.sessionId || str(obj(sum?.info)?.id);
  const sameSession = !ujId || !logId || ujId === logId;
  if (!sameSession) warnings.push('usage.json belongs to another session; ignored');
  const total = sameSession ? parseUsage(uj?.session) : null;
  const count = sameSession ? num(obj(uj?.session)?.turnCount) : undefined;
  const compatible = (count === undefined || count === completed.length) && !(sameSession && uj?.session != null && !total);
  if (!compatible) warnings.push('usage.json session total is invalid or covers a different number of turns');
  const raw = sameSession && Array.isArray(uj?.turns) ? uj.turns : [];
  const ordered = compatible && raw.length ? orderedRows(raw, completed.length) : undefined;
  const sideRows = ordered && reconcile(ordered, total);
  if (raw.length && !sideRows) warnings.push('usage.json turn rows are incomplete, invalid or inconsistent with the session total; ignored');
  // Without a total, only documented usage.json rows or one completed turn are unambiguous.
  const resolved = sideRows ?? (compatible && updates.length === completed.length && (total || updates.length === 1)
    ? reconcile(updates, total) : undefined);
  if (resolved) {
    semantics = resolved.semantics;
    if (sideRows) {
      usageSource = 'usage.json';
      if (updates.length !== completed.length) {
        warnings.push('missing turn usage restored from usage.json');
      } else if (resolved.rows.some((u, i) => !sameCore(u, updates[i]!))) {
        let acc: Usage | undefined;
        const cumulative = resolved.rows.every((u, i) => {
          acc = acc ? addUsage(acc, u) : u;
          return sameCore(acc, updates[i]!);
        });
        warnings.push(cumulative ? 'turn_completed usage is cumulative; used usage.json' : 'usage.json and updates.jsonl disagree; used usage.json');
      }
    }
    if (semantics === 'cumulative-converted') warnings.push(usageSource + ' cumulative usage converted to per-turn values');
    completed.forEach((t, i) => { t.usage = resolved.rows[i]!; });
  } else if (completed.length) {
    if (updates.length !== completed.length) warnings.push('missing or invalid usage on a completed turn');
    if (updates.some((u) => !validUsage(u))) warnings.push('invalid usage counters (expected cached ≤ input and reasoning ≤ output)');
    warnings.push('usage semantics unknown; raw counters are excluded from totals, rate fitting and projections');
  } else if (r.turns.length) warnings.push('no completed turns yet');
  if (meta.parentSessionId) warnings.push('forked or restored session: its first turn may include inherited history');
  if (r.badLines) warnings.push(r.badLines + ' unreadable line(s) skipped');
  return { file, meta, turns: r.turns, usageSource, usageSemantics: semantics, rewinds: r.rewinds, badLines: r.badLines, truncatedTail: r.truncatedTail, warnings };
}

export function addUsage(a: Usage, b: Usage): Usage {
  const c = emptyCore();
  for (const k of Object.keys(c) as Array<keyof UsageCore>) c[k] = a[k] + b[k];
  const byModel: Record<string, UsageCore> = {};
  for (const src of [a.byModel, b.byModel]) for (const [k, v] of Object.entries(src)) {
    const t = byModel[k] ?? emptyCore();
    for (const f of Object.keys(t) as Array<keyof UsageCore>) t[f] += v[f];
    byModel[k] = t;
  }
  return { ...c, byModel };
}

/** Parses updates.jsonl text held in memory (tests, demo). */
export function parseText(text: string, side: SideFiles = {}, file = 'updates.jsonl', fallback = { id: 'session', project: 'project' }): Session {
  const p = new GrokParser();
  for (const l of text.split(/\r?\n/)) p.line(l);
  return buildSession(file, p, side, fallback);
}
