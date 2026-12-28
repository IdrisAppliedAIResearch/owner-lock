// The tool that puts the lock into the three programs, on copies of the installed ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PARTS } from '../install/guards.mjs';
import { plain as without } from './installed.mjs';
const here = PARTS.every(({ file }) => existsSync(file)), options = { skip: here ? false : 'the three programs are not installed here' };
const plain = {}; if (here) for (const { id } of PARTS) plain[id] = without(id);
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'install-')), files = Object.fromEntries(PARTS.map(({ id, file }) => [id, path.join(root, `${id}-${path.basename(file)}`)]));
  for (const [id, file] of Object.entries(files)) writeFileSync(file, plain[id]);
  const run = (what, ...more) => { const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '../install/guards.mjs'), what, '--home', root, '--dsh', files.dsh, '--opencode', files.opencode, '--control', files.control, '--laptop', files.laptop, ...more], { encoding: 'utf8' }); return { code: r.status, said: r.stdout + r.stderr }; };
  return { root, files, run, text: id => readFileSync(files[id], 'utf8'), end: () => rmSync(root, { recursive: true, force: true }) };
}
test('in, again, and out: exactly as it was, and nothing lies around', options, () => {
  const s = setup();
  try {
    assert.match(s.run('check').said, /DOES NOT HAVE IT/); assert.equal(s.run('apply').code, 0); for (const id in s.files) if (id !== 'laptop') assert.notEqual(s.text(id), plain[id]); assert.equal(s.text('laptop'), plain.laptop, 'the laptop only when asked for');
    const again = s.run('apply'); assert.equal(again.code, 0); assert.equal(again.said.match(/has it/g).length, 3); assert.equal(readdirSync(path.join(s.root, 'originals')).length, 4);
    const undo = s.run('undo'); assert.equal(undo.code, 0); assert.equal(undo.said.match(/exactly as it was/g).length, 3); for (const id in s.files) assert.equal(s.text(id), plain[id]);
    assert.deepEqual(readdirSync(path.join(s.root, 'originals')), ['list.json']); assert.equal(readdirSync(s.root).length, 5);
  } finally { s.end(); }
});
test('what somebody else changes in the meantime survives the undo', options, () => { const s = setup(); try { s.run('apply'); const line = `${plain.control.includes('\r\n') ? '\r\n' : '\n'}# a later change of somebody else`; writeFileSync(s.files.control, s.text('control') + line); const { said } = s.run('undo'); assert.match(said, /Desktop Controls: taken out, later changes of others stay/); assert.equal(s.text('control'), plain.control + line); } finally { s.end(); } });
test('an upgrade brings a fresh guard: it is noticed, and put back', options, () => { const s = setup(); try { s.run('apply'); writeFileSync(s.files.dsh, `// a new version\n${plain.dsh}`); assert.match(s.run('check').said, /DSH's guard: DOES NOT HAVE IT, and can get it[\s\S]*OpenCode's guard: has it/); assert.equal(s.run('apply').code, 0); assert.match(s.run('check').said, /DSH's guard: has it/); assert.ok(s.text('dsh').startsWith('// a new version')); s.run('undo'); assert.equal(s.text('dsh'), `// a new version\n${plain.dsh}`); } finally { s.end(); } });
test('if one place has changed, none of the three is touched', options, () => { const s = setup(); try { writeFileSync(s.files.dsh, plain.dsh.replace('async function approvalDecision(ctx, exec, req) {', 'async function approvalDecision(ctx, exec, req, more) {')); const { code, said } = s.run('apply'); assert.equal(code, 1); assert.match(said, /DSH's guard: CANNOT get it[\s\S]*Nothing was changed/); assert.equal(s.text('opencode'), plain.opencode); assert.equal(s.text('control'), plain.control); } finally { s.end(); } });
test('half a change is neither taken for whole nor doubled', options, () => { const s = setup(); try { s.run('apply'); const broken = s.text('dsh').replace('case "unproven":', 'case "unproved":'); writeFileSync(s.files.dsh, broken); assert.match(s.run('check').said, /DSH's guard: CANNOT get it, it has only a part/); const undo = s.run('undo'); assert.equal(undo.code, 1); assert.match(undo.said, /CANNOT be taken out[\s\S]*The original of/); assert.equal(s.text('dsh'), broken); } finally { s.end(); } });
test('Windows line ends stay as they are, and only what is asked for is changed', options, () => { const s = setup(); try { const windows = plain.opencode.replace(/\r?\n/g, '\r\n'); writeFileSync(s.files.opencode, windows); assert.equal(s.run('apply', '--only', 'opencode').code, 0); assert.ok(!/[^\r]\n/.test(s.text('opencode'))); assert.equal(s.text('dsh'), plain.dsh); s.run('undo', '--only', 'opencode'); assert.equal(s.text('opencode'), windows); } finally { s.end(); } });
test('the laptop\'s launcher: only when asked for, and the undo of everything takes it along', options, () => {
  const s = setup();
  try {
    assert.doesNotMatch(s.run('check').said, /laptop/); assert.match(s.run('check', '--only', 'laptop').said, /launcher of the laptop's pages: DOES NOT HAVE IT, and can get it/);
    const { code, said } = s.run('apply', '--only', 'laptop'); assert.equal(code, 0); assert.match(said, /has it now[\s\S]*deploy-laptop\.ps1/); assert.match(s.text('laptop'), /function Get-Door/); for (const id of ['dsh', 'opencode', 'control']) assert.equal(s.text(id), plain[id]);
    s.run('apply'); assert.equal(s.run('undo').code, 0); for (const id in s.files) assert.equal(s.text(id), plain[id]);
  } finally { s.end(); }
});
test('an older version of the change is renewed from the original, unless somebody has touched the file since', options, () => {
  const s = setup(), list = path.join(s.root, 'originals/list.json'), sum = text => createHash('sha256').update(text).digest('hex');
  try {
    s.run('apply'); const now = s.text('dsh'), older = now.replace('const HIDDEN = ', 'const HIDDEN_BEFORE = '); assert.notEqual(older, now); writeFileSync(s.files.dsh, older);
    assert.match(s.run('check').said, /DSH's guard: CANNOT get it, it has only a part of the change, or another version of it/); assert.equal(s.run('apply').code, 1); assert.equal(s.text('dsh'), older);
    const kept = JSON.parse(readFileSync(list, 'utf8')); assert.equal(kept.dsh.now, sum(now)); kept.dsh.now = sum(older); writeFileSync(list, JSON.stringify(kept));
    assert.match(s.run('check').said, /DSH's guard: HAS AN OLDER VERSION, and can get this one/); assert.equal(s.run('apply').code, 0); assert.equal(s.text('dsh'), now); s.run('undo'); assert.equal(s.text('dsh'), plain.dsh);
  } finally { s.end(); }
});
