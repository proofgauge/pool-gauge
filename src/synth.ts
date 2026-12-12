/**
 * Deterministic generator of realistic SYNTHETIC Grok Build sessions (demo and tests).
 * It writes the same files Grok Build writes (updates.jsonl, usage.json, signals.json, summary.json)
 * with made-up content. Rates: 20,000 / 5,000 / 60,000 ticks per token (uncached / cached / output),
 * the rates observed in real logs, so the rate fit can be checked exactly.
 */
export const SYNTH_RATES = { uncached: 20000, cached: 5000, output: 60000 };
export const SYNTH_BASELINE = 15200;
const PLACEHOLDER = 1250;

export interface SynthTool { name: string; input: Record<string, unknown>; outBytes: number; failed?: boolean; images?: number[]; sameOutputAs?: string }
export interface SynthTurn { calls: number; prompt: string; tools: SynthTool[]; cache: number; outPerCall: number; gapMin: number; cancelled?: boolean; rewindTo?: number; compactTo?: number }
export interface SynthSpec { id: string; cwd: string; title: string; startMs: number; baseline?: number; turns: SynthTurn[]; parent?: string; cumulativeUsage?: boolean; omitUsageJson?: boolean }
export interface SynthFiles { dir: string; files: Record<string, string> }

function filler(bytes: number, seed: string): string {
  let s = '';
  let i = 0;
  while (s.length < bytes) s += '// ' + seed + ' line ' + (i++) + ': const value = compute(' + i + ');\n';
  return s.slice(0, bytes);
}
function b64(bytes: number): string {
  const head = 'iVBORw0KGgoAAAANSUhEUgAA';
  const n = Math.max(head.length, Math.ceil((bytes * 4) / 3));
  return (head + 'A'.repeat(n)).slice(0, n);
}

