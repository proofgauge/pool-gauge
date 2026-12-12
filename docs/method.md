# How pool-gauge computes its numbers

This page lists every formula. Labels in the reports: **measured** = read from the log, **derived** = exact arithmetic on measured values, **estimate** = a model with stated assumptions (shown with ≈).

## Where the data comes from

Grok Build keeps one folder per session: `~/.grok/sessions/<project>/<session id>/` (or `$GROK_HOME/sessions`). pool-gauge reads:

| File / field | Used for | Kind |
|---|---|---|
| `updates.jsonl` → `turn_completed.update.usage` | per-turn `inputTokens`, `cachedReadTokens`, `outputTokens`, `reasoningTokens`, `modelCalls`, `costUsdTicks`, `stop_reason` | measured |
| `usage.json` (per-turn rows) | the same numbers; preferred when present. If usage looks cumulative it is converted; if pool-gauge cannot tell, no dollar figures are shown | measured |
| `params._meta.totalTokens` on updates | context size (tokens the model receives) over time | measured |
| `tool_call` / `tool_call_update` | tool name, file path, output size, status, images | measured |
| `rewind_marker` | turns that were undone | measured |

Text of prompts and answers is measured (length) and dropped while reading. The very first counter value of a turn is sometimes a placeholder (smaller than a quarter of the next value); it is ignored.

## Notation

For turn *t*: *m* = model calls, *I* = input tokens, *C* = cached input tokens, *K* = `costUsdTicks`, *ρ = C / I* (cache share), *ctxStart*, *ctxEnd* = first and last context size in the turn.

**Baseline B** = *ctxStart* of turn 1 (system prompt + tool list + first prompt; about 15,000 tokens in real logs). Below 4,000 the baseline is "unknown" and the split and restart estimate are skipped.

## S1. Context growth

carried(t) = max(0, ctxStart(t) − B), the earlier conversation carried into turn *t*. A drop of the counter below 70% of the previous turn's end counts as a compaction; the restart estimate does not look past it.

**Short prompt, big bill:** a prompt under 200 characters whose turn cost *K* ≥ 3 × *K* of turn 1.

## S2. Where the input went (derived)

baseline = m × B · carried history = m × carried(t) · work = I − baseline − history (shown as 0 if negative). The three parts add up to *I*.

## S3. Cache drops

Turn *t* ≥ 2 is a cache drop when ρ(t) < 0.5 and ρ(t) < ρ(t−1) − 0.30. The idle time before the turn is shown; no cache lifetime is assumed. Extra cost (estimate) = I × (ρ_ref − ρ) × (uncached rate − cached rate), with ρ_ref = median ρ of the other turns of the session.

## S4. Re-reads, heavy items, images

- **Re-read:** the same file read again in the session with no edit or shell command touching it in between.
- **Item size:** growth of the context counter between two values is split among the tool outputs that arrived in that interval, by output bytes (measured total). Without a counter interval: bytes ÷ 4 (estimate).
- **Carry cost:** an item of τ tokens followed by R more model calls in the session is re-sent R times: τ × R tokens.
- **Images:** image blocks in tool outputs and prompts are counted with their byte size.

## S5. Retry loops, cancelled and rewound turns

A retry loop is ≥ 3 calls of the same tool with the same input in one turn, at least 2 failing or returning identical output. Cancelled (`stop_reason: cancelled`) and rewound turns are summed separately; they are real spend.

## S6. Days and windows

Days use `--tz` (default: the computer's time zone). A day is a **spike** when, with at least 7 active days, its input tokens D satisfy D ≥ median + 3.5 × 1.4826 × MAD, D ≥ 2 × median and D ≥ 500,000 (MAD = median absolute deviation). The 24 h and 7 day windows end at the newest turn in the data, so a report can be reproduced.

## Rates and dollars (derived)

10,000,000,000 `costUsdTicks` = $1. For each model pool-gauge fits

    K = u × (I − C) + c × C + o × O

to your own turns by least squares (u, c, o = uncached, cached and output rate). No price list is shipped. If the fit does not reproduce the logged cost closely, dollar estimates are hidden; `--rates u,c,o` overrides. Price of an input token in turn *t*: price(t) = ρ × c + (1 − ρ) × u.

## S7. Restart point (estimate)

Starting a fresh session before turn *N* replaces the carried history with a hand-off note of H tokens (`--handoff-tokens`, default 3,000).

    X(N)      = max(0, ctxEnd(N−1) − B − H)            optimistic
    Xcons(N)  = max(0, ctxEnd(N−1) − B − H − R(N))     conservative; R = files read before N (read again)
    saved(N)  = Σ_{t ≥ N} m(t) × X(N)                  input tokens avoided
    $saved(N) = Σ_{t ≥ N} m(t) × X(N) × price(t) − (B + H) × u    (fresh start has no cache once)
    share(N)  = saved(N) ÷ Σ_{t ≥ N} I(t)

- **First worthwhile restart point:** the smallest *N* with conservative share ≥ 25% (`--min-saving-pct`), conservative saved ≥ 100,000 tokens (`--min-saving-tokens`) and, when dollars are known, a positive conservative dollar saving.
- **Best point by tokens** and **best point by dollars** are both reported; they can differ.
- Assumptions: output tokens unchanged; the effort and risk of losing details in a fresh session are not modelled.

**Worked example** (the synthetic session in `test/helpers.mjs`, B = 15,200, H = 3,000, rates 20,000 / 5,000 / 60,000 ticks per token): restarting before turn 5 avoids 1,213,800 input tokens (the first point that passes both thresholds); before turn 6 saves the most dollars; before turn 7 the most tokens.

## `--now` (estimate)

For the newest session: carried now = ctxEnd(last) − B. Next follow-up ≈ m̃ × ctxEnd(last) input tokens, where m̃ = median model calls of the last 3 turns, priced at the average price of those turns. Fresh session ≈ m̃ × (B + H) tokens, its first call uncached and the rest at the same cache mix. Exit code 1 when carried now ≥ `--warn-carry` (default 60,000).

## S8. Verdicts

- 🔴 **Should have restarted**: a first worthwhile restart point exists.
- 🟡 **Getting heavy**: carried history ≥ 30,000 tokens, or one item re-sent ≥ 100,000 tokens.
- 🟢 **Fine**: none of the above.
- ⚪ **Not enough data**: one turn only, no usage, baseline unknown or usage type unknown.

There is no score and no "pool %".
