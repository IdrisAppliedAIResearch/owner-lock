import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const script = path.resolve(import.meta.dirname, '../scripts/check-private.mjs');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'private-test-'));
after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));

let project, round = 0;
const git = (...args) => execFileSync('git', args, { cwd: project, stdio: 'pipe' });
const write = (name, text) => fs.writeFileSync(path.join(project, name), text);
const check = (...args) => { const { stdout, stderr, status } = spawnSync(process.execPath, [script, ...args], { cwd: project, encoding: 'utf8' }); return { out: stdout + stderr, status }; };
beforeEach(() => {
  project = path.join(top, String(++round)); fs.mkdirSync(project); git('init', '-q');
  git('config', 'user.name', 'Test'); git('config', 'user.email', '1+test@users.noreply.github.com');
});

// Put together here, so that this file passes the check itself.
const join = (...parts) => parts.join('');
for (const [kind, text] of Object.entries({
  'private key': join('-----BEGIN OPENSSH ', 'PRIVATE KEY-----'), 'access token': join('gh', 'p_', 'a1B2'.repeat(9)), 'tailnet name': join('https://desk.tail12', 'ab34.ts', '.net:8443'),
  'Tailscale address': join('100.101', '.102.103'), 'home network address': join('192.168', '.1.20'), 'MAC address': join('a4-b1-c1', '-00-11-22'),
  'home folder': join('C:\\Users', '\\', 'alex\\app'), 'e-mail address': join('alex', '@', 'mail-host.com'), 'password or key in text': join('pass', 'word = "', 'correct-horse-battery"'),
})) test(`finds a ${kind}, and does not repeat it`, () => {
  write('a.txt', `first line\n${text}\n`); git('add', '-A');
  const { out, status } = check('--staged');
  assert.equal(status, 1); assert.match(out, new RegExp(`a\\.txt:2: ${kind}`)); assert.ok(!out.includes(text));
});

test('harmless text passes', () => {
  write('a.txt', 'C:\\Users\\you\\app https://your-pc.your-tailnet.ts.net http://127.0.0.1:4100 me@example.com noreply@anthropic.com git@github.com 00-00-5E-00-53-01 00-00-00-00-00-00 192.0.2.7'); git('add', '-A');
  assert.equal(check('--staged').status, 0); assert.equal(check().status, 0);
});

test('the contact for the commercial license is public, and only this address', () => {
  const contact = join('idrisappliedairesearch', '@', 'gmail.com'); write('a.txt', `Write to ${contact}.`); git('add', '-A');
  assert.equal(check('--staged').status, 0);
  write('a.txt', `Write to my.${contact}.`); git('add', '-A'); assert.match(check('--staged').out, /a\.txt:1: e-mail address/);
});

test('your own words are found in text, file names, pictures, the message and your git name', () => {
  fs.writeFileSync(path.join(top, '.private-words'), '# mine\nZanzibar\n');
  write('zanzibar.txt', 'hello'); write('b.txt', 'to ZANZIBAR'); write('c.png', Buffer.from('\0\0shot of zanzibar\0', 'latin1')); write('d.txt', 'zanzibarland'); git('add', '-A');
  const { out, status } = check('--staged');
  assert.equal(status, 1); for (const place of [/file name:1/, /b\.txt:1/, /c\.png: /]) assert.match(out, place);
  assert.doesNotMatch(out, /d\.txt/);
  write('message', 'Fix for Zanzibar'); assert.equal(check('--message', 'message').status, 1);
  git('config', 'user.name', 'Zanzibar'); assert.match(check('--staged').out, /your git name/);
  fs.writeFileSync(path.join(top, '.private-words'), 'zanzi*\n'); assert.match(check('--staged').out, /d\.txt:1/);
  fs.rmSync(path.join(top, '.private-words'));
});

test('in a fork only the lines added since a commit count', () => {
  const address = join('10.1', '.2.3');
  write('.gitignore', '*.log\n'); write('kept.log', 'theirs'); git('add', '-f', 'kept.log');
  write('theirs.txt', `one\n${address}\ntwo\n`); git('add', '-A'); git('commit', '-qm', 'theirs', '--no-verify'); git('tag', 'base');
  write('theirs.txt', `one\n${address}\ntwo\nthree\n`); git('add', '-A'); assert.equal(check('--staged', '--added').status, 0); assert.equal(check('--staged').status, 1);
  git('commit', '-qm', 'ours', '--no-verify'); assert.equal(check('--since', 'base').status, 0);
  write('theirs.txt', `one\n${address}\ntwo\nthree ${address}\n`); git('add', '-A'); assert.match(check('--staged', '--added').out, /theirs\.txt:4: home network address/);
  git('commit', '-qm', 'ours', '--no-verify'); assert.match(check('--since', 'base').out, /theirs\.txt:4/);
  write('mine.log', 'x'); git('add', '-f', 'mine.log'); assert.match(check('--staged', '--added').out, /mine\.log: \.gitignore says/); assert.doesNotMatch(check('--staged', '--added').out, /kept\.log/);
});

test('exact matches can be allowed, ignored files cannot be added', () => {
  const range = join('10.0', '.0.1'); write('a.txt', range); git('add', '-A'); assert.equal(check().status, 1);
  write('.private-allow', `# a test address\n${range}\n`); git('add', '-A'); git('commit', '-qm', 'x', '--no-verify');
  // the list itself holds the exact match, so it passes as well
  assert.equal(check().status, 0);
  write('.gitignore', 'settings.json\n'); write('settings.json', '{}'); git('add', '-f', 'settings.json');
  assert.match(check('--staged').out, /settings\.json: \.gitignore says/);
});
