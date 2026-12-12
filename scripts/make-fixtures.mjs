// Writes the bundled synthetic demo sessions to fixtures/demo/sessions (same layout as ~/.grok/sessions).
// Made-up data only. Run "npm run fixtures" after changing src/synth.ts; a test checks the files match.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoFiles } from '../dist/synth.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'demo', 'sessions');
rmSync(root, { recursive: true, force: true });
let n = 0;
for (const s of demoFiles()) {
  const dir = path.join(root, ...s.dir.split('/'));
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(s.files)) { writeFileSync(path.join(dir, name), body); n++; }
}
console.log('wrote ' + n + ' files to fixtures/demo/sessions');
