export type Lang = 'en' | 'ja';

export function fmtTok(n: number, lang: Lang): string {
  const a = Math.abs(n);
  if (lang === 'ja') {
    if (a >= 1e8) return (n / 1e8).toFixed(a >= 1e9 ? 1 : 2).replace(/\.?0+$/, '') + '億';
    if (a >= 1e4) return (n / 1e4).toFixed(a >= 1e6 ? 0 : 1).replace(/\.0$/, '') + '万';
    return Math.round(n).toLocaleString('en-US');
  }
  if (a >= 1e6) return Number((n / 1e6).toFixed(a >= 1e8 ? 0 : 2)) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return Math.round(n).toLocaleString('en-US');
}
export function fmtUsd(usd: number): string {
  const a = Math.abs(usd);
  if (a === 0) return '$0';
  if (a < 0.01) return '$' + usd.toFixed(4);
  if (a < 100) return '$' + usd.toFixed(2);
  return '$' + Math.round(usd).toLocaleString('en-US');
}
export function fmtPct(x: number): string { return (Math.round(x * 10) / 10).toFixed(x >= 10 ? 0 : 1).replace(/\.0$/, '') + '%'; }
export function fmtGap(sec: number, lang: Lang): string {
  if (sec < 90) return sec + (lang === 'ja' ? '秒' : ' s');
  if (sec < 5400) return Math.round(sec / 60) + (lang === 'ja' ? '分' : ' min');
  return (Math.round(sec / 360) / 10) + (lang === 'ja' ? '時間' : ' h');
}

export const VERDICT: Record<Lang, Record<string, string>> = {
  en: { restart: '🔴 Should have restarted', heavy: '🟡 Getting heavy', fine: '🟢 Fine', 'not-enough-data': '⚪ Not enough data' },
  ja: { restart: '🔴 途中で新しいセッションにした方がよかった', heavy: '🟡 重くなってきている', fine: '🟢 問題なし', 'not-enough-data': '⚪ 判定できるデータが足りない' },
};
export const REASON: Record<Lang, Record<string, string>> = {
  en: { 'restart-point': 'a fresh session would have saved a lot', 'carried-context': 'a lot of earlier conversation is re-sent on every call', 'heavy-item': 'one big tool output was re-sent many times', 'retry-loop': 'the same command was repeated in a loop', 'single-turn': 'only one turn (nothing to restart)', 'no-usage': 'no usage numbers in the log', 'no-baseline': 'the context counter is missing', 'usage-semantics': 'per-turn usage could not be read safely' },
  ja: { 'restart-point': '新しいセッションにしていれば大きく節約できた', 'carried-context': 'それまでの会話が毎回まとめて送り直されている', 'heavy-item': '大きなツール出力が何度も送り直されている', 'retry-loop': '同じコマンドを何度も繰り返している', 'single-turn': '1ターンだけ（切り替える場面がない）', 'no-usage': 'ログに使用量の数字がない', 'no-baseline': '文脈の大きさの記録がない', 'usage-semantics': 'ターンごとの使用量を安全に読めなかった' },
};

