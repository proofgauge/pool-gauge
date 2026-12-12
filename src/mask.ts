import os from 'node:os';

/**
 * Masks secrets, e-mail addresses and home-folder paths in any text that pool-gauge prints or saves.
 * It is applied to every output (terminal, HTML, JSON, Markdown). The source log is never changed.
 */
const RULES: Array<[RegExp, string | ((m: string, ...g: string[]) => string)]> = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED:private-key]'],
  [/\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})/g, '[REDACTED:api-key]'],
  [/\bxai-[A-Za-z0-9]{20,}/g, '[REDACTED:api-key]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED:github-token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED:github-token]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED:token]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED:token]'],
  [/\bnpm_[A-Za-z0-9]{30,}/g, '[REDACTED:token]'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED:aws-key]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[REDACTED:api-key]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED:jwt]'],
  [/\b(Authorization\s*[:=]\s*["']?(?:Bearer|Basic|token)\s+)[^\s"']+/gi, (_m, a) => a + '[REDACTED]'],
  [/\b(Bearer\s+)[A-Za-z0-9._~+\/=-]{16,}/g, (_m, a) => a + '[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s:\/@]+:[^\s@\/]+@/gi, (_m, a) => a + '[REDACTED]@'],
  // NAME=value / NAME: value / "name": "value" where the name looks secret
  [/\b([A-Za-z0-9_.-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIAL|AUTH)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"',;}]{4,})/gi,
    (_m, name, sep, value) => (value.startsWith('[REDACTED') ? name + sep + value : name + sep + '[REDACTED]')],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:email]'],
  // home folders
  [/\/(?:home|Users)\/[^\/\s"'<>]+/g, '~'],
  [/\/root(?=\/|\b)/g, '~'],
  [/[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s"'<>]+/gi, '~'],
];

let homeVariants: string[] | null = null;
function homes(): string[] {
  if (homeVariants) return homeVariants;
  const h = os.homedir();
  const v = new Set<string>();
  if (h && h.length > 3) { v.add(h); v.add(h.replace(/\\/g, '/')); }
  homeVariants = [...v].sort((a, b) => b.length - a.length);
  return homeVariants;
}

export function mask(text: string): string {
  if (!text) return text;
  let s = text;
  for (const h of homes()) s = s.split(h).join('~');
  for (const [re, rep] of RULES) s = s.replace(re, rep as never);
  return s;
}

/** Deep-masks every string inside a JSON-like value. */
export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') return mask(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskDeep(v);
    return out as T;
  }
  return value;
}
