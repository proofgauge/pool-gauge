# pool-gauge

**Where did your Grok Build tokens go?** pool-gauge reads the session logs Grok Build keeps on your computer and shows, turn by turn, why usage grew: the fixed part sent on every call, earlier conversation re-sent again and again, cache drops after a pause, files read twice, retry loops, screenshots, and spike days. It also estimates **at which turn starting a fresh session would have saved the most**, with the formula shown.

Works offline. No API key, no paid service, no runtime dependencies. MIT license.

> **What it cannot see:** your **Grok Bot / Ultra weekly pool %** (Settings → Usage). That number is not stored on your computer, so pool-gauge never shows it and never turns tokens into "% of your pool". Dollar figures are **API-equivalent** numbers from your own logs (`costUsdTicks`), not your bill.

日本語: [README.ja.md](README.ja.md)

## How this was built (Grok Bot scope)

The original version of pool-gauge was built with **Grok Bot**, xAI's AI assistant, working in its own Linux workspace.

- **Original work by Grok Bot:** the log-format research (fields read from real Grok Build logs and the documentation bundled with the Grok CLI), the code in `src/`, the first 55 automated tests (17 unit, 17 synthetic multi-turn and edge-case, 14 command-line, 5 guided-mode, 2 documentation checks), the demo data generator, the guided mode (`npm start`), the beginner guides in English and Japanese, these READMEs and the GitHub Actions CI on Ubuntu, Windows and macOS.
- **Done by the project owner, outside Grok Bot:** the request for the tool, and the review and approval of each step before publishing.
- **Original verification.** We ran it on the development machine's own **93 real Grok Build sessions**: all read without errors, the rates read from them matched every turn exactly, and no text from the logs appeared in any report. **All 93 were single-turn sessions**, so the multi-turn parts (growth across turns, cache drops between turns, the restart estimate) have been **verified on realistic synthetic sessions only**, not yet on a real long session. The follow-up tests for incomplete logs, cumulative counters and restart limits use synthetic data only.

