import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Params } from './analyze.js';
import { defaultSessionsDir } from './discover.js';
import type { Lang } from './i18n.js';
import { mask } from './mask.js';
import { renderText } from './report.js';
import { buildReport, demoSessions, loadSessions, writeReports, type Kind } from './run.js';
import { UsageError } from './util.js';

export interface InteractiveOptions { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; env: NodeJS.ProcessEnv; cwd: string; lang?: Lang; params: Params }

const T = {
  en: {
    title: 'pool-gauge: guided mode',
    intro: [
      'This shows where your Grok Build tokens went, and when starting a fresh session would have saved them.',
      'It only reads the session files Grok Build keeps on this computer. It cannot see your Grok Bot / Ultra weekly pool %.',
      'Nothing leaves this computer. Press Enter to accept the answer shown in [brackets].',
    ],
    what: (dir: string, n: number) => 'Step 1/2. What do you want to see?\n  1) Try the demo first (made-up sample data, takes a few seconds)\n  2) All my Grok Build sessions (' + n + ' found in ' + dir + ')\n  3) Check my newest session right now (is it getting expensive?)\n  4) A session file or folder I choose (drag it into this window)\n  [' + (n ? '2' : '1') + '] > ',
    none: 'No Grok Build sessions were found in the usual folder. Try the demo (1) or choose a folder (4).',
    askPath: 'Drag the updates.jsonl file or its folder into this window, or paste its path, then press Enter.\n  > ',
    missing: (p: string) => 'Cannot find: ' + p + '\n  Check the path and try again.',
    bad: 'Please type one of the numbers shown.',
    out: (d: string) => 'Step 2/2. Where should the report be saved? [' + d + ']\n  > ',
    running: 'Reading the sessions...',
    open: 'Open this file in your browser to see the charts:',
    tooMany: 'The answers did not fit. Nothing was checked.',
    noInput: 'No answer received. Nothing was checked.',
    error: 'Could not start:',
    exitNote: 'Guided mode ends with exit code 0 when the check ran. For CI exit codes use the command line (see README).',
  },
  ja: {
    title: 'pool-gauge ガイドモード',
    intro: [
      'Grok Build のトークンがどこで増えたか、どこで新しいセッションにすれば節約できたかを表示します。',
      '読むのは、このパソコンに Grok Build が保存しているセッションのファイルだけです。Grok Bot / Ultra の週間プールの％は見えません。',
      'データはこのパソコンの外に出ません。[かっこ] の答えでよければ、そのままEnterを押してください。',
    ],
    what: (dir: string, n: number) => 'ステップ1/2　何を見ますか？\n  1) まずデモを試す（作り物のサンプル・数秒で終わります）\n  2) 自分の Grok Build のセッション全部（' + dir + ' に ' + n + '件）\n  3) 最新のセッションをいまチェック（重くなっていないか）\n  4) 自分で選ぶファイルまたはフォルダ（この画面にドラッグ）\n  [' + (n ? '2' : '1') + '] > ',
    none: 'いつもの場所に Grok Build のセッションが見つかりませんでした。デモ（1）か、フォルダを選ぶ（4）をお試しください。',
    askPath: 'updates.jsonl ファイルかそのフォルダをこの画面にドラッグするか、場所（パス）を貼り付けて、Enterを押してください。\n  > ',
    missing: (p: string) => '見つかりません：' + p + '\n  場所（パス）を確かめて、もう一度入力してください。',
    bad: '表示されている番号のどれかを入力してください。',
    out: (d: string) => 'ステップ2/2　レポートの保存先フォルダ [' + d + ']\n  > ',
    running: 'セッションを読んでいます...',
    open: 'このファイルをブラウザで開くと、グラフが見られます：',
    tooMany: '入力が合わなかったため、何もせずに終了します。',
    noInput: '入力がなかったため、何もせずに終了します。',
    error: '始められませんでした：',
    exitNote: 'ガイドモードは、確認が実行できれば終了コード0で終わります。CIで使う終了コードはコマンド版をご利用ください（READMEを参照）。',
  },
};

