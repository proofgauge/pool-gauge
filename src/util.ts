/** Small helpers shared by the parser and the analysis. No dependencies. */
export function obj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}
export function str(v: unknown): string | undefined { return typeof v === 'string' ? v : undefined; }
export function num(v: unknown): number | undefined { return typeof v === 'number' && Number.isFinite(v) ? v : undefined; }

/** Text of ACP content that may be a string, a list of blocks, or a block. Image blocks give no text. */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join('\n');
  const o = obj(v);
  if (!o) return '';
  if (o.type === 'image') return '';
  if (typeof o.text === 'string') return o.text;
  if (o.content !== undefined) return textOf(o.content);
  return '';
}

/** UTF-8 byte length without Buffer (works the same everywhere). */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** Small, stable, non-cryptographic hash (FNV-1a 32 bit) used only to compare outputs and inputs. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const a = [...values].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}

export function sum(values: number[]): number { let s = 0; for (const v of values) s += v; return s; }

export class UsageError extends Error {}
