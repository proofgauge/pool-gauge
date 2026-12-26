#!/usr/bin/env node
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PARAMS, type Params } from './analyze.js';
import { GLOSSARY, type Lang } from './i18n.js';
import { runInteractive } from './interactive.js';
import { mask } from './mask.js';
import { parseRatesOption } from './rates.js';
import { renderJson, renderText } from './report.js';
import { buildReport, demoSessions, loadSessions, writeReports, type Kind } from './run.js';
import { UsageError } from './util.js';
import { VERSION } from './version.js';

const HELP = [
  'pool-gauge ' + VERSION + ': where did your Grok Build tokens go, and when would a fresh session have saved them?',
  'Reads local Grok Build session logs only. It cannot see your Grok Bot / Ultra weekly pool %.',
  '',
  'Usage:',
  '  pool-gauge [<updates.jsonl | session folder | folder of sessions>]   (default: ~/.grok/sessions)',
  '  pool-gauge --demo              made-up sample data, writes an HTML report (no setup needed)',
  '  pool-gauge --interactive | -i  guided mode for beginners (Japanese / English)',
  '  pool-gauge --now               check the newest session: how much is re-sent on every call now',
  '  pool-gauge --explain [word]    explain the words used (token, context, cache, pool ...)',
  '',
  'Reports:',
  '  --html [file.html]  --md [file.md]  --json [file.json | -]   (-: JSON on stdout, text on stderr)',
  '  --out <folder>      folder for reports without a file name (default ./pool-gauge-report)',
  '',
  'Selection:',
  '  --latest | --session <id-prefix> | --days <n> | --since <YYYY-MM-DD> | --until <YYYY-MM-DD> | --max <n> (default 500)',
  '',
  'Settings (all shown in the report):',
  '  --handoff-tokens <n>      size of the note you would paste into a fresh session (default 3000)',
  '  --min-saving-pct <n>      restart point: saving at least n% of later input (default 25)',
  '  --min-saving-tokens <n>   restart point: and at least n tokens (default 100000)',
  '  --warn-carry <n>          --now warns at or above n carried tokens (default 60000)',
  '  --rates <u,c,o>           override rates in costUsdTicks per token (default: read from your logs)',
  '  --fx <rate> [--fx-label <text>]   also show money in your currency, at YOUR rate per 1 USD',
  '  --tz <IANA zone>          time zone for days (default: this computer)',
  '  --lang <en|ja>  --show-titles  --quiet  --no-color',
  '  --fail-on <none|restart|heavy|spike|any>   exit 1 when found (default none)',
  '',
  'Exit codes: 0 OK | 1 ATTENTION (--fail-on matched, or --now at or above --warn-carry) | 2 no verified usage or --now unavailable | 3 usage or input error',
  'Offline. No API key. Secrets and home paths are masked in all output. Session titles are hidden unless --show-titles.',
].join('\n');

export interface CliIO { out: (s: string) => void; err: (s: string) => void; env: NodeJS.ProcessEnv; cwd: string }

export function detectLang(env: NodeJS.ProcessEnv): Lang {
  const v = env.POOL_GAUGE_LANG || env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  return /^ja/i.test(v) ? 'ja' : 'en';
}
function validTz(tz: string): boolean { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } }
function dayBoundary(value: string, flag: string, tz: string, after = false): number {
  const utc = Date.parse(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(utc) ||
      new Date(utc).toISOString().slice(0, 10) !== value || value.startsWith('0000-')) {
    throw new UsageError(flag + ' needs a valid date like 2026-12-01');
  }
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const localDay = (ms: number): number => {
    const parts = format.formatToParts(ms);
    const read = (type: string) => Number(parts.find(p => p.type === type)!.value);
    return read('year') * 10000 + read('month') * 100 + read('day');
  };
  // Locate the first instant in (or after) the requested local calendar day.
  // Either midnight may be missing and the two UTC offsets can differ.
  const wanted = Number(value.replaceAll('-', ''));
  let low = utc - 36 * 3600000, high = utc + 60 * 3600000;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    const day = localDay(mid);
    if (day < wanted || (after && day === wanted)) low = mid + 1;
    else high = mid;
  }
  if (localDay(after ? low - 1 : low) !== wanted) {
    throw new UsageError(flag + ' does not exist in the selected time zone');
  }
  return low;
}

