// The laptop's lock, rehearsed on this PC: its real launcher script with the lock's change in it, the real lock, and
// stand-ins for Tailscale, OpenCode and SSH. Nothing of the real laptop is touched.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { Gate } from '../gate.mjs';
import { LAPTOP, PARTS, unpatched } from '../install/guards.mjs';
import { current } from './installed.mjs';
import { OwnerGuard } from '../lib/guard.mjs';
import { Owners } from '../lib/owners.mjs';
import { allowProblem, passwordEntry } from '../lib/proof.mjs';
import { addFace, allow, byFace, byPassword, phone } from './pretend.mjs';
import { chromium, door, faceId, lockOf, typePassword, visitor } from './browser.mjs';

const SPEED = path.join(homedir(), 'agent-channel/laptop/full-speed.ps1'), part = id => PARTS.find(p => p.id === id);
const options = { skip: ['dsh', 'opencode', 'laptop'].every(id => existsSync(part(id).file)) && existsSync(SPEED) ? false : 'the programs of the two PCs are not here' };
const WORD = 'Test-only, never real 7', PC = '100.64.0.1', PHONE = '100.64.0.9', DESK = 'https://desk.example.ts.net:8446', LAP = 'https://laptop.example.ts.net:8445';
const sleep = ms => new Promise(done => setTimeout(done, ms)), json = file => JSON.parse(readFileSync(file, 'utf8'));
const freePort = () => new Promise(done => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const until = async (seconds, check) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) if (await check()) return true; return false; };
const request = (port, url, { from, method = 'GET', body } = {}) => new Promise(done => {
  const headers = { accept: 'text/html', ...(from ? { 'x-test-from': from } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const out = http.request({ host: '127.0.0.1', port, path: url, method, headers }, answer => { let text = ''; answer.on('data', part => { text += part; }); answer.on('end', () => done({ status: answer.statusCode, text, lock: text.includes('data-owner-lock="page"') })); });
  out.on('error', () => done({ status: 0, text: '', lock: false })); out.end(body && JSON.stringify(body));
});
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Plays Tailscale (--https=PORT TARGET) or OpenCode (--port PORT), whichever the launcher starts.
const STAND_IN = `const http = require('node:http'), flag = name => process.argv.find(a => a.startsWith(name + '=')) ?.split('=')[1] ?? process.argv[process.argv.indexOf(name) + 1];
if (process.argv.includes('--port')) http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head></head><body>the page of the laptop</body></html>')).listen(Number(flag('--port')), '127.0.0.1');
else { const to = new URL(process.argv.at(-1)); http.createServer((q, r) => { const from = q.headers['x-test-from'], headers = { ...q.headers, 'x-forwarded-for': from ?? '${PC}', 'x-forwarded-proto': 'https' }; q.pipe(http.request({ host: to.hostname, port: to.port, path: q.url, method: q.method, headers }, a => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }).on('error', () => r.writeHead(502).end())); }).listen(Number(flag('--https')), '127.0.0.1'); }`;

let root, home, box, live, file, ports, desktop, keysAt, owners, launcher, settings, files;
const lockPid = () => json(path.join(live, 'running.json')).pid;
const tool = (what, ...more) => new Promise(done => {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../laptop/laptop.mjs'), what, '--settings', file, '--dsh', files.dsh, '--opencode', files.opencode, '--laptop', files.laptop, ...more]);
  let said = ''; for (const s of [child.stdout, child.stderr]) s.on('data', d => { said += d; });
  child.on('close', code => done({ code, said }));
});

before(async () => {
  if (options.skip) return;
  root = mkdtempSync(path.join(tmpdir(), 'laptop-')); home = path.join(root, 'home'); box = path.join(home, 'AppData/Local/owner-lock'); live = path.join(box, 'live'); file = path.join(root, 'settings.json');
  mkdirSync(path.join(home, 'llm-control/logs'), { recursive: true }); mkdirSync(path.join(root, 'desktop/live'), { recursive: true }); writeFileSync(path.join(home, 'serve'), STAND_IN);
  ports = { page: await freePort(), shared: await freePort(), dsh: await freePort(), opencode: await freePort(), dshPage: await freePort() };
  // The desktop: the real lock with made-up keys.
  owners = new Owners(path.join(root, 'desktop/live')); owners.write({ rpId: 'example.ts.net', origins: [DESK], password: passwordEntry(WORD, 2000), faces: [] });
  desktop = await new Gate({ data: path.join(root, 'desktop/live'), device: 'desktop', free: [PC], sites: [{ id: 'desktop', name: 'Desktop', port: 0, upstream: 'http://127.0.0.1:9' }] }).start(); keysAt = `http://127.0.0.1:${desktop.settings.sites[0].port}`;
  settings = { device: 'laptop', ssh: [process.execPath, '--no-warnings', '-'], home: box, desktop: path.join(root, 'desktop'), node: process.execPath, launcher: path.join(home, 'phone-services.ps1'), keys: keysAt, origins: [LAP, DESK], free: [PC], confirm: `http://localhost:${ports.dsh}/__lock/confirm`,
    sites: [{ id: 'dsh', name: 'Laptop DSH', port: ports.dsh, address: `http://127.0.0.1:${ports.dshPage}`, hosts: [], upstream: `http://127.0.0.1:${ports.dshPage}` },
      { id: 'opencode', name: 'Laptop OpenCode', port: ports.opencode, address: `http://127.0.0.1:${ports.shared}`, hosts: [`127.0.0.1:${ports.shared}`], upstream: `http://127.0.0.1:${ports.page}` }] };
  writeFileSync(file, JSON.stringify(settings));
  // The guards as installed, and the launcher as it would be installed.
  files = {}; for (const id of ['dsh', 'opencode', 'laptop']) { files[id] = path.join(root, `${id}.txt`); writeFileSync(files[id], current(id)); }
  writeFileSync(settings.launcher, readFileSync(files.laptop, 'utf8'));
  // The same launcher with this rehearsal's folders and ports, and without the part that keeps a laptop awake.
  let script = readFileSync(files.laptop, 'utf8').replaceAll('\r\n', '\n');
  const change = (from, to) => { assert.ok(script.includes(from), from); script = script.replaceAll(from, to); };
  change('$Root = $PSScriptRoot', `$Root = '${path.join(home, 'llm-control')}'`);
  change("$Tailscale = 'C:\\Program Files\\Tailscale\\tailscale.exe'", '$Tailscale = $Node'); change("(Join-Path $Npm 'opencode-ai\\bin\\opencode.exe')", '$Node');
  change('Port = 4096; Https = 8443', `Port = ${ports.page}; Https = ${ports.shared}`);
  change('. "$HomeFolder\\bin\\full-speed.ps1"\n. "$HomeFolder\\bin\\stay-awake.ps1"\n# The same job', `. '${path.win32.normalize(SPEED)}'\n# The same job`);
  assert.ok(!/8443|4096|3092|tailscale\.exe'/.test(script.slice(script.indexOf('# host: started')).replace(/#.*$/gm, '')), 'nothing real is left in it'); writeFileSync(path.join(root, 'host.ps1'), script);
});
after(async () => { if (options.skip) return; launcher?.kill(); await desktop.stop(); for (let i = 0; i < 20; i++) try { rmSync(root, { recursive: true, force: true }); break; } catch { await sleep(500); } });
const start = async () => { launcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'host.ps1'), 'host', 'opencode', '-NoPassword'], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }); assert.ok(await until(40, async () => (await request(ports.shared, '/', { from: PHONE })).status > 0), 'the launcher shares its page'); };