export function synthSession(spec: SynthSpec): SynthFiles {
  const B = spec.baseline ?? SYNTH_BASELINE;
  const lines: string[] = [];
  let t = spec.startMs;
  let ev = 0;
  let ctx = B;
  let callN = 0;
  const turnsUsage: Array<Record<string, number>> = [];
  const push = (method: string, update: Record<string, unknown>, counter?: number) => {
    t += 2000;
    const meta: Record<string, unknown> = { eventId: spec.id + '-' + (++ev), agentTimestampMs: t };
    if (counter !== undefined) { meta.totalTokens = counter; meta.requestTrimmedTokens = 0; }
    lines.push(JSON.stringify({ timestamp: Math.floor(t / 1000), timestamp_us: t * 1000, method, params: { sessionId: spec.id, update, _meta: meta } }));
  };
  let promptIndex = 0;
  const outputs = new Map<string, string>();
  let totalCompactions = 0;
  const ctxAfter: number[] = [];
  spec.turns.forEach((turn, ti) => {
    t += turn.gapMin * 60_000;
    if (turn.compactTo !== undefined) { ctx = turn.compactTo; totalCompactions++; }
    push('session/update', { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: turn.prompt }, _meta: { modelId: 'grok-4.7', promptIndex } });
    ctx += Math.ceil(turn.prompt.length / 4);
    let I = 0, C = 0, O = 0;
    const per = Math.max(1, turn.calls - 1);
    const groups: SynthTool[][] = Array.from({ length: turn.calls }, () => []);
    turn.tools.forEach((tool, i) => groups[Math.min(per - 1, Math.floor((i * per) / Math.max(1, turn.tools.length)))]!.push(tool));
    for (let k = 0; k < turn.calls; k++) {
      I += ctx; C += Math.round(turn.cache * ctx); O += turn.outPerCall;
      const shown = k === 0 ? PLACEHOLDER : ctx;
      if (k === 0) push('session/update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Working on it.' } }, shown);
      push('session/update', { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } }, ctx);
      let added = 0;
      for (const tool of groups[k]!) {
        const id = 'call-' + (++callN);
        push('session/update', { sessionUpdate: 'tool_call', toolCallId: id, title: tool.name, rawInput: tool.input, _meta: { 'x.ai/tool': { name: tool.name, kind: tool.name === 'run_terminal_command' ? 'execute' : tool.name === 'read_file' ? 'read' : 'other', input: tool.input } } }, ctx);
        const key = tool.sameOutputAs ?? id;
        const text = outputs.get(key) ?? filler(tool.outBytes, tool.name + ' ' + key);
        outputs.set(key, text);
        const upd: Record<string, unknown> = { sessionUpdate: 'tool_call_update', toolCallId: id, status: tool.failed && tool.name !== 'run_terminal_command' ? 'failed' : 'completed' };
        if (tool.name === 'run_terminal_command') upd.rawOutput = { type: 'Bash', command: String(tool.input.command ?? ''), exit_code: tool.failed ? 1 : 0, output_for_prompt: text };
        else if (tool.name === 'read_file') upd.rawOutput = { type: 'ReadFile', Content: { content: text } };
        else upd.content = [{ type: 'content', content: { type: 'text', text } }];
        if (tool.images?.length) upd.content = [...((upd.content as unknown[]) ?? []), ...tool.images.map((b) => ({ type: 'image', mimeType: 'image/png', data: b64(b) }))];
        push('session/update', upd, ctx);
        added += Math.ceil(tool.outBytes / 4) + (tool.images ? tool.images.reduce((a, b) => a + Math.ceil(b / 750), 0) : 0);
      }
      ctx += added + turn.outPerCall;
    }
    push('session/update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } }, ctx);
    const usage = { inputTokens: I, outputTokens: O, totalTokens: I + O, cachedReadTokens: C, cacheCreationTokens: 0, reasoningTokens: Math.round(O * 0.8), modelCalls: turn.calls, costUsdTicks: (I - C) * SYNTH_RATES.uncached + C * SYNTH_RATES.cached + O * SYNTH_RATES.output };
    turnsUsage.push(usage);
    const shown = spec.cumulativeUsage ? turnsUsage.reduce((a, u) => { const r: Record<string, number> = { ...a }; for (const [k2, v] of Object.entries(u)) r[k2] = (r[k2] ?? 0) + v; return r; }, {} as Record<string, number>) : usage;
    push('_x.ai/session/update', { sessionUpdate: 'turn_completed', prompt_id: 'p' + ti, stop_reason: turn.cancelled ? 'cancelled' : 'end_turn', usage: { ...shown, apiDurationMs: 1000 * turn.calls, numTurns: shown.modelCalls, modelUsage: { 'grok-4.7-build': { ...shown } } }, elapsed_ms: 2000 * turn.calls });
    ctxAfter[promptIndex] = ctx;
    promptIndex++;
    if (turn.rewindTo !== undefined) {
      ctx = turn.rewindTo === 0 ? B : ctxAfter[turn.rewindTo - 1]!;
      push('_x.ai/session/update', { sessionUpdate: 'rewind_marker', target_prompt_index: turn.rewindTo, created_at: new Date(t).toISOString() });
      promptIndex = turn.rewindTo;
    }
  });
  const totals = turnsUsage.reduce((a, u) => { const r: Record<string, number> = { ...a }; for (const [k, v] of Object.entries(u)) r[k] = (r[k] ?? 0) + v; return r; }, {} as Record<string, number>);
  const enc = encodeURIComponent(spec.cwd);
  const files: Record<string, string> = { 'updates.jsonl': lines.join('\n') + '\n' };
  if (!spec.omitUsageJson) files['usage.json'] = JSON.stringify({
    sessionId: spec.id, updatedAt: new Date(t).toISOString(),
    session: { ...totals, turnCount: spec.turns.length, primaryModelId: 'grok-4.7-build', modelUsage: { 'grok-4.7-build': totals } },
    turns: turnsUsage.map((u, i) => ({ turnNumber: i + 1, ...u, turnCount: 1, primaryModelId: 'grok-4.7-build', modelUsage: { 'grok-4.7-build': u } })),
  }, null, 2) + '\n';
  files['signals.json'] = JSON.stringify({ turnCount: spec.turns.length, compactionCount: totalCompactions, contextTokensUsed: ctx, contextWindowTokens: 256000 }) + '\n';
  files['summary.json'] = JSON.stringify({ info: { id: spec.id, cwd: spec.cwd }, session_summary: spec.title, generated_title: spec.title, session_kind: 'interactive', current_model_id: 'grok-4.7', ...(spec.parent ? { parent_session_id: spec.parent } : {}) }, null, 2) + '\n';
  return { dir: enc + '/' + spec.id, files };
}