export function explain(term: string | undefined, lang: Lang): string {
  const g = GLOSSARY[lang];
  if (term) {
    const hit = g.find(([k, n]) => k === term.toLowerCase() || n.toLowerCase() === term.toLowerCase());
    if (!hit) return (lang === 'ja' ? '説明がない言葉です：' : 'No explanation for: ') + term + '\n' + (lang === 'ja' ? '使える言葉：' : 'Words: ') + g.map(([k]) => k).join(', ') + '\n';
    return hit[1] + ' (' + hit[0] + ')\n  ' + hit[2] + '\n';
  }
  return g.map(([k, n, d]) => n + ' (' + k + ')\n  ' + d).join('\n\n') + '\n';
}

export async function main(argv: string[], io: CliIO, stdio?: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream }): Promise<number> {
  let lang: Lang = detectLang(io.env);
  const p: Params = { ...DEFAULT_PARAMS, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };
  const reports: Array<{ kind: Kind; file?: string }> = [];
  let out = ''; let demo = false; let interactive = false; let quiet = false; let now = false; let latest = false;
  let explainTerm: string | null = null; let failOn = 'none'; let max = 500; let sessionPrefix: string | undefined;
  let days: number | undefined; let since: string | undefined; let until: string | undefined; let jsonStdout = false;
  const targets: string[] = [];
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!;
      const next = () => { const v = argv[++i]; if (v === undefined || (v.startsWith('--') && v.length > 2)) throw new UsageError(a + ' needs a value'); return v; };
      const int = (min = 0) => { const n = Number(next()); if (!Number.isInteger(n) || n < min) throw new UsageError(a + ' needs a whole number' + (min ? ' of at least ' + min : '')); return n; };
      const optFile = (ext: string, allowDash = false) => { const v = argv[i + 1]; if (v !== undefined && (v.toLowerCase().endsWith(ext) || (allowDash && v === '-'))) { i++; return v; } return undefined; };
      if (a === '--help' || a === '-h') { io.out(HELP + '\n'); return 0; }
      else if (a === '--version' || a === '-v') { io.out(VERSION + '\n'); return 0; }
      else if (a === '--html') reports.push({ kind: 'html', file: optFile('.html') });
      else if (a === '--md') reports.push({ kind: 'md', file: optFile('.md') });
      else if (a === '--json') { const f = optFile('.json', true); if (f === '-') jsonStdout = true; else reports.push({ kind: 'json', file: f }); }
      else if (a === '--out') out = next();
      else if (a === '--lang') { const v = next(); if (v !== 'en' && v !== 'ja') throw new UsageError('--lang must be en or ja'); lang = v; }
      else if (a === '--demo') demo = true;
      else if (a === '--interactive' || a === '-i') interactive = true;
      else if (a === '--quiet' || a === '-q') quiet = true;
      else if (a === '--no-color') { /* output has no colours; accepted for scripts */ }
      else if (a === '--now') now = true;
      else if (a === '--latest') latest = true;
      else if (a === '--show-titles') p.showTitles = true;
      else if (a === '--explain') { const v = argv[i + 1]; explainTerm = v && !v.startsWith('-') ? (i++, v) : ''; }
      else if (a === '--session') sessionPrefix = next();
      else if (a === '--days') days = int(1);
      else if (a === '--since') since = next();
      else if (a === '--until') until = next();
      else if (a === '--max') max = int(1);
      else if (a === '--handoff-tokens') p.handoffTokens = int(0);
      else if (a === '--min-saving-pct') { const n = Number(next()); if (!(n >= 0 && n <= 100)) throw new UsageError('--min-saving-pct must be between 0 and 100'); p.minSavingPct = n; }
      else if (a === '--min-saving-tokens') p.minSavingTokens = int(0);
      else if (a === '--warn-carry') p.warnCarry = int(1);
      else if (a === '--rates') { const r = parseRatesOption(next()); if (!r) throw new UsageError('--rates needs three positive numbers: uncached,cached,output (costUsdTicks per token)'); p.ratesOverride = r; }
      else if (a === '--fx') { const n = Number(next()); if (!Number.isFinite(n) || n <= 0) throw new UsageError('--fx needs a positive number: your currency per 1 USD'); p.fx = n; }
      else if (a === '--fx-label') p.fxLabel = next().slice(0, 8);
      else if (a === '--tz') { const v = next(); if (!validTz(v)) throw new UsageError('unknown time zone: ' + v); p.tz = v; }
      else if (a === '--fail-on') { const v = next(); if (!['none', 'restart', 'heavy', 'spike', 'any'].includes(v)) throw new UsageError('--fail-on must be none, restart, heavy, spike or any'); failOn = v; }
      else if (a.startsWith('-') && a !== '-') throw new UsageError('unknown option: ' + a + ' (see --help)');
      else targets.push(a);
    }
    if (explainTerm !== null) { io.out(explain(explainTerm || undefined, lang)); return 0; }
    if (interactive) return await runInteractive({ input: stdio?.input ?? process.stdin, output: stdio?.output ?? process.stdout, env: io.env, cwd: io.cwd, lang: argv.includes('--lang') ? lang : undefined, params: p });
    if (targets.length > 1) throw new UsageError('give one file or folder at a time');
    if (demo && targets.length) throw new UsageError('--demo does not take a path');
    if (p.fxLabel && !p.fx) throw new UsageError('--fx-label needs --fx');
    let sinceMs = since ? dayBoundary(since, '--since', p.tz) : undefined;
    const untilMs = until ? dayBoundary(until, '--until', p.tz, true) : undefined;
    if (sinceMs !== undefined && untilMs !== undefined && sinceMs >= untilMs) {
      throw new UsageError('--since must not be later than --until');
    }
    if (days) sinceMs = Math.max(sinceMs ?? 0, Date.now() - days * 86_400_000);
    let sessions; let inputs: string[] = []; let skipped: Array<{ file: string; reason: string }> = [];
    if (demo) {
      sessions = demoSessions();
      if (!reports.length) reports.push({ kind: 'html' }, { kind: 'md' }, { kind: 'json' });
      if (!out) out = 'pool-gauge-demo-report';
    } else {
      const r = await loadSessions(targets[0] ? path.resolve(io.cwd, targets[0]) : undefined, { max, latest, sessionPrefix, sinceMs, untilMs }, io.env);
      sessions = r.sessions; skipped = r.skipped; inputs = r.inputs;
    }
    const rep = buildReport(sessions, p, { demo, now, skipped });
    const say = jsonStdout ? io.err : io.out;
    say(renderText(rep, lang, { quiet }));
    if (jsonStdout) io.out(renderJson(rep));
    if (reports.length) {
      const dir = path.resolve(io.cwd, out || 'pool-gauge-report');
      const destinations = reports.map(({ kind, file }) => ({
        kind, file: file ? path.resolve(io.cwd, file) : path.join(dir, 'report.' + kind),
      }));
      const files = await writeReports(rep, destinations, lang, inputs);
      if (!quiet) say((lang === 'ja' ? 'レポートを保存しました：' : 'Reports saved:') + '\n' + files.map((f) => '  ' + mask(f)).join('\n') + '\n');
    }
    if (demo) return 0;
    if (!rep.totals.inputTokens || rep.nowUnavailable) return 2;
    if (now && rep.now?.warn) return 1;
    const anyRestart = rep.sessions.some((s) => s.verdict === 'restart');
    const anyHeavy = anyRestart || rep.sessions.some((s) => s.verdict === 'heavy');
    const anySpike = rep.days.some((d) => d.spike);
    if ((failOn === 'restart' && anyRestart) || (failOn === 'heavy' && anyHeavy) || (failOn === 'spike' && anySpike) || (failOn === 'any' && (anyHeavy || anySpike))) return 1;
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { io.err('pool-gauge: ' + mask(e.message) + '\n'); return 3; }
    io.err('pool-gauge: internal error: ' + mask(String((e as Error)?.stack || e)) + '\n');
    return 3;
  }
}

// npm exposes the executable through a symlink on Unix. Node resolves
// import.meta.url to its target but keeps the link name in argv[1].
const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
})();
if (isMain) {
  for (const st of [process.stdout, process.stderr]) st.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(process.exitCode ?? 0); throw e; });
  main(process.argv.slice(2), { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s), env: process.env, cwd: process.cwd() })
    .then((code) => { process.exitCode = code; });
}
