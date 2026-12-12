/** Data model. Every number in the analysis output says how it was obtained. */
export type Basis = 'measured' | 'derived' | 'estimate';

export interface UsageCore {
  inputTokens: number; outputTokens: number; cachedReadTokens: number; cacheCreationTokens: number;
  reasoningTokens: number; modelCalls: number; costUsdTicks: number;
}
export interface Usage extends UsageCore { byModel: Record<string, UsageCore> }

export interface ToolCall {
  id: string;
  name: string;
  /** Normalised file path for reads and edits (never printed unmasked). */
  path?: string;
  /** Paths written by this call (edit tools, apply_patch). */
  writes: string[];
  /** Shell command (kept only for masking + retry-loop keys; truncated). */
  command?: string;
  isRead: boolean;
  isShell: boolean;
  failed: boolean;
  /** Stable key of name + normalised input, for retry loops. */
  key: string;
  outBytes: number;
  outHash: string;
  /** Number of context-counter values seen in this turn when the call completed. */
  counterPos: number;
  /** Position of the completion among all completions of the turn (0-based). */
  order: number;
  completed: boolean;
  imageCount: number;
  imageBytes: number;
}

export interface Turn {
  /** 1-based position among the turns that count (rewound turns keep their place but are marked). */
  index: number;
  promptIndex?: number;
  startMs?: number;
  endMs?: number;
  promptChars: number;
  stopReason: string;
  usage: Usage | null;
  /** Raw context-counter values (params._meta.totalTokens) in line order. */
  counter: number[];
  /** Counter values after dropping the placeholder first value. */
  ctx: number[];
  tools: ToolCall[];
  userImages: number;
  userImageBytes: number;
  unrecognisedLargePayloads: number;
  rewound: boolean;
  completed: boolean;
}

export interface SessionMeta {
  id: string;
  project: string;
  title?: string;
  kind?: string;
  parentSessionId?: string;
  compactionCount?: number;
  contextTokensUsed?: number;
  contextWindowTokens?: number;
}

export type UsageSemantics = 'per-turn' | 'cumulative-converted' | 'unknown';

export interface Session {
  file: string;
  meta: SessionMeta;
  turns: Turn[];
  usageSource: 'usage.json' | 'updates.jsonl' | 'none';
  usageSemantics: UsageSemantics;
  rewinds: number;
  badLines: number;
  truncatedTail: boolean;
  warnings: string[];
}