const DAY = 86_400_000;
/** 2026-12-01 09:00 JST */
export const DEMO_START = Date.UTC(2026, 11, 1, 0, 0, 0);

const read = (p: string, bytes: number): SynthTool => ({ name: 'read_file', input: { target_file: p }, outBytes: bytes });
const sh = (command: string, bytes: number, failed = false, sameOutputAs?: string): SynthTool => ({ name: 'run_terminal_command', input: { command, description: 'run' }, outBytes: bytes, failed, sameOutputAs });
const edit = (p: string): SynthTool => ({ name: 'search_replace', input: { file_path: p, old_string: 'a', new_string: 'b' }, outBytes: 120 });

/** The bundled demo: one long reused session, one rewound session and a 9-day history with one spike day. */
export function demoSpecs(): SynthSpec[] {
  const shop = '/home/demo/projects/shop-site';
  const hero: SynthSpec = {
    id: '01d3m0a1-5h0p-7000-8000-00000000hero', cwd: shop, title: 'Shop site: checkout page fixes (demo)', startMs: DEMO_START + 8 * DAY + 1 * 3600_000,
    turns: [
      { calls: 4, prompt: 'Look at the checkout page and tell me why the total is wrong.', tools: [read('/home/demo/projects/shop-site/src/checkout.ts', 18000), read('/home/demo/projects/shop-site/src/cart.ts', 9000), sh('npm test', 2500)], cache: 0.3, outPerCall: 300, gapMin: 0 },
      { calls: 5, prompt: 'Fix it and add a test.', tools: [read('/home/demo/projects/shop-site/src/pricing.ts', 38000), edit('/home/demo/projects/shop-site/src/checkout.ts'), sh('npm test', 3000)], cache: 0.8, outPerCall: 350, gapMin: 3 },
      { calls: 5, prompt: 'Now the coupon field also breaks on mobile. Please check.', tools: [read('/home/demo/projects/shop-site/src/coupon.tsx', 14000), sh('npm run lint', 4000), edit('/home/demo/projects/shop-site/src/coupon.tsx')], cache: 0.82, outPerCall: 350, gapMin: 4 },
      { calls: 6, prompt: 'Add free shipping over 5,000 yen.', tools: [read('/home/demo/projects/shop-site/src/shipping.ts', 12000), edit('/home/demo/projects/shop-site/src/shipping.ts'), sh('npm test', 5000)], cache: 0.85, outPerCall: 400, gapMin: 6 },
      { calls: 6, prompt: 'Update the README with the new shipping rule.', tools: [read('/home/demo/projects/shop-site/README.md', 6000), edit('/home/demo/projects/shop-site/README.md')], cache: 0.85, outPerCall: 300, gapMin: 2 },
      { calls: 7, prompt: 'Why is pricing rounding odd for tax?', tools: [read('/home/demo/projects/shop-site/src/pricing.ts', 38000), sh('npm test -- pricing', 3500)], cache: 0.86, outPerCall: 400, gapMin: 5 },
      { calls: 7, prompt: 'Round tax down, not up.', tools: [edit('/home/demo/projects/shop-site/src/pricing.ts'), sh('npm test', 5000)], cache: 0.86, outPerCall: 300, gapMin: 3 },
      { calls: 8, prompt: 'Back from lunch. Can you check the order e-mail template?', tools: [read('/home/demo/projects/shop-site/templates/order-mail.html', 16000), edit('/home/demo/projects/shop-site/templates/order-mail.html')], cache: 0.25, outPerCall: 350, gapMin: 52 },
      { calls: 8, prompt: 'make the button blue', tools: [edit('/home/demo/projects/shop-site/src/button.css')], cache: 0.87, outPerCall: 200, gapMin: 2 },
      { calls: 9, prompt: 'Run all tests again please.', tools: [sh('npm test', 6000, true), sh('npm test', 6000, true, 'loop'), sh('npm test', 6000, true, 'loop'), sh('npm test', 6000, true, 'loop')], cache: 0.87, outPerCall: 300, gapMin: 3 },
      { calls: 9, prompt: 'Check the mobile layout in the browser.', tools: [{ name: 'browser_screenshot', input: { url: 'http://localhost:3000/checkout' }, outBytes: 200, images: [180000, 175000] }, { name: 'browser_screenshot', input: { url: 'http://localhost:3000/cart' }, outBytes: 200, images: [170000] }], cache: 0.86, outPerCall: 300, gapMin: 4 },
      { calls: 6, prompt: 'Stop, wrong page.', tools: [read('/home/demo/projects/shop-site/src/header.tsx', 9000)], cache: 0.88, outPerCall: 200, gapMin: 1, cancelled: true },
      { calls: 9, prompt: 'make the header sticky', tools: [edit('/home/demo/projects/shop-site/src/header.tsx'), sh('npm test', 5000)], cache: 0.88, outPerCall: 250, gapMin: 2 },
      { calls: 10, prompt: 'Commit message suggestion?', tools: [sh('git diff --stat', 3000)], cache: 0.88, outPerCall: 250, gapMin: 2 },
    ],
  };
  const api: SynthSpec = {
    id: '01d3m0b2-a9i0-7000-8000-0000000apisv', cwd: '/home/demo/projects/api-server', title: 'API server: rate limiter (demo)', startMs: DEMO_START + 7 * DAY + 2 * 3600_000,
    turns: [
      { calls: 3, prompt: 'Add a rate limiter to the login route.', tools: [read('/home/demo/projects/api-server/src/routes/login.ts', 8000), edit('/home/demo/projects/api-server/src/routes/login.ts')], cache: 0.35, outPerCall: 300, gapMin: 0 },
      { calls: 4, prompt: 'Use Redis instead of memory.', tools: [read('/home/demo/projects/api-server/src/redis.ts', 7000), edit('/home/demo/projects/api-server/src/limiter.ts')], cache: 0.8, outPerCall: 300, gapMin: 3 },
      { calls: 4, prompt: 'Actually no, undo the Redis part.', tools: [edit('/home/demo/projects/api-server/src/limiter.ts')], cache: 0.82, outPerCall: 250, gapMin: 2, rewindTo: 1 },
      { calls: 4, prompt: 'Keep memory, but make the limit 5 per minute.', tools: [edit('/home/demo/projects/api-server/src/limiter.ts'), sh('npm test', 2500)], cache: 0.82, outPerCall: 250, gapMin: 2 },
    ],
  };
  const small: SynthSpec[] = [];
  const dayLoads = [3, 2, 4, 3, 2, 3, 4, 3];
  dayLoads.forEach((n, d) => {
    for (let i = 0; i < n; i++) {
      small.push({
        id: '01d3m0c' + d + '-' + i + 'sml-7000-8000-00000000smal', cwd: '/home/demo/projects/' + (i % 2 ? 'blog' : 'scripts'), title: 'Small task ' + (d + 1) + '-' + (i + 1) + ' (demo)',
        startMs: DEMO_START + d * DAY + (2 + i * 3) * 3600_000,
        turns: [{ calls: 2 + (i % 2), prompt: 'Small fix number ' + i, tools: [read('/home/demo/projects/blog/post-' + i + '.md', 3000 + 500 * i), sh('npm test', 1500)], cache: 0.7, outPerCall: 250, gapMin: 0 }],
      });
    }
  });
  return [hero, api, ...small];
}

export function demoFiles(): SynthFiles[] { return demoSpecs().map(synthSession); }
