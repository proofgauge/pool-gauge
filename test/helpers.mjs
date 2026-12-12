// Test helpers: a tiny builder for Grok Build updates.jsonl lines (synthetic, made-up content).
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class Log {
  constructor(id = 'sess-0001') { this.id = id; this.lines = []; this.t = Date.UTC(2026, 11, 1, 0, 0, 0); this.n = 0; this.pi = 0; }
  push(method, update, counter, extra = {}) {
    this.t += 1000;
    const meta = { eventId: this.id + '-' + this.lines.length, agentTimestampMs: this.t };
    if (counter !== undefined) meta.totalTokens = counter;
    this.lines.push(JSON.stringify({ timestamp: Math.floor(this.t / 1000), timestamp_us: this.t * 1000, method, params: { sessionId: this.id, update, _meta: meta }, ...extra }));
    return this;
  }
  wait(min) { this.t += min * 60000; return this; }
  user(text, content) { return this.push('session/update', { sessionUpdate: 'user_message_chunk', content: content ?? { type: 'text', text }, _meta: { promptIndex: this.pi++ } }); }
  say(text, counter) { return this.push('session/update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, counter); }
  think(counter) { return this.push('session/update', { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '...' } }, counter); }
  tool(name, input, final, counter) {
    const id = 'call-' + (++this.n);
    this.push('session/update', { sessionUpdate: 'tool_call', toolCallId: id, title: name, rawInput: input, _meta: { 'x.ai/tool': { name, input } } }, counter);
    this.push('session/update', Object.assign({ sessionUpdate: 'tool_call_update', toolCallId: id }, final), counter);
    return this;
  }
  read(p, text, counter) { return this.tool('read_file', { target_file: p }, { status: 'completed', rawOutput: { type: 'ReadFile', Content: { content: text } } }, counter); }
  bash(cmd, exit, out, counter) { return this.tool('run_terminal_command', { command: cmd }, { status: 'completed', rawOutput: { type: 'Bash', command: cmd, exit_code: exit, output_for_prompt: out } }, counter); }
  edit(p, counter) { return this.tool('search_replace', { file_path: p, old_string: 'a', new_string: 'b' }, { status: 'completed', rawOutput: { type: 'SearchReplace', EditsApplied: {} } }, counter); }
  done(usage, stop = 'end_turn') { return this.push('_x.ai/session/update', { sessionUpdate: 'turn_completed', stop_reason: stop, usage }); }
  rewind(target) { return this.push('_x.ai/session/update', { sessionUpdate: 'rewind_marker', target_prompt_index: target }); }
  text() { return this.lines.join('\n') + '\n'; }
}

export const RATES = { u: 20000, c: 5000, o: 60000 };
export function usage(input, cached, output, calls, model) {
  const u = { inputTokens: input, outputTokens: output, totalTokens: input + output, cachedReadTokens: cached, cacheCreationTokens: 0, reasoningTokens: Math.round(output * 0.8), modelCalls: calls, costUsdTicks: (input - cached) * RATES.u + cached * RATES.c + output * RATES.o };
  if (model) u.modelUsage = { [model]: { ...u } };
  return u;
}

const made = [];
process.on('exit', () => { for (const d of made) { try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });
/** A temporary folder that is removed when the test process exits. */
export function tmpdir(prefix = 'pg-test-') { const d = mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; }

/** Writes synthetic session files (from synthSession) under root/<dir>/ and returns the session folder. */
export function writeSession(root, s) {
  const dir = path.join(root, ...s.dir.split('/'));
  mkdirSync(dir, { recursive: true });
  for (const [n, b] of Object.entries(s.files)) writeFileSync(path.join(dir, n), b);
  return dir;
}

/** The worked example of the design doc: B = 15,200, 10 turns, context grows linearly within each turn. */
export function workedExample() {
  const B = 15200;
  const spec = [[3, 21000, 0.30, 900], [4, 27000, 0.80, 1100], [5, 34000, 0.82, 1200], [6, 42000, 0.85, 1500], [7, 51000, 0.85, 1800], [8, 61000, 0.40, 2000], [8, 72000, 0.85, 2200], [9, 84000, 0.86, 2500], [9, 96000, 0.86, 2600], [10, 108000, 0.87, 3000]];
  const log = new Log('worked-example');
  let prev = B;
  const rows = [];
  const usages = [];
  for (const [m, end, rho, out] of spec) {
    let I = 0;
    for (let k = 0; k < m; k++) I += prev + (end - prev) * (k / m);
    I = Math.round(I);
    const C = Math.round(I * rho);
    const u = usage(I, C, out, m);
    usages.push(u);
    log.wait(2).user('next step').say('ok', 1250).think(prev).think(end).done(u);
    rows.push({ m, start: prev, end, I, C, out });
    prev = end;
  }
  // Grok Build writes usage.json next to updates.jsonl (per-turn rows, as "grok usage" prints them)
  return { log, rows, B, side: { usageJson: { sessionId: 'worked-example', turns: usages } } };
}