test('without the lock, the changed launcher does what it did', options, async () => { await start(); const { status, text } = await request(ports.shared, '/', { from: PHONE }); assert.equal(status, 200); assert.match(text, /the page of the laptop/); });
test('on: the running page follows without a restart, another device sees only the lock, a PC sees the page', options, async () => {
  const { code, said } = await tool('on'); assert.equal(code, 0, said); assert.match(said, /holds against another device/); assert.match(said, /Laptop DSH: does not run now/); assert.match(said, /Laptop OpenCode: http/);
  const other = await request(ports.shared, '/', { from: PHONE }), pc = await request(ports.shared, '/', { from: PC }); assert.deepEqual([other.status, other.lock], [401, true]); assert.ok(!other.text.includes('the page of the laptop')); assert.equal(pc.status, 200); assert.match(pc.text, /the page of the laptop/);
  const mine = json(path.join(live, 'owners.json')); assert.deepEqual(mine.origins, [LAP, DESK]); assert.equal(mine.password.publicKey, owners.read().password.publicKey); assert.match((await tool('status')).said, /is on since[\s\S]*Laptop DSH\s+does not run[\s\S]*Laptop OpenCode\s+runs, behind the lock[\s\S]*know of the lock/); assert.match((await tool('on')).said, /on already/);
});
test('the lock\'s program dies: nothing opens, and the launcher brings it back', options, async () => { const pid = lockPid(); process.kill(pid); await until(5, () => !alive(pid)); assert.notEqual((await request(ports.shared, '/', { from: PHONE })).status, 200); assert.ok(await until(15, async () => (await request(ports.shared, '/', { from: PHONE })).lock), 'the lock is back'); assert.notEqual(lockPid(), pid); });
test('a switch that cannot be read shares nothing, instead of the open page', options, async () => { const state = path.join(live, 'live.json'), good = readFileSync(state); writeFileSync(state, '{"on": tr'); assert.ok(await until(15, async () => (await request(ports.shared, '/', { from: PHONE })).status === 0)); writeFileSync(state, good); assert.ok(await until(20, async () => (await request(ports.shared, '/', { from: PHONE })).lock)); });
test('the desktop does not answer: the page\'s launcher lives on, and the lock comes up with the keys it knows', options, async () => {
  const deaf = net.createServer(() => {}).listen(0, '127.0.0.1'); await new Promise(done => deaf.once('listening', done)); const at = path.join(live, 'settings.json'), good = readFileSync(at), known = readFileSync(path.join(live, 'owners.json'), 'utf8');
  writeFileSync(at, JSON.stringify({ ...JSON.parse(good), keys: `http://127.0.0.1:${deaf.address().port}` })); const pid = lockPid(); process.kill(pid);
  try { await until(5, () => !alive(pid)); assert.ok(await until(25, async () => (await request(ports.shared, '/', { from: PHONE })).lock), 'the lock is back'); await sleep(4000); assert.equal(launcher.exitCode, null, 'the launcher runs'); assert.equal((await request(ports.page, '/')).status, 200, 'and its page'); assert.equal(readFileSync(path.join(live, 'owners.json'), 'utf8'), known); }
  finally { writeFileSync(at, good); deaf.close(); }
});
test('the lock cannot start at all: nothing is open, and the page itself runs on until it can', options, async () => {
  const logs = path.join(home, 'llm-control/logs'), blocked = path.join(logs, 'phone-opencode-lock.out.log'), pid = lockPid(); process.kill(pid); await until(5, () => !alive(pid)); for (let i = 0; i < 20; i++) try { rmSync(blocked, { force: true }); mkdirSync(blocked); break; } catch { await sleep(100); }
  await sleep(7000); const other = await request(ports.shared, '/', { from: PHONE }); assert.ok(!other.text.includes('the page of the laptop')); assert.equal(launcher.exitCode, null, 'the launcher runs'); assert.equal((await request(ports.page, '/')).status, 200, 'and its page');
  rmSync(blocked, { recursive: true, force: true }); assert.ok(await until(15, async () => (await request(ports.shared, '/', { from: PHONE })).lock), 'the lock is back');
});
test('off: the page is as before, and the lock\'s program ends', options, async () => { const pid = lockPid(), { code, said } = await tool('off'); assert.equal(code, 0, said); assert.ok(await until(15, async () => (await request(ports.shared, '/', { from: PHONE })).status === 200)); assert.ok(await until(12, () => !alive(pid)), 'the lock\'s program has ended'); assert.ok(!existsSync(path.join(root, 'desktop/live/laptop.json'))); });
test('off, and at once on again', options, async () => {
  const locked = async () => (await request(ports.shared, '/', { from: PHONE })).lock; assert.equal((await tool('on')).code, 0); assert.ok(await until(15, locked));
  assert.equal((await tool('off')).code, 0); const again = await tool('on'); assert.equal(again.code, 0, again.said); await sleep(5000); assert.ok(await until(15, locked)); assert.equal((await tool('off')).code, 0);
});
test('the launcher ends, and takes everything with it', options, async () => { assert.equal((await tool('on')).code, 0); const pid = lockPid(); assert.ok(await until(15, async () => (await request(ports.shared, '/', { from: PHONE })).lock)); launcher.kill(); assert.ok(await until(12, () => !alive(pid)), 'the lock\'s program'); assert.equal((await request(ports.shared, '/')).status, 0); assert.equal((await request(ports.page, '/')).status, 0); });
test('no page runs: the first question starts the lock, survives a restart of it, and only the owner\'s yes for the laptop counts', options, async () => {
  assert.equal((await tool('status')).code, 0); const conf = json(path.join(live, 'settings.json')); writeFileSync(path.join(live, 'settings.json'), JSON.stringify({ ...conf, keysSeconds: 1, aloneSeconds: 4 }));
  const guard = new OwnerGuard(live), text = 'Remove-Item C:\\work\\old.txt'; let shown; const answer = guard.around(text, async ({ note, owner }) => { shown = { note, owner }; return await new Promise(() => {}); }, { patience: 500 });
  const open = async () => { try { return JSON.parse((await request(ports.dsh, '/__lock/questions')).text).questions; } catch { return []; } };
  assert.ok(await until(15, async () => (await open()).length === 1), 'the program was started, and has the question'); assert.match(shown.note, new RegExp(`http://localhost:${ports.dsh}/__lock/confirm`));
  const first = lockPid(); process.kill(first); await until(5, () => !alive(first)); assert.ok(await until(20, async () => (await open()).length === 1), 'the question is there again'); assert.notEqual(lockPid(), first);
  const [question] = await open(), mine = byPassword(json(path.join(live, 'owners.json')), WORD), post = proof => request(ports.dsh, '/__lock/proof', { method: 'POST', body: { proof } });
  await post(allow(mine, question, Date.now(), 'desktop')); assert.equal(await Promise.race([answer, sleep(1500).then(() => 'still open')]), 'still open', 'a yes for the desktop is worth nothing here'); await post(allow(mine, question, Date.now(), 'laptop')); assert.equal(await answer, 'allowed');
  // A new password on the desktop counts here as well, and with nothing left to do the program ends.
  const pid = lockPid(); owners.write({ ...owners.read(), password: passwordEntry('Another, never real 8', 2000), since: 7 }); assert.ok(await until(5, () => json(path.join(live, 'owners.json')).since === 7), 'the laptop follows the desktop'); assert.ok(await until(20, () => !alive(pid)), 'it ends when nothing needs it');
});
test('one Face ID for both PCs, but a scan on a page of the laptop never opens anything on the desktop', options, async () => {
  const mine = phone('example.ts.net', LAP), faces = [{ id: mine.id, publicKey: mine.publicKey, name: 'iPhone' }], desk = { ...owners.read(), faces }, laptop = { ...desk, origins: [LAP, DESK] }, ask = { request: 'q'.repeat(22), text: 'Remove-Item x' }, check = (proof, device, list) => allowProblem(proof, { request: ask.request, shown: ask.text, device }, list);
  const there = byFace(mine), chat = byFace(mine, { at: DESK }); assert.equal(check(allow(there, ask, Date.now(), 'laptop'), 'laptop', laptop), ''); assert.equal(check(allow(chat, ask, Date.now(), 'laptop'), 'laptop', laptop), ''); assert.equal(check(allow(there, ask, Date.now(), 'desktop'), 'desktop', desk), 'signed on another page');
});
test('the keys go only to the PCs, and a Face ID can only be added on the desktop', options, async () => {
  const gate = async (name, from, more) => { const { port } = desktop.settings.sites[0]; return await new Promise(done => http.request({ host: '127.0.0.1', port, path: `/__lock/${name}`, headers: from ? { 'x-forwarded-for': from } : {}, ...more }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => done([r.statusCode, text])); }).end()); };
  assert.equal((await gate('keys', PHONE))[0], 401); const [code, text] = await gate('keys', PC); assert.equal(code, 200); assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['faces', 'password', 'rpId', 'since']); assert.equal(JSON.parse((await gate('state', PC))[1]).adds, true);
  const data = mkdtempSync(path.join(root, 'other-')), list = new Owners(data); list.write(owners.read()); const lap = await new Gate({ data, device: 'laptop', keys: keysAt, sites: [{ id: 'dsh', name: 'Laptop DSH', port: 0, upstream: 'http://127.0.0.1:9' }] }).start(), { port } = lap.settings.sites[0];
  try { assert.equal(JSON.parse((await request(port, '/__lock/state')).text).adds, false); const added = await request(port, '/__lock/add-face', { method: 'POST', body: addFace(byPassword(list.read(), 'Another, never real 8'), phone()) }); assert.equal(added.status, 403); assert.match(added.text, /on the pages of the desktop/); assert.equal(list.read().faces.length, 0); } finally { await lap.stop(); }
});
test('on its lock page a phone uses the Face ID from the desktop, and is not offered another one', options, async () => {
  const browser = await chromium.launch(), here = await door(), there = await door({ settings: { keys: 'http://127.0.0.1:9', device: 'laptop' } });
  try {
    const context = await visitor(browser), page = await context.newPage(); await faceId(page);
    // Open means the page itself. The lock page is still there for a moment after its lock has closed, and then loads the page.
    const opened = () => page.waitForFunction(() => document.documentElement.dataset.ownerLock !== 'page' && window.ownerLock && !document.querySelector('#owner-lock'));
    await page.goto(there.desktop); await typePassword(page); await opened(); assert.equal(there.owners.read().faces.length, 0);
    // The same phone on the desktop: there it is offered, and from then on the laptop opens with it as well.
    await page.goto(here.desktop); await typePassword(page); await lockOf(page).locator('.ol-face').click(); await opened(); const { faces } = here.owners.read(); assert.equal(faces.length, 1);
    there.owners.write({ ...there.owners.read(), faces }); await context.clearCookies(); await page.goto(there.desktop); await lockOf(page).locator('.ol-face').click(); await opened();
    const proof = await page.evaluate(() => window.ownerLock.approve({ request: 'r'.repeat(22), text: 'x' })); assert.equal(proof.allow.for, 'laptop'); assert.equal(proof.cert.by, 'face');
  } finally { await browser.close(); await here.stop(); await there.stop(); }
});
test('it refuses before it changes anything: guards that differ, a port in use, a laptop that does not answer', options, async () => {
  const isOn = () => { const state = path.join(live, 'live.json'); return existsSync(state) && json(state).on; }; if (isOn()) assert.equal((await tool('off')).code, 0);
  const text = readFileSync(settings.launcher, 'utf8'); writeFileSync(settings.launcher, unpatched(text, LAPTOP).text); const old = await tool('on'); assert.equal(old.code, 1); assert.match(old.said, /Not switched on\. The launcher of the laptop's pages: does not know of the lock[\s\S]*deploy-laptop\.ps1/); assert.ok(!isOn());
  writeFileSync(settings.launcher, `${text}\n# another version`); const other_ = await tool('on'); assert.equal(other_.code, 0, other_.said); assert.match(other_.said, /another version than here[\s\S]*The laptop's lock is on/); assert.ok(isOn()); assert.equal((await tool('off')).code, 0); writeFileSync(settings.launcher, text);
  // Both copies are the same, but somebody has put a line in between the lock's own.
  const good = readFileSync(files.laptop, 'utf8'), torn = good.replace(/^( *)\$door = Get-Door/m, '$1$other = 1\n$&'); assert.notEqual(torn, good); for (const copy of [files.laptop, settings.launcher]) writeFileSync(copy, torn); assert.match((await tool('status')).said, /the lines of the lock in .* are not as they were put in/); writeFileSync(files.laptop, good); writeFileSync(settings.launcher, text); assert.doesNotMatch((await tool('status')).said, /are not as they were/);
  const other = net.createServer().listen(ports.opencode, '127.0.0.1'); await new Promise(done => other.once('listening', done)); const taken = await tool('on'); assert.equal(taken.code, 1); assert.match(taken.said, /belongs to another program/); assert.ok(!isOn()); await new Promise(done => other.close(done));
  writeFileSync(file, JSON.stringify({ ...settings, ssh: [process.execPath, '-e', 'process.exit(255)'] })); const away = await tool('on'); assert.equal(away.code, 1); assert.match(away.said, /does not answer\. It is off, asleep or away/); writeFileSync(file, JSON.stringify(settings));
});
