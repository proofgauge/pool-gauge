import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Session } from './model.js';
import { buildSession, GrokParser, type SideFiles } from './parse.js';
import { UsageError } from './util.js';

const MAX_SIDE_BYTES = 5 * 1024 * 1024;

/** Default Grok Build sessions folder: $GROK_HOME/sessions or ~/.grok/sessions. */
export function defaultSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.POOL_GAUGE_HOME || os.homedir();
  return path.join(env.GROK_HOME || path.join(home, '.grok'), 'sessions');
}

export interface FoundSession { file: string; mtimeMs: number }

/** Finds updates.jsonl files under a folder (depth-limited, newest first). */
export async function findSessionFiles(dir: string, maxDepth = 6): Promise<FoundSession[]> {
  const out: FoundSession[] = [];
  async function walk(d: string, depth: number) {
    let entries: import('node:fs').Dirent[];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < maxDepth && !['node_modules', '.git', 'subagents', 'compaction_checkpoints', 'terminal'].includes(e.name)) await walk(full, depth + 1); continue; }
      if (e.isFile() && e.name === 'updates.jsonl') {
        try { out.push({ file: full, mtimeMs: (await fs.stat(full)).mtimeMs }); } catch { /* vanished */ }
      }
    }
  }
  await walk(dir, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file));
}

async function readJson(file: string): Promise<unknown> {
  try {
    const st = await fs.stat(file);
    if (st.size > MAX_SIDE_BYTES) return undefined;
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch { return undefined; }
}

/** Project label: last segment of the decoded working folder (full paths are never shown). */
export function projectLabel(file: string, cwdFile?: string): string {
  const parts = file.split(/[\/\\]/);
  const enc = cwdFile || (parts.length >= 3 ? parts[parts.length - 3]! : '');
  let dec = enc;
  try { dec = decodeURIComponent(enc); } catch { /* keep */ }
  const seg = dec.split(/[\/\\]/).filter(Boolean).pop();
  return seg || 'project';
}

/** Reads one session (streaming, so very large logs stay within memory). */
export async function loadSession(file: string): Promise<Session> {
  const dir = path.dirname(file);
  const p = new GrokParser();
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const l of rl) p.line(l);
  const side: SideFiles = {};
  if (path.basename(file) === 'updates.jsonl') {
    side.usageJson = await readJson(path.join(dir, 'usage.json'));
    side.signals = await readJson(path.join(dir, 'signals.json'));
    side.summary = await readJson(path.join(dir, 'summary.json'));
    try { side.cwdFile = (await fs.readFile(path.join(path.dirname(dir), '.cwd'), 'utf8')).trim(); } catch { /* none */ }
  }
  const s = buildSession(file, p, side, { id: path.basename(dir), project: projectLabel(file, side.cwdFile) });
  if (!p.isGrok && s.turns.length === 0) s.warnings.push('not a Grok Build session log');
  return s;
}

/** Resolves a file or folder to session logs. */
export async function resolveTargets(target: string): Promise<FoundSession[]> {
  let st;
  try { st = await fs.stat(target); } catch { throw new UsageError('cannot find: ' + target); }
  if (st.isFile()) return [{ file: target, mtimeMs: st.mtimeMs }];
  const direct = path.join(target, 'updates.jsonl');
  try { const s2 = await fs.stat(direct); if (s2.isFile()) return [{ file: direct, mtimeMs: s2.mtimeMs }]; } catch { /* folder of sessions */ }
  return findSessionFiles(target);
}