Project home: [proofgauge.github.io](https://proofgauge.github.io/) · GitHub: [github.com/proofgauge](https://github.com/proofgauge) · X: [@proofgauge](https://x.com/proofgauge)

![HTML report of the bundled demo](docs/report-screenshot.png)

*The report produced by `npm run demo` (made-up sample data, not real usage).*

## Choose your track

| | **Beginner** | **Pro / CI** |
|---|---|---|
| For | Anyone who uses Grok Build and wonders why usage jumped. No Git, no programming. | Developers, CI pipelines, scripts. |
| How | `npm start` opens a guided mode (Japanese or English): try the demo, look at all your sessions, or check your newest session right now. | `node dist/cli.js [folder] --html --json`, exit codes 0/1/2/3, `--now` for a pre-flight check. |
| Read | **[Beginner guide](docs/beginner-en.md)** (download the ZIP, install Node.js, run `npm start`) | The sections below and [docs/method.md](docs/method.md) |

## What it tells you

| You see | Meaning |
|---|---|
| **Where the input tokens went** | Each turn's input split into **baseline** (system prompt + tool list, re-sent on every model call; about 15,000 tokens in real logs), **carried history** (earlier turns re-sent) and **work in the turn** (tool outputs, thinking). |
| **Restart point** | "Starting a fresh session before turn 8 would have avoided about 1.4M–3.0M input tokens (28–58% of turns 8–14), estimate." A range: conservative (files read so far are read again) to optimistic. |
| **Cache drop** | A turn whose cached share fell sharply, with the idle gap before it. |
| **Re-read, heavy item, retry loop** | The same file read again without changes, one big output re-sent on many later calls, the same command repeated. |
| **Short prompt, big bill** | A prompt under 200 characters that cost 3× or more than the first turn: the cost of the history, not of the request. |
| **Cancelled / rewound spend, images** | Tokens used by turns you stopped or undid, and screenshots in the context. |
| **Spike days, last 24 h / 7 days** | Days far above your usual day (needs at least 7 active days) and which sessions used most. |
| **`--now`** | Your newest session: how much is re-sent on every call now, and the next follow-up here vs in a fresh session. |

Each session gets 🔴 **Should have restarted**, 🟡 **Getting heavy**, 🟢 **Fine** or ⚪ **Not enough data** (for example a single turn: there is nothing to restart).

## Pro / CI: start in 3 steps

You need **Node.js** 20 or newer (Node.js runs JavaScript programs outside a browser).

```sh
git clone https://github.com/proofgauge/pool-gauge.git
cd pool-gauge
npm ci                 # also builds dist/
npm test               # builds and checks synthetic sessions only
node dist/cli.js --demo
```

Then:

```sh
node dist/cli.js                          # all sessions in ~/.grok/sessions (or $GROK_HOME/sessions)
node dist/cli.js --now                    # newest session; exit 1 above --warn-carry
node dist/cli.js ~/.grok/sessions --html --json --out reports
node dist/cli.js --days 7 --fail-on any   # for a scheduled check
node dist/cli.js --explain cache          # plain-language words
```

| Option | What it does |
|---|---|
| `--html [file]`, `--md [file]`, `--json [file \| -]` | Save reports (default folder `./pool-gauge-report`, or `--out`). `--json -` prints JSON on stdout and the text on stderr. |
| `--latest`, `--session <id>`, `--days <n>`, `--since/--until <date>`, `--max <n>` | Choose sessions. |
| `--handoff-tokens <n>` | Size of the note you would paste into a fresh session (default 3,000). |
| `--min-saving-pct <n>`, `--min-saving-tokens <n>` | Restart point thresholds (default 25% and 100,000 tokens). |
| `--warn-carry <n>` | `--now` warning level (default 60,000 carried tokens). |
| `--rates <u,c,o>` | Override rates in `costUsdTicks` per token (default: fitted from your own logs). |
| `--fx <rate> [--fx-label <text>]` | Also show money in your currency **at the rate you give** (none is built in). |
| `--tz <zone>`, `--lang en\|ja`, `--show-titles`, `--quiet` | Time zone for days, language, show (masked) session titles (hidden by default), short output. |
| `--fail-on none\|restart\|heavy\|spike\|any` | Exit 1 when found (default none). |
| `--demo`, `-i` / `--interactive` | Demo and guided mode (both exit 0 when they ran). |

**Exit codes:** `0` OK · `1` ATTENTION (`--fail-on` matched, or `--now` at or above `--warn-carry`) · `2` no verified input usage or `--now` unavailable · `3` usage or input error.

**As a library:** `import { analyze, loadSession, renderHtml } from 'pool-gauge'`. The JSON report has `schemaVersion: 1` and a `basis` map that says which numbers are measured, derived or estimated.

## When a session is excluded

Keep `usage.json` beside `updates.jsonl`. Complete side rows can restore missing counters. If the tool cannot distinguish per-turn from cumulative usage, it leaves that session out of totals, windows, spike detection, fitted rates and predictions. This also applies with `--rates`. The warning remains visible with `--quiet`.

JSON reports count excluded sessions in `inputs.uncertainSessions`. Check `sessions[].usageSemantics` before using session-level data. With `unknown`, counters and subtotals are raw and may double-count. For combined usage, use the top-level `totals`.

## How the numbers are made

- **Measured** (read from the log): input, output, cached and reasoning tokens, model calls and `costUsdTicks` per turn (`turn_completed.usage` / `usage.json`), and the context size (`params._meta.totalTokens`).
- **Derived** (exact arithmetic): the baseline / carried / work split, cache share, and the rates: pool-gauge fits uncached, cached and output rates to **your own** `costUsdTicks` (10,000,000,000 ticks = $1, as documented for `grok usage`). On the 93 real sessions the fit was exact: $2.00 / $0.50 / $6.00 per million tokens for `grok-4.7-build`. The maximum allowed relative error per row is 0.5%.
- **Estimate** (marked ≈, with the formula): restart savings, carry costs, the `--now` projection. Formulas: [docs/method.md](docs/method.md).

## Privacy

- Everything runs locally. pool-gauge makes no network requests (a CI check forbids network code in `src/`). The HTML report has no scripts, loads nothing from outside, has a strict Content-Security-Policy, and passed [offline-proof](https://github.com/proofgauge/offline-proof).
- It keeps only numbers, tool names, file names and sizes. Prompt and answer text is measured (length) and dropped while reading. Shell commands are shown by program name only (`npm test`, `python3 -c …`).
- Everything printed or saved is masked: API keys and tokens (xAI, OpenAI, GitHub, GitLab, Slack, npm, AWS, Google), private keys, JWTs, `Authorization` headers, passwords in URLs, values of variables named like `*_KEY` / `*_TOKEN` / `*_SECRET`, e-mail addresses, and your home folder (replaced by `~`). Session titles are hidden unless you pass `--show-titles`.

## Disclaimer

pool-gauge is provided as is, without warranty. Log formats, technology and pricing rules change, so nothing here is absolute. It reads only local Grok Build session files; it cannot see your Grok Bot / Ultra weekly pool, and every dollar figure is an API-equivalent number from your own logs, not your bill. Fresh-session savings are estimates from a stated formula and ignore the effort of re-explaining context. Session logs can contain API keys and other secrets; pool-gauge masks common patterns in its output but cannot catch every secret. The author accepts no liability for any damage, data loss, leaked API keys or secrets, or any claims resulting from them, arising from use of this tool.

## License

[MIT](LICENSE)

## Local dates and daylight saving

`--since` and `--until` both include the given calendar day in `--tz`.
Selection uses the last turn of each session and includes the whole session.
A local day can have 23 or 25 hours, or a half-hour offset change. Invalid,
skipped or reversed dates return exit code 3. `--days` is a rolling window
of 24-hour periods and can narrow a calendar range.

Use distinct paths for reports. The CLI reserves session logs and side files,
stages the reports beside their destinations and rolls back failed replacements.
Allow room for both versions. Keep any hidden `.pool-gauge-` directories if
recovery fails. Use only one writer per destination at a time.
