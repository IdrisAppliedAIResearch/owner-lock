// Windows refuses to replace a file that somebody has open, and to open one that is being replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Owners } from '../lib/owners.mjs';
import { patiently, replace } from '../lib/replace.mjs';
const folder = () => { const root = mkdtempSync(path.join(tmpdir(), 'replace-')); return { root, file: path.join(root, 'owners.json'), end: () => rmSync(root, { recursive: true, force: true }) }; };
/** Another program. Resolves once it has begun, and has its end as `over`. */
const program = async code => { const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise(done => child.stdout.once('data', done)); return { child, over: new Promise(done => child.once('close', done)) }; };

test('a file that somebody has open for a moment is replaced as soon as it is free', async () => {
  const { file, end } = folder();
  try {
    writeFileSync(file, 'before'); const { over } = await program(`const fs = require('fs'), f = fs.openSync(${JSON.stringify(file)}, 'r'); console.log('open'); setTimeout(() => fs.closeSync(f), 500);`);
    replace(file, 'after'); assert.equal(readFileSync(file, 'utf8'), 'after'); await over;
  } finally { end(); }
});
test('a file that somebody reads without any pause is written in place', async () => {
  const { file, end } = folder();
  try {
    writeFileSync(file, 'before'); const readers = await Promise.all(Array.from({ length: 3 }, () => program(`const fs = require('fs'); console.log('go'); for (;;) try { fs.readFileSync(${JSON.stringify(file)}); } catch {}`)));
    try { for (let i = 0; i < 3; i++) { replace(file, `after ${i}`); assert.equal(patiently(() => readFileSync(file, 'utf8')), `after ${i}`); } assert.ok(!existsSync(`${file}.new`)); } finally { for (const { child } of readers) child.kill(); await Promise.all(readers.map(({ over }) => over)); }
  } finally { end(); }
});
test('what does not pass is reported, and another kind of problem at once', () => {
  let tries = 0; const refuse = code => () => { tries++; throw Object.assign(new Error(code), { code }); }, started = Date.now();
  assert.throws(() => patiently(refuse('EPERM'), 100), /EPERM/); assert.ok(tries > 2 && Date.now() - started >= 100); tries = 0; assert.throws(() => patiently(refuse('ENOSPC')), /ENOSPC/); assert.equal(tries, 1);
});
test('the keys can be read at every moment while another program keeps replacing them', async () => {
  const { root, file, end } = folder(), owners = new Owners(root), library = new URL('../lib/replace.mjs', import.meta.url).href;
  try {
    owners.write({ since: 1 }); const { child, over } = await program(`import(${JSON.stringify(library)}).then(({ replace }) => { console.log('go'); for (let i = 2, end = Date.now() + 1500; Date.now() < end; i++) replace(${JSON.stringify(file)}, JSON.stringify({ since: i, filler: 'x'.repeat(i % 50) })); });`);
    let looks = 0, empty = 0; for (const until = Date.now() + 1200; Date.now() < until; looks++) if (!owners.read().since) empty++;
    assert.ok(looks > 100); assert.equal(empty, 0, `${empty} of ${looks} looks found nobody`); assert.equal(await over, 0); assert.ok(child.exitCode === 0);
  } finally { end(); }
});
