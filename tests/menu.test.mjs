// The owner's menu, typed through with a pretend keyboard and made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Owners } from '../lib/owners.mjs';
import { certProblem, passwordEntry } from '../lib/proof.mjs';
import { PARTS } from '../install/guards.mjs';
import { current, plain } from './installed.mjs';
import { byPassword } from './pretend.mjs';
const OLD = 'The old one was fine 1', NEW = 'A better one, Grün 22';
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'menu-')), live = path.join(root, 'live'), file = path.join(root, 's.json'), fake = path.join(root, 'fake.mjs');
  mkdirSync(live); writeFileSync(fake, "console.log('{}')"); writeFileSync(path.join(live, 'live.json'), '{"on":false}');
  writeFileSync(file, JSON.stringify({ home: root, tailscale: [process.execPath, fake], programs: false, device: 'desktop', host: 'x', rpId: 'example.ts.net', origins: ['https://a'], free: [], sites: [], routes: [] }));
  const owners = new Owners(live); owners.write({ password: passwordEntry(OLD, 1000), faces: [{ id: 'lost' }], since: 5 });
  return { root, file, owners, opens: word => certProblem(byPassword(owners.read(), word).cert, owners.read()) === '' };
}
/** Types each answer when its question is on the screen. */
const type = (file, steps, ...args) => new Promise(done => {
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(import.meta.dirname, 'keyboard.mjs')).href, path.join(import.meta.dirname, '../switch.mjs'), ...args, '--settings', file]);
  let said = '', from = 0; const left = [...steps];
  const go = () => { if (!left.length) return; const at = said.indexOf(left[0][0], from); if (at < 0) return; from = at + left[0][0].length; child.stdin.write(`${left.shift()[1]}\r`); setTimeout(go, 50); };
  for (const s of [child.stdout, child.stderr]) s.on('data', d => { said += d; go(); });
  child.on('exit', code => done({ code, said, left: left.length }));
  setTimeout(() => child.kill(), 30_000).unref();
});
test('a new password works, forgets every Face ID, signs everybody out, and never shows', async () => {
  const s = setup();
  try {
    const { said, left } = await type(s.file, [['New password:', NEW], ['Once more:', NEW]], 'new');
    assert.equal(left, 0, said); assert.match(said, /the new password is set up/); await new Promise(done => setTimeout(done, 100));      // the clocks of two programs may differ by some milliseconds
    assert.ok(s.opens(NEW)); assert.ok(!s.opens(OLD)); assert.deepEqual(s.owners.read().faces, []); assert.ok(s.owners.read().since > 5);
    for (const part of [NEW, 'better', 'Grün', '22']) assert.ok(!said.includes(part), `"${part}" is on the screen`);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
test('too easy, mistyped, or with a space at the end: nothing changes', async () => {
  const s = setup();
  try {
    for (const [steps, why] of [[[['New password:', 'short']], /Too easy/], [[['New password:', NEW], ['Once more:', `${NEW}x`]], /not the same/], [[['New password:', `${NEW} `]], /space/]]) assert.match((await type(s.file, steps, 'new')).said, why);
    assert.ok(s.opens(OLD)); assert.equal(s.owners.read().faces.length, 1);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
test('the menu: look, sign out, a wrong number, and Enter to close', async () => {
  const s = setup();
  try {
    const { code, said, left } = await type(s.file, [['Type a number', '9'], ['Type a number', '4'], ['Type a number', '3'], ['Type a number', '']]);
    assert.equal(left, 0, said); assert.equal(code, 0, said); assert.match(said, /The lock is OFF/); assert.match(said, /not one of the numbers/); assert.match(said, /every device is signed out/); assert.ok(s.opens(OLD));
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
const here = PARTS.every(({ file }) => existsSync(file));
test('an update took the lock out of a guard: the menu says so and puts it back, and "on" refuses until then', { skip: here ? false : 'the programs are not installed here' }, async () => {
  const s = setup(), args = ['--home', s.root]; let dsh;
  try {
    const { programs, ...settings } = JSON.parse(readFileSync(s.file, 'utf8')); writeFileSync(s.file, JSON.stringify(settings)); assert.equal(programs, false);
    for (const { id } of PARTS) { const whole = current(id), copy = path.join(s.root, `${id}.txt`); writeFileSync(copy, id === 'dsh' ? plain(id) : whole); args.push(`--${id}`, copy); if (id === 'dsh') dsh = { copy, whole }; }
    const { said, left } = await type(s.file, [['press Enter to close:', '1'], ['press Enter to close:', '5'], ['press Enter to close:', '']], ...args);
    assert.equal(left, 0, said); assert.match(said, /DSH's guard does not ask for you any more/); assert.match(said, /DSH's guard would not ask for the owner\. First run/); assert.match(said, /DSH's guard: has it now\. Restart DSH/); assert.equal(readFileSync(dsh.copy, 'utf8'), dsh.whole); assert.equal(said.match(/does not ask for you any more/g).length, 2, 'not after it was put back'); assert.equal(JSON.parse(readFileSync(path.join(s.root, 'live/live.json'), 'utf8')).on, false);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
