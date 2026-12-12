import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { main } from '../dist/cli.js';
import { tmpdir } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, '..', 'fixtures', 'demo', 'sessions');

async function wizard(answers, env = {}) {
  const input = new PassThrough(); const output = new PassThrough();
  let text = ''; output.on('data', (d) => { text += d.toString(); });
  const cwd = tmpdir();
  const home = tmpdir();
  const p = main(['-i'], { out: (s) => { text += s; }, err: (s) => { text += s; }, env: { LANG: 'en_US.UTF-8', GROK_HOME: path.join(home, '.grok'), ...env }, cwd }, { input, output });
  input.end(answers.join('\n') + '\n');
  const code = await p;
  return { code, text, cwd };
}

test('guided mode: English demo in two answers plus defaults', async () => {
  const r = await wizard(['2', '1', '']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /cannot see your Grok Bot \/ Ultra weekly pool/);
  assert.match(r.text, /SAMPLE DATA/);
  assert.ok(existsSync(path.join(r.cwd, 'pool-gauge-demo-report', 'report.html')));
});

test('guided mode: Japanese, choose a folder by path', async () => {
  const r = await wizard(['1', '4', FIX, 'out']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /ガイドモード/);
  assert.match(r.text, /免責事項/);
  assert.ok(existsSync(path.join(r.cwd, 'out', 'report.html')));
});

test('guided mode: newest-session check uses the usual folder', async () => {
  const home = tmpdir();
  const grok = path.join(home, '.grok');
  mkdirSync(grok, { recursive: true });
  const { cpSync } = await import('node:fs');
  cpSync(FIX, path.join(grok, 'sessions'), { recursive: true });
  const r = await wizard(['2', '3', ''], { GROK_HOME: grok });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Newest session check/);
});

test('guided mode: no answers ends with exit code 3 and does nothing', async () => {
  const r = await wizard([]);
  assert.equal(r.code, 3);
});

test('guided mode: wrong numbers three times give up politely', async () => {
  const r = await wizard(['2', '9', '9', '9']);
  assert.equal(r.code, 3);
  assert.match(r.text, /Please type one of the numbers shown/);
});
