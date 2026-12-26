import { promises as fs } from 'node:fs';
import path from 'node:path';
import { analyze, nowCheck, type Params, type Report } from './analyze.js';
import { defaultSessionsDir, loadSession, resolveTargets } from './discover.js';
import type { Lang } from './i18n.js';
import { mask } from './mask.js';
import type { Session } from './model.js';
import { parseText } from './parse.js';
import { renderHtml, renderJson, renderMarkdown } from './report.js';
import { demoFiles } from './synth.js';
import { UsageError } from './util.js';

export interface Selection { max: number; latest: boolean; sessionPrefix?: string; sinceMs?: number; untilMs?: number }

function lastMs(s: Session): number { return s.turns.reduce((latest, t) => Math.max(latest, t.endMs ?? t.startMs ?? 0), 0); }

export function demoSessions(): Session[] {
  return demoFiles().map((f) => {
    const parse = (n: string) => (f.files[n] ? JSON.parse(f.files[n]!) : undefined);
    const [enc, id] = f.dir.split('/');
    return parseText(f.files['updates.jsonl']!, { usageJson: parse('usage.json'), signals: parse('signals.json'), summary: parse('summary.json') }, f.dir + '/updates.jsonl', { id: id!, project: decodeURIComponent(enc!).split('/').pop()! });
  });
}

export async function loadSessions(target: string | undefined, sel: Selection, env: NodeJS.ProcessEnv): Promise<{ sessions: Session[]; skipped: Array<{ file: string; reason: string }>; root: string; inputs: string[] }> {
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
  return { sessions: list.slice(0, sel.max), skipped, root, inputs: found.map(f => f.file) };
}

export function buildReport(sessions: Session[], p: Params, opts: { demo?: boolean; now?: boolean; skipped?: Array<{ file: string; reason: string }> }): Report {
  const rep = analyze(sessions, p, { demo: opts.demo, skipped: opts.skipped });
  if (opts.now) {
    const newest = [...rep.sessions].sort((a, b) => (b.lastActiveMs ?? 0) - (a.lastActiveMs ?? 0) || a.id.localeCompare(b.id))[0];
    const s = newest && sessions.find((x) => x.meta.id === newest.id);
    if (newest && s) rep.now = nowCheck(newest, rep.rates, p, s);
    if (newest && !rep.now) rep.nowUnavailable = true;
  }
  return rep;
}

export type Kind = 'html' | 'md' | 'json';
type Destination = { kind: Kind; file: string };

async function existingFile(file: string) {
  try {
    const info = await fs.lstat(file);
    if (!info.isFile()) throw new UsageError('Choose a regular file for each report.');
    return info;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

// Keep input paths outside of Report so absolute names never reach JSON output.
export async function writeReports(rep: Report, reports: Destination[], lang: Lang, inputs: string[] = []): Promise<string[]> {
  const reserved = new Set<string>();
  const key = (name: string) => process.platform === 'linux' ? name : name.toLowerCase();
  const realDirs = new Map<string, string>();
  for (const file of inputs) {
    const dir = path.dirname(file);
    if (!realDirs.has(dir)) realDirs.set(dir, await fs.realpath(dir).catch(() => dir));
    const folder = realDirs.get(dir)!;
    reserved.add(key(path.join(folder, path.basename(file))));
    if (path.basename(file) === 'updates.jsonl') {
      for (const side of ['usage.json', 'signals.json', 'summary.json']) reserved.add(key(path.join(folder, side)));
    }
  }

  const stages: string[] = [];
  const prepared: Array<{ file: string; next: string; backup?: string }> = [];
  let saved = 0;
  let recover = false;
  try {
    for (const { kind, file } of reports) {
      const dir = path.dirname(file);
      await fs.mkdir(dir, { recursive: true });
      const id = key(path.join(await fs.realpath(dir), path.basename(file)));
      if (reserved.has(id)) throw new UsageError('Choose distinct report paths outside the session inputs.');
      reserved.add(id);
      const existing = await existingFile(file);
      const stage = await fs.mkdtemp(path.join(dir, '.pool-gauge-'));
      stages.push(stage);
      const next = path.join(stage, 'next');
      const backup = existing ? path.join(stage, 'previous') : undefined;
      if (backup) await fs.copyFile(file, backup);
      const body = kind === 'html' ? renderHtml(rep, lang) : kind === 'md' ? renderMarkdown(rep, lang) : renderJson(rep);
      await fs.writeFile(next, body, { flag: 'wx', mode: existing ? existing.mode & 0o777 : 0o600 });
      prepared.push({ file, next, backup });
    }
    for (const entry of prepared) {
      await fs.rename(entry.next, entry.file);
      saved++;
    }
    return prepared.map(p => p.file);
  } catch (error) {
    for (const { file, backup } of prepared.slice(0, saved).reverse()) {
      try {
        if (backup) await fs.rename(backup, file);
        else await fs.unlink(file);
      } catch { recover = true; }
    }
    if (recover) throw new UsageError('Recovery failed. Keep the .pool-gauge- folders next to the reports for manual recovery.');
    if (error instanceof UsageError) throw error;
    throw new UsageError('Cannot save reports. Check the available space and close any open report files.');
  } finally {
    if (!recover) for (const stage of stages) await fs.rm(stage, { recursive: true, force: true });
  }
}

export async function writeReport(rep: Report, kind: Kind, file: string, lang: Lang): Promise<string> {
  await writeReports(rep, [{ kind, file }], lang);
  return file;
}
