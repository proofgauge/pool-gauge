# Changelog

## 0.1.0

First public version.

- Reads local Grok Build sessions (`updates.jsonl`, `usage.json`, `signals.json`); no network, no API key, no runtime dependencies.
- Per-turn split of input tokens (baseline / carried history / work), cache drops with idle gaps, re-reads, heavy items, retry loops, images, cancelled and rewound spend, spike days and 24 h / 7 day windows.
- Restart point estimate (conservative and optimistic range, best by tokens and by dollars) and `--now` pre-flight check.
- Rates fitted from your own `costUsdTicks`; dollars shown only as API-equivalent and only when the fit is exact.
- Reports in text, Markdown, JSON and self-contained, script-free HTML, in English and Japanese, with automatic masking of secrets, e-mail addresses and home paths; session titles hidden by default.
- Guided mode (`npm start`), demo (`npm run demo`), `--explain` glossary and beginner guides in English and Japanese.
