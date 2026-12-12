// Static check: nothing in src/ may import network modules or call fetch. pool-gauge must work fully offline.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const banned = [
  /from\s+['"](node:)?(http|https|http2|net|tls|dgram|dns|child_process|worker_threads|inspector)['"]/,
  /import\(\s*['"](node:)?(http|https|http2|net|tls|dgram|dns|child_process)['"]\s*\)/,
  /require\(\s*['"](node:)?(http|https|http2|net|tls|dgram|dns|child_process)['"]\s*\)/,
  /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bnavigator\.sendBeacon\b/,
];
const bad = [];
for (const f of readdirSync(root)) {
  if (!f.endsWith('.ts')) continue;
  const text = readFileSync(path.join(root, f), 'utf8');
  text.split(/\r?\n/).forEach((line, i) => { for (const re of banned) if (re.test(line)) bad.push(f + ':' + (i + 1) + ': ' + line.trim()); });
}
if (bad.length) { console.error('Network use is not allowed in src/:\n' + bad.join('\n')); process.exit(1); }
console.log('check-no-network: OK (' + readdirSync(root).filter((f) => f.endsWith('.ts')).length + ' files, no network imports or calls)');
