import { promises as fs } from 'node:fs';
import path from 'node:path';
import { analyze, nowCheck, type Params, type Report } from './analyze.js';
import { defaultSessionsDir, loadSession, resolveTargets } from './discover.js';
import type { Lang } from './i18n.js';
import { mask } from './mask.js';
import type { Session } from './model.js';
import { parseText } from './parse.js';
import { fitRatesByModel } from './rates.js';
import { renderHtml, renderJson, renderMarkdown } from './report.js';
import { demoFiles } from './synth.js';
import { UsageError } from './util.js';

export interface Selection { max: number; latest: boolean; sessionPrefix?: string; sinceMs?: number; untilMs?: number }

function lastMs(s: Session): number { return Math.max(0, ...s.turns.map((t) => t.endMs ?? t.startMs ?? 0)); }

export function demoSessions(): Session[] {
  return demoFiles().map((f) => {
    const parse = (n: string) => (f.files[n] ? JSON.parse(f.files[n]!) : undefined);
    const [enc, id] = f.dir.split('/');
    return parseText(f.files['updates.jsonl']!, { usageJson: parse('usage.json'), signals: parse('signals.json'), summary: parse('summary.json') }, f.dir + '/updates.jsonl', { id: id!, project: decodeURIComponent(enc!).split('/').pop()! });
  });
}

export async function loadSessions(target: string | undefined, sel: Selection, env: NodeJS.ProcessEnv): Promise<{ sessions: Session[]; skipped: Array<{ file: string; reason: string }>; root: string }> {
  const root = target ?? defaultSessionsDir(env);
  if (!target) { try { await fs.stat(root); } catch { throw new UsageError('no Grok Build sessions folder found at ' + mask(root) + '. Give a path, or try --demo.'); } }
  const found = await resolveTargets(root);
  const sessions: Session[] = []; const skipped: Array<{ file: string; reason: string }> = [];
  for (const f of found) {
    try {
      const s = await loadSession(f.file);
      if (!s.turns.length) { skipped.push({ file: mask(path.basename(path.dirname(f.file)) + '/' + path.basename(f.file)), reason: s.warnings.join('; ') || 'no turns' }); continue; }
      sessions.push(s);
    } catch (e) { skipped.push({ file: mask(path.basename(f.file)), reason: mask(String((e as Error).message || e)) }); }
  }
  let list = sessions.sort((a, b) => lastMs(b) - lastMs(a) || a.meta.id.localeCompare(b.meta.id));
  if (sel.sessionPrefix) list = list.filter((s) => s.meta.id.startsWith(sel.sessionPrefix!));
  if (sel.sinceMs !== undefined) list = list.filter((s) => lastMs(s) >= sel.sinceMs!);
  if (sel.untilMs !== undefined) list = list.filter((s) => lastMs(s) < sel.untilMs!);
  if (sel.latest) list = list.slice(0, 1);
  return { sessions: list.slice(0, sel.max), skipped, root };
}

export function buildReport(sessions: Session[], p: Params, opts: { demo?: boolean; now?: boolean; skipped?: Array<{ file: string; reason: string }> }): Report {
  const rep = analyze(sessions, p, { demo: opts.demo, skipped: opts.skipped });
  if (opts.now) {
    const newest = [...rep.sessions].sort((a, b) => (b.lastActiveMs ?? 0) - (a.lastActiveMs ?? 0) || a.id.localeCompare(b.id))[0];
    const s = newest && sessions.find((x) => x.meta.id === newest.id);
    if (newest && s) rep.now = nowCheck(newest, p.ratesOverride ? {} : fitRatesByModel(sessions), p, s);
  }
  return rep;
}

export type Kind = 'html' | 'md' | 'json';
export async function writeReport(rep: Report, kind: Kind, file: string, lang: Lang): Promise<string> {
  const body = kind === 'html' ? renderHtml(rep, lang) : kind === 'md' ? renderMarkdown(rep, lang) : renderJson(rep);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body, 'utf8');
  return file;
}