export const T = {
  en: {
    title: 'pool-gauge: where did your Grok Build tokens go?',
    scope: 'Scope: local Grok Build sessions on this computer only. This is NOT your Grok Bot / Ultra weekly pool % (that number is not stored on your computer).',
    demo: 'SAMPLE DATA — not your usage',
    summary: (s: number, t: number) => s + ' session(s), ' + t + ' turn(s)',
    uncertain: (n: number) => 'Excluded ' + n + ' session(s) from totals and forecasts. Per-turn usage could not be verified. Keep usage.json beside updates.jsonl.',
    nowUnavailable: 'No forecast for the newest session. The latest turn needs complete usage and context counters.',
    input: 'input tokens', cached: 'cached', output: 'output tokens', apiEq: 'API-equivalent',
    whereWent: 'Where the input tokens went',
    parts: { baseline: 'baseline (system prompt + tools, re-sent on every call)', history: 'carried history (earlier turns re-sent)', work: 'work in the turn (tool outputs, thinking)' },
    partsShort: { baseline: 'baseline', history: 'carried history', work: 'work in the turn' },
    rates: 'Rates read from your own logs (per million tokens: uncached / cached / output)',
    noRates: 'Rates could not be read exactly from your logs, so restart estimates are shown in tokens only.',
    fitErr: 'fit error',
    topSessions: 'Sessions, most avoidable first',
    turns: 'turn(s)', calls: 'model calls',
    restart: (n: number, lo: string, hi: string, pl: string, ph: string, last: number) => 'Starting a fresh session before turn ' + n + ' would have avoided about ' + lo + '–' + hi + ' input tokens (' + pl + '–' + ph + ' of turns ' + n + '–' + last + '), estimate.',
    restartUsd: (lo: string, hi: string) => '≈ ' + lo + '–' + hi + ' API-equivalent after the fresh-start cost',
    best: (n: number) => 'Biggest saving: before turn ' + n,
    carried: (t: string) => 'Now carrying ' + t + ' tokens of earlier conversation into every call.',
    bust: (n: number, gap: string) => 'Cache dropped at turn ' + n + (gap ? ' after an idle gap of ' + gap : ''),
    rereads: (n: number, files: string, carry: string) => 'Re-read without changes: ' + n + '× (' + files + '), re-sent ≈ ' + carry + ' tokens',
    loop: (tool: string, calls: number, turn: number) => 'Repeated ' + tool + ' ' + calls + '× in turn ' + turn,
    tiny: (l: string) => 'Short prompt, big bill: turn(s) ' + l + ' (a prompt under 200 characters cost 3× or more than turn 1)',
    cancelled: (n: number, tok: string) => n + ' cancelled turn(s) still used ' + tok + ' input tokens',
    rewound: (n: number, tok: string) => n + ' rewound turn(s) used ' + tok + ' input tokens before they were undone',
    images: (n: number, kb: string) => n + ' image(s) / screenshot(s), ' + kb + ' KB of image data',
    unknownPayload: (n: number) => n + ' large unrecognised payload(s) (maybe images in a format pool-gauge does not know yet)',
    heavyItem: (label: string, tok: string, calls: number, carry: string) => 'Heaviest item: ' + label + ' (≈' + tok + ' tokens, re-sent ' + calls + '× ≈ ' + carry + ')',
    more: (n: number) => '…and ' + n + ' more session(s) with nothing to flag or too little data (see the HTML/JSON report).',
    days: 'Days', spike: 'Spike day', spikeLine: (d: string, tok: string, med: string) => 'Spike day ' + d + ': ' + tok + ' input tokens (typical day ' + med + ')',
    noSpikeRule: (n: number) => 'Spike check needs at least 7 active days; you have ' + n + '. Busiest days are listed instead.',
    busiest: 'Busiest days',
    win: { '24h': '24 h', '7d': '7 days' } as Record<string, string>,
    nowNoGain: 'A fresh session would not save anything yet: the carried part is still smaller than a hand-off note.',
    window: (l: string, tok: string) => 'Last ' + l + ' of data: ' + tok + ' input tokens. Top:',
    next: 'Next: open the HTML report for charts, or run with --explain to learn the words.',
    saved: 'Reports saved:',
    nowTitle: 'Newest session check (--now)',
    now: (c: string, ctx: string) => 'This session now re-sends ' + c + ' tokens of earlier conversation on every model call (context ' + ctx + ').',
    nowProj: (calls: number, a: string, b: string) => 'Next follow-up (≈' + calls + ' calls): about ' + a + ' input tokens here vs ' + b + ' in a fresh session (projection from your last 3 turns).',
    nowWarn: (t: string) => 'Above your warning level (' + t + ' tokens): consider a fresh session with a short hand-off note, or /compact.',
    nowOk: (t: string) => 'Below your warning level (' + t + ' tokens).',
    noData: 'No Grok Build usage data found.',
    warnings: 'Notes', disclaimer: 'Disclaimer', estimate: 'estimate', measured: 'measured', derived: 'derived',
  },
  ja: {
    title: 'pool-gauge：Grok Build のトークンはどこで増えた？',
    scope: '対象：このパソコンにある Grok Build のセッションだけです。Grok Bot / Ultra の「週間プールの何％」ではありません（その数字はパソコンに保存されていません）。',
    demo: 'サンプルデータです（あなたの利用状況ではありません）',
    summary: (s: number, t: number) => 'セッション ' + s + '件・' + t + 'ターン',
    uncertain: (n: number) => 'ターン別の使用量を確認できないセッション ' + n + '件を集計・予測から除外しました。usage.json と updates.jsonl を同じフォルダーに置いてください。',
    nowUnavailable: '最新セッションの予測には、直近のターンの使用量と文脈の記録が必要です。',
    input: '入力トークン', cached: 'キャッシュ', output: '出力トークン', apiEq: 'API換算',
    whereWent: '入力トークンの内訳',
    parts: { baseline: '土台（システムプロンプトとツール定義。毎回送られる）', history: '持ち越し（それまでの会話の送り直し）', work: 'そのターンの作業（ツール出力・思考）' },
    partsShort: { baseline: '土台', history: '持ち越し', work: '作業' },
    rates: 'あなたのログから読み取った単価（100万トークンあたり：キャッシュなし / キャッシュ / 出力）',
    noRates: 'ログから単価を正確に読み取れなかったため、切り替えの見積もりはトークン数だけで表示します。',
    fitErr: '当てはめ誤差',
    topSessions: 'セッション（節約できた量が多い順）',
    turns: 'ターン', calls: '回のモデル呼び出し',
    restart: (n: number, lo: string, hi: string, pl: string, ph: string, last: number) => 'ターン' + n + 'の前に新しいセッションにしていれば、入力トークンを約' + lo + '〜' + hi + '減らせた見込みです（ターン' + n + '〜' + last + 'の' + pl + '〜' + ph + '）。見積もりです。',
    restartUsd: (lo: string, hi: string) => '切り替え時のコストを引いて API換算 約' + lo + '〜' + hi,
    best: (n: number) => '最も節約できた切り替え位置：ターン' + n + 'の前',
    carried: (t: string) => '現在、それまでの会話 ' + t + 'トークンを毎回の呼び出しで送り直しています。',
    bust: (n: number, gap: string) => 'ターン' + n + 'でキャッシュが効かなくなりました' + (gap ? '（直前に' + gap + '空いていました）' : ''),
    rereads: (n: number, files: string, carry: string) => '変更なしの読み直し：' + n + '回（' + files + '）。送り直し 約' + carry + 'トークン',
    loop: (tool: string, calls: number, turn: number) => 'ターン' + turn + 'で ' + tool + ' を' + calls + '回繰り返し',
    tiny: (l: string) => '短い指示なのに高くついたターン：' + l + '（200文字以下の指示で、ターン1の3倍以上）',
    cancelled: (n: number, tok: string) => '中断したターン ' + n + '件でも入力トークン ' + tok + 'を使っています',
    rewound: (n: number, tok: string) => '巻き戻したターン ' + n + '件で、取り消す前に入力トークン ' + tok + 'を使っています',
    images: (n: number, kb: string) => '画像・スクリーンショット ' + n + '枚（画像データ ' + kb + ' KB）',
    unknownPayload: (n: number) => '正体不明の大きなデータ ' + n + '件（pool-gauge がまだ知らない形式の画像かもしれません）',
    heavyItem: (label: string, tok: string, calls: number, carry: string) => 'いちばん重い項目：' + label + '（約' + tok + 'トークン、' + calls + '回送り直し＝約' + carry + '）',
    more: (n: number) => '…ほか ' + n + '件のセッションは、指摘なし、またはデータ不足です（HTML/JSONレポートに全件あります）。',
    days: '日別', spike: '急増日', spikeLine: (d: string, tok: string, med: string) => '急増日 ' + d + '：入力トークン ' + tok + '（ふだんの日は ' + med + '）',
    noSpikeRule: (n: number) => '急増日の判定には、使った日が7日以上必要です（現在 ' + n + '日）。代わりに多かった日を表示します。',
    busiest: '多かった日',
    win: { '24h': '24時間', '7d': '7日間' } as Record<string, string>,
    nowNoGain: '持ち越しが引き継ぎメモより小さいため、いま新しいセッションにしても節約にはなりません。',
    window: (l: string, tok: string) => 'データ上の直近' + l + '：入力トークン ' + tok + '。多い順：',
    next: '次の一歩：グラフはHTMLレポートで見られます。用語は --explain で説明します。',
    saved: 'レポートを保存しました：',
    nowTitle: '最新セッションのチェック（--now）',
    now: (c: string, ctx: string) => 'このセッションは、それまでの会話 ' + c + 'トークンを毎回の呼び出しで送り直しています（文脈 ' + ctx + '）。',
    nowProj: (calls: number, a: string, b: string) => '次の指示（約' + calls + '回の呼び出し）：このまま続けると入力 約' + a + '、新しいセッションなら 約' + b + '（直近3ターンからの見込み）。',
    nowWarn: (t: string) => '注意ライン（' + t + 'トークン）を超えています。短い引き継ぎメモを付けて新しいセッションにするか、/compact を検討してください。',
    nowOk: (t: string) => '注意ライン（' + t + 'トークン）より下です。',
    noData: 'Grok Build の使用量データが見つかりませんでした。',
    warnings: 'メモ', disclaimer: '免責事項', estimate: '見積もり', measured: '実測', derived: '計算',
  },
};

