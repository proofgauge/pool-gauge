import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { DISCLAIMER_EN, DISCLAIMER_JA } from '../dist/index.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('README files carry exactly one disclaimer section, identical to the one in the tool', () => {
  for (const [file, heading, text] of [['README.md', '## Disclaimer', DISCLAIMER_EN], ['README.ja.md', '## 免責', DISCLAIMER_JA]]) {
    const md = read(file);
    assert.equal(md.split('\n').filter((l) => l.trim() === heading).length, 1, file + ': one heading');
    const body = md.split(heading + '\n')[1].split('\n## ')[0].trim();
    assert.equal(body, text, file + ': same text as src/disclaimer.ts');
  }
  for (const f of ['docs/beginner-en.md', 'docs/beginner-ja.md', 'docs/method.md']) assert.ok(!/^#+ .*(Disclaimer|免責)/m.test(read(f)), f + ' has no second disclaimer section');
});

test('docs are linked and exist', () => {
  for (const f of ['docs/beginner-en.md', 'docs/beginner-ja.md', 'docs/method.md', 'docs/report-screenshot.png', 'LICENSE']) assert.ok(existsSync(new URL('../' + f, import.meta.url)), f);
  for (const f of ['README.md', 'README.ja.md']) {
    const md = read(f);
    assert.ok(md.includes('https://proofgauge.github.io/') && md.includes('https://x.com/proofgauge'), f + ' cross-links');
    assert.ok(/single-turn|1ターン/.test(md), f + ' states the real-session smoke test scope');
  }
});
