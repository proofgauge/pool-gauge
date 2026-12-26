# How pool-gauge computes its numbers

This page lists every formula. Labels in the reports: **measured** = read from the log, **derived** = exact arithmetic on measured values, **estimate** = a model with stated assumptions (shown with ≈).

## Where the data comes from

Grok Build keeps one folder per session: `~/.grok/sessions/<project>/<session id>/` (or `$GROK_HOME/sessions`). pool-gauge reads:

| File / field | Used for | Kind |
|---|---|---|
| `updates.jsonl` → `turn_completed.update.usage` | per-turn `inputTokens`, `cachedReadTokens`, `outputTokens`, `reasoningTokens`, `modelCalls`, `costUsdTicks`, `stop_reason` | measured |
| `usage.json` (per-turn rows) | preferred when rows match all completed turns and agree with any supplied session total | measured |
| `params._meta.totalTokens` on updates | context size (tokens the model receives) over time | measured |
| `tool_call` / `tool_call_update` | tool name, file path, output size, status, images | measured |
| `rewind_marker` | turns that were undone | measured |

Text of prompts and answers is measured (length) and dropped while reading. The very first counter value of a turn is sometimes a placeholder (smaller than a quarter of the next value); it is ignored.

## Verifying the counters

1. Match one row of `usage.json` to every completed turn, including rewound turns and turns whose update lacks usage. If numbered, the rows must contain every `turnNumber` from 1 through the number of completed turns exactly once. Otherwise use file order. Never fill only some of the gaps.
2. When a session total is supplied, try adding all rows. If that disagrees but the last row matches, try successive differences. Reject negative differences, cached input above input or reasoning above output, including in individual models. The same checks apply when resolving counters from the log against the total.
3. Without a total, accept complete documented side rows or a single completed turn. Otherwise mark the session's usage as `unknown`. A missing counter can be restored from complete side rows.
4. Sessions marked `unknown` remain in JSON for inspection. Their raw per-session subtotals may double-count. Exclude them from report totals, daily and rolling statistics, fitted rates, forecasts and restart verdicts. The field `inputs.uncertainSessions` counts them. The CLI exits with code 2 if no verified input remains.

## Notation

For turn *t*: *m* = model calls, *I* = input tokens, *C* = cached input tokens, *K* = `costUsdTicks`, *ρ = C / I* (cache share), *ctxStart*, *ctxEnd* = first and last context size in the turn.

**Baseline B** = *ctxStart* of turn 1 (system prompt + tool list + first prompt; about 15,000 tokens in real logs). Below 4,000 the baseline is "unknown" and the split and restart estimate are skipped.

## S1. Context growth

carried(t) = max(0, ctxStart(t) − B), the earlier conversation carried into turn *t*. A drop of the counter below 70% of the previous turn's end counts as a compaction; the restart estimate does not look past it.

**Short prompt, big bill:** a prompt under 200 characters whose turn cost *K* ≥ 3 × *K* of turn 1.

## S2. Where the input went (derived)

    baseline = min(I, m × B)
    history  = min(I − baseline, m × carried(t))
    work     = I − baseline − history

The three parts add up to *I* for each active turn with a baseline and a context counter.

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

Days use `--tz` (default: the computer's time zone). A day is a **spike** when, with at least 7 active days, its input tokens D satisfy D ≥ median + 3.5 × 1.4826 × MAD, D ≥ 2 × median and D ≥ 500,000 (MAD = median absolute deviation). The 24 h and 7 day windows end at the newest turn among sessions with verified usage, so a report can be reproduced.

## Rates and dollars (derived)

10,000,000,000 `costUsdTicks` = $1. For each model pool-gauge fits

    K = u × (I − C) + c × C + o × O

to your own turns by least squares (u, c, o = uncached, cached and output rate). No price list is shipped. The largest relative error must be at most 0.5%. You can supply rates with `--rates u,c,o`. This does not override the usage checks. Price of an input token in turn *t*: price(t) = ρ × c + (1 − ρ) × u.

## S7. Restart point (estimate)

Starting a fresh session before turn *N* replaces the carried history with a hand-off note of H tokens (`--handoff-tokens`, default 3,000).

    prefix(N)  = max(0, min(ctxEnd(N−1), ctxStart(N)) − B)
    X(N)       = max(0, prefix(N) − H)
    Xcons(N)   = max(0, X(N) − R(N))
    saved(t,N) = min(m(t) × X(N), max(0, history(t) − m(t) × H))
    cons(t,N)  = max(0, saved(t,N) − m(t) × R(N))
    saved(N)   = Σ saved(t,N)
    $saved(N)  = Σ saved(t,N) × price(t) − (B + H) × u(N)
    share(N)   = saved(N) ÷ Σ_{t ≥ N} I(t)

Here R is the token count of files read before N, counting each path once and capped at the available prefix. Use `cons(t,N)` in place of `saved(t,N)` for the conservative estimate. Both sums begin at N and stop before a compaction or missing context counter. The denominator includes all remaining active input, even after a compaction. A turn immediately following compaction cannot be a restart candidate. Later turns can qualify using the new context.

The uncached rate u(N) is for the model with the most input on the restart turn. JSON records each candidate's start cost in `penaltyTicks`. The shared `counterfactual.penaltyTicks` is available when that cost is the same for every candidate.

- **First worthwhile restart point:** the smallest *N* with positive conservative savings, conservative share ≥ 25% (`--min-saving-pct`), conservative saved ≥ 100,000 tokens (`--min-saving-tokens`) and, when dollars are known, a positive conservative dollar saving.
- **Best point by tokens** and **best point by dollars** are both reported; they can differ.
- Assumptions: output tokens unchanged; the effort and risk of losing details in a fresh session are not modelled.

**Worked example** (the synthetic session in `test/helpers.mjs`, B = 15,200, H = 3,000, rates 20,000 / 5,000 / 60,000 ticks per token): restarting before turn 5 avoids 1,213,800 input tokens (the first point that passes both thresholds); before turn 6 saves the most dollars; before turn 7 the most tokens.

## `--now` (estimate)

For the newest session: carried now = ctxEnd(last) − B. Next follow-up ≈ m̃ × ctxEnd(last) input tokens, where m̃ = median model calls of the last 3 turns, priced at the average price of those turns. Fresh session ≈ m̃ × (B + H) tokens, its first call uncached and the rest at the same cache mix. If the newest session lacks verified usage or the latest active turn lacks context or recorded calls, no older turn is substituted. JSON sets `nowUnavailable` and the CLI exits with code 2. Exit code 1 when carried now ≥ `--warn-carry` (default 60,000).

## S8. Verdicts

- 🔴 **Should have restarted**: a first worthwhile restart point exists.
- 🟡 **Getting heavy**: carried history ≥ 30,000 tokens, or one item re-sent ≥ 100,000 tokens.
- 🟢 **Fine**: none of the above.
- ⚪ **Not enough data**: one turn only, no usage, baseline unknown or usage type unknown.

There is no score and no "pool %".