/** Plain-language glossary for --explain and the HTML report. */
export const GLOSSARY: Record<Lang, Array<[string, string, string]>> = {
  en: [
    ['token', 'Token', 'The unit AI models count text in. One token is roughly 3–4 English characters or about one Japanese character.'],
    ['context', 'Context', 'Everything the model is shown on one call: instructions, tool list, the conversation so far and tool outputs.'],
    ['model-call', 'Model call', 'One request to the model. One of your turns usually makes several (think, run a tool, look at the result, answer).'],
    ['baseline', 'Baseline', 'The fixed part sent on every model call: system prompt + tool definitions. In real Grok Build logs it was about 15,000 tokens.'],
    ['carried', 'Carried history', 'Earlier turns of the same session. They are sent again on every call, so a long session makes every new request bigger.'],
    ['cache', 'Cache', 'If the start of a request is the same as a recent one, the provider can reuse it and charge less (cached tokens). After a long pause the cache may be gone.'],
    ['fresh-session', 'Fresh session', 'A new Grok Build session. It starts with only the baseline, so earlier conversation is not re-sent.'],
    ['handoff', 'Hand-off', 'A short note you paste into the new session so it knows what you were doing. pool-gauge assumes 3,000 tokens (change with --handoff-tokens).'],
    ['estimate', 'Estimate', 'A number calculated with a stated formula, not read from the log. Shown with ≈ and as a range.'],
    ['api-equivalent', 'API-equivalent dollars', 'costUsdTicks from your logs ÷ 10,000,000,000. What the same tokens would cost at API prices. Not your subscription bill.'],
    ['pool', 'Weekly pool', 'The Grok Bot / Ultra usage limit shown in Settings → Usage. It is not stored on your computer, so pool-gauge never shows it or a percentage of it.'],
    ['carry-cost', 'Carry cost', 'A big tool output stays in the context and is re-sent on every later call: size × number of later calls.'],
    ['spike', 'Spike day', 'A day far above your normal day (median + 3.5 × spread, at least 2× the median and 500,000 tokens). Needs at least 7 active days.'],
    ['breakpoint', 'Restart point', 'The first turn where starting fresh would have saved at least 25% of the later input tokens and at least 100,000 tokens.'],
  ],
  ja: [
    ['token', 'トークン', 'AIが文章を数える単位です。英語ならおよそ3〜4文字、日本語ならおよそ1文字が1トークンです。'],
    ['context', '文脈（コンテキスト）', '1回の呼び出しでモデルに見せる内容すべてです。指示、ツール一覧、それまでの会話、ツールの出力が入ります。'],
    ['model-call', 'モデル呼び出し', 'モデルへの1回のリクエストです。1回の指示（ターン）で、考える→ツールを使う→結果を見る→答える、と何回も呼び出します。'],
    ['baseline', '土台', '毎回の呼び出しで必ず送られる部分です（システムプロンプトとツール定義）。実際の Grok Build のログでは約1万5千トークンでした。'],
    ['carried', '持ち越し', '同じセッションのそれまでの会話です。毎回の呼び出しで送り直されるため、セッションが長いほど1回ごとの量が増えます。'],
    ['cache', 'キャッシュ', '直前と同じ始まりのリクエストは使い回せて、安く数えられます（キャッシュされたトークン）。長く間が空くと効かなくなることがあります。'],
    ['fresh-session', '新しいセッション', 'Grok Build で新しく始めたセッションです。土台だけから始まるので、それまでの会話は送り直されません。'],
    ['handoff', '引き継ぎメモ', '新しいセッションに貼る短いメモです。pool-gauge は3,000トークンと仮定します（--handoff-tokens で変更できます）。'],
    ['estimate', '見積もり', 'ログから読んだ数字ではなく、書いてある式で計算した数字です。≈ を付け、幅を持たせて表示します。'],
    ['api-equivalent', 'API換算のドル', 'ログの costUsdTicks ÷ 100億 です。同じトークンをAPI料金で使ったらいくらか、の目安で、サブスクの請求額ではありません。'],
    ['pool', '週間プール', 'Grok Bot / Ultra の設定→使用量に出る上限です。パソコンには保存されないため、pool-gauge はその値も「何％」も表示しません。'],
    ['carry-cost', '送り直しコスト', '大きなツール出力は文脈に残り、その後の呼び出しのたびに送り直されます。大きさ×その後の呼び出し回数です。'],
    ['spike', '急増日', 'ふだんの日より大きく多い日です（中央値＋ばらつき×3.5 以上、かつ中央値の2倍以上、かつ50万トークン以上）。使った日が7日以上必要です。'],
    ['breakpoint', '切り替え位置', '新しいセッションにしていれば、その後の入力トークンを25％以上、かつ10万トークン以上減らせた最初のターンです。'],
  ],
};