export function cleanPath(input: string): string {
  let s = input.trim();
  if (s.startsWith('& ')) s = s.slice(2).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (s.startsWith('file://')) { try { s = fileURLToPath(s); } catch { /* keep */ } }
  if (process.platform !== 'win32') s = s.replace(/\\([ ()&'"[\]])/g, '$1');
  return s;
}

class LineReader {
  private buf = ''; private lines: string[] = []; private ended = false; private waiters: Array<(v: string | null) => void> = [];
  constructor(input: NodeJS.ReadableStream) {
    input.setEncoding?.('utf8');
    input.on('data', (d: string | Buffer) => { this.buf += d.toString(); this.drain(); });
    input.on('end', () => { if (this.buf) { this.lines.push(this.buf); this.buf = ''; } this.ended = true; this.drain(); });
    input.resume?.();
  }
  private drain() {
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) { this.lines.push(this.buf.slice(0, i).replace(/\r$/, '')); this.buf = this.buf.slice(i + 1); }
    while (this.waiters.length && (this.lines.length || this.ended)) this.waiters.shift()!(this.lines.length ? this.lines.shift()! : null);
  }
  next(): Promise<string | null> { return new Promise((res) => { this.waiters.push(res); this.drain(); }); }
}

export async function runInteractive(o: InteractiveOptions): Promise<number> {
  try { return await wizard(o); } finally { (o.input as { pause?: () => void }).pause?.(); }
}

async function countSessions(dir: string): Promise<number> {
  try { const { findSessionFiles } = await import('./discover.js'); return (await findSessionFiles(dir)).length; } catch { return 0; }
}

async function wizard(o: InteractiveOptions): Promise<number> {
  const w = (s: string) => { o.output.write(s); };
  const reader = new LineReader(o.input);
  const ask = async (q: string): Promise<string | null> => { w(q); const a = await reader.next(); if (a !== null && !(o.input as { isTTY?: boolean }).isTTY) w('\n'); return a; };
  let lang: Lang = o.lang ?? (/^ja/i.test(o.env.POOL_GAUGE_LANG || o.env.LANG || o.env.LC_ALL || '') ? 'ja' : 'en');
  if (!o.lang) {
    const def = lang === 'ja' ? '1' : '2';
    const a = await ask('Language / 言語: 1) 日本語  2) English [' + def + '] > ');
    if (a === null) { w(T[lang].noInput + '\n'); return 3; }
    const v = a.trim() || def;
    lang = v === '1' || /^ja|日本/.test(v) ? 'ja' : 'en';
  }
  const t = T[lang];
  w('\n' + t.title + '\n' + t.intro.map((l) => '  ' + l).join('\n') + '\n\n');
  const dir = defaultSessionsDir(o.env);
  const n = await countSessions(dir);
  let mode: 'demo' | 'all' | 'now' | 'path' | null = null;
  let target: string | undefined;
  for (let tries = 0; tries < 3 && !mode; tries++) {
    const a = await ask(t.what(mask(dir), n));
    if (a === null) { w(t.noInput + '\n'); return 3; }
    const v = a.trim() || (n ? '2' : '1');
    if (v === '1') mode = 'demo';
    else if (v === '2' || v === '3') { if (!n) { w(t.none + '\n'); continue; } mode = v === '2' ? 'all' : 'now'; }
    else if (v === '4' || v.length > 1) {
      let first = v.length > 1 ? v : null;
      for (let k = 0; k < 3 && !target; k++) {
        const pth = first ?? (await ask(t.askPath));
        first = null;
        if (pth === null) { w(t.noInput + '\n'); return 3; }
        const c = cleanPath(pth);
        if (!c) continue;
        const abs = path.resolve(o.cwd, c);
        try { await fs.stat(abs); target = abs; } catch { w(t.missing(mask(c)) + '\n'); }
      }
      if (!target) { w(t.tooMany + '\n'); return 3; }
      mode = 'path';
    } else w(t.bad + '\n');
  }
  if (!mode) { w(t.tooMany + '\n'); return 3; }
  const defOut = mode === 'demo' ? './pool-gauge-demo-report' : './pool-gauge-report';
  const outAns = await ask(t.out(defOut));
  if (outAns === null) { w(t.noInput + '\n'); return 3; }
  const outDir = path.resolve(o.cwd, cleanPath(outAns) || defOut);
  w(t.running + '\n\n');
  try {
    const data = mode === 'demo' ? { sessions: demoSessions(), inputs: [], skipped: [] }
      : await loadSessions(target, { max: 500, latest: false }, o.env);
    const rep = buildReport(data.sessions, o.params, { demo: mode === 'demo', now: mode === 'now', skipped: data.skipped });
    w(renderText(rep, lang) + '\n');
    const kinds: Kind[] = ['html', 'md', 'json'];
    const destinations = kinds.map(kind => ({ kind, file: path.join(outDir, 'report.' + kind) }));
    const [html] = await writeReports(rep, destinations, lang, data.inputs);
    w(t.open + '\n  ' + mask(html) + '\n\n' + t.exitNote + '\n');
    return 0;
  } catch (e) {
    w(t.error + ' ' + mask(e instanceof UsageError ? e.message : String(e)) + '\n');
    return 3;
  }
}
