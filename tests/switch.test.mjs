// The switch, rehearsed with a pretend Tailscale: nothing of this PC's real addresses is touched.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OwnerGuard } from '../lib/guard.mjs';
import { Owners } from '../lib/owners.mjs';
import { passwordEntry } from '../lib/proof.mjs';
const sleep = ms => new Promise(done => setTimeout(done, ms)), json = file => { for (let i = 0; ; i++) try { return JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if (i > 50) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } };
const free = () => new Promise(done => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
let root, state, settings, file, servers = [], plugin, follows, ports;

const FAKE = `import { readFileSync, writeFileSync } from 'node:fs'; const [state, , ...args] = process.argv.slice(2); let now; for (let i = 0; !now; i++) try { now = JSON.parse(readFileSync(state, 'utf8')); } catch (error) { if (i > 50) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }     // somebody may be writing just now
if (args[0] === 'status') { const web = {}, tcp = {}; for (const [port, to] of Object.entries(now)) { web['desk.example:' + port] = { Handlers: { '/': { Proxy: to } } }; tcp[port] = {}; } console.log(JSON.stringify({ TCP: tcp, Web: web })); process.exit(0); }
if (process.env.FAKE_FAILS && args.join(' ').includes(process.env.FAKE_FAILS)) { console.error('no permission'); process.exit(1); }
const flag = args.find(a => /^--https?=/.test(a)), port = flag.split('=')[1]; if (args.at(-1) === 'off') { if (!now[port]) { console.error('handler does not exist'); process.exit(1); } delete now[port]; } else now[port] = args.at(-1); writeFileSync(state, JSON.stringify(now));`;

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'switch-')); state = path.join(root, 'tailscale.json'); file = path.join(root, 'settings.json'); writeFileSync(path.join(root, 'fake.mjs'), FAKE);
  const names = ['desktop', 'dsh', 'opencode', 'chat'], services = {};
  for (const name of names) { const s = http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html><head></head><body>${name}</body></html>`)); await new Promise(done => s.listen(0, '127.0.0.1', done)); services[name] = s.address().port; servers.push(s); }
  ports = { plain: await free(), secure: await free(), dsh: await free(), opencode: await free(), chat: await free() }; const doors = {}; for (const name of names) doors[name] = await free();
  // The private network: each shared port passes a request on to wherever it leads at that moment.
  for (const port of Object.values(ports)) { const s = http.createServer((q, r) => { const to = json(state)[port]; if (!to) return q.socket.destroy(); const from = q.headers['x-test-from'], headers = { ...q.headers, host: new URL(to).host, ...(from ? { 'x-forwarded-for': from, 'x-forwarded-proto': 'https' } : {}) }; const out = http.request(to + q.url, { method: q.method, headers }, a => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }); out.on('error', () => r.writeHead(502).end()); q.pipe(out); }); await new Promise(done => s.listen(port, '127.0.0.1', done)); servers.push(s); }
  settings = { home: path.join(root, 'home'), tailscale: [process.execPath, path.join(root, 'fake.mjs'), state], programs: false, device: 'desktop', host: '127.0.0.1', rpId: 'example.ts.net', origins: ['https://desk.example'], free: ['100.64.0.1'], confirm: 'https://desk.example/__lock/confirm', confirmSite: 'desktop', tryout: path.join(root, 'tryout'),
    sites: names.map(id => ({ id, name: id, port: doors[id], hosts: [], upstream: `http://127.0.0.1:${services[id]}` })),
    routes: [{ site: 'desktop', kind: 'http', port: ports.plain, off: `http://127.0.0.1:${services.desktop}` }, { site: 'desktop', kind: 'http', port: ports.secure, off: null }, { site: 'dsh', kind: 'http', port: ports.dsh, off: `http://127.0.0.1:${services.dsh}` }, { site: 'opencode', kind: 'http', port: ports.opencode, off: `http://127.0.0.1:${services.opencode}` }, { site: 'chat', kind: 'http', port: ports.chat, off: `http://127.0.0.1:${services.chat}`, follows: 'plugin' }] };
  new Owners(settings.tryout).write({ rpId: 'x', origins: [], password: passwordEntry('Test-only 7', 1000), faces: [{ id: 'f1', publicKey: 'x', name: 'iPhone' }] });
  // Stands in for the chat plugin, which shares its own page and follows the switch.
  plugin = setInterval(() => { if (!follows) return; let live; try { live = json(path.join(settings.home, 'live/live.json')); } catch { return; } const to = `http://127.0.0.1:${live.on ? live.doors.chat : services.chat}`, now = json(state); if (now[ports.chat] !== to) writeFileSync(state, JSON.stringify({ ...now, [ports.chat]: to })); }, 300);
});
after(async () => { clearInterval(plugin); await Promise.all(servers.map(s => new Promise(done => { s.close(done); s.closeAllConnections(); }))); for (let i = 0; i < 10; i++) try { rmSync(root, { recursive: true, force: true }); break; } catch { await sleep(700); } });
const usual = () => Object.fromEntries(settings.routes.filter(r => r.off).map(r => [r.port, r.off]));
beforeEach(() => { follows = true; writeFileSync(file, JSON.stringify(settings)); writeFileSync(state, JSON.stringify(usual())); });
const run = (what, env = {}) => new Promise(done => { const child = spawn(process.execPath, [path.join(import.meta.dirname, '../switch.mjs'), what, '--settings', file], { env: { ...process.env, ...env } }); let said = ''; for (const s of [child.stdout, child.stderr]) s.on('data', d => { said += d; }); child.on('exit', code => done({ code, said })); });
const live = () => json(path.join(settings.home, 'live/live.json')), doorsClosed = async () => { for (let i = 0; i < 40; i++) { let up = 0; for (const s of settings.sites) await new Promise(done => { const c = net.connect(s.port, '127.0.0.1', () => { up++; c.destroy(); done(); }); c.on('error', done); }); if (!up) return true; await sleep(300); } return false; };
const seen = (port, from) => new Promise(done => http.get({ host: '127.0.0.1', port, path: '/', headers: { accept: 'text/html', ...(from ? { 'x-test-from': from } : {}) } }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => done([r.statusCode, text.includes('data-owner-lock="page"')])); }).on('error', () => done([0, false])));

test('prepare installs everything and changes no page', async () => {
  const { code, said } = await run('prepare'); assert.equal(code, 0, said); assert.deepEqual(json(state), usual()); assert.equal(live().on, false); assert.ok(existsSync(path.join(settings.home, 'app/lib/guard.mjs')));
  const owners = new Owners(path.join(settings.home, 'live')).read(); assert.deepEqual([owners.rpId, owners.faces.length, Boolean(owners.password)], ['example.ts.net', 1, true]); assert.ok(!new OwnerGuard(path.join(settings.home, 'live')).on);
});
test('on: another device sees only the lock, a PC sees the pages, the guards ask; off: all as it was, and the program ends', async () => {
  const on = await run('on'); assert.equal(on.code, 0, on.said); assert.match(on.said, /The lock is on/);
  for (const port of Object.values(ports)) { assert.deepEqual(await seen(port, '100.64.0.9'), [401, true], `another device at ${port}`); assert.deepEqual(await seen(port, '100.64.0.1'), [200, false], `a PC at ${port}`); }
  const guard = new OwnerGuard(path.join(settings.home, 'live')); assert.ok(guard.on); assert.equal(guard.live().device, 'desktop'); assert.equal(live().doors.opencode, settings.sites[2].port);
  const again = await run('on'); assert.equal(again.code, 0); assert.match(again.said, /on already/); assert.match((await run('status')).said, /The lock is on since/);
  const off = await run('off'); assert.equal(off.code, 0, off.said); assert.deepEqual(json(state), usual()); assert.ok(!guard.on); assert.deepEqual(await seen(ports.dsh, '100.64.0.9'), [200, false]); assert.ok(await doorsClosed(), 'the lock program has ended');
  const twice = await run('off'); assert.equal(twice.code, 0, twice.said); assert.deepEqual(json(state), usual());
});
test('signing out ends every visit at once, and a new password cannot come from a program', async () => {
  const on = await run('on'); assert.equal(on.code, 0, on.said);
  const folder = path.join(settings.home, 'live'), owners = new Owners(folder), { byPassword } = await import('./pretend.mjs'), post = (name, body, cookie = '') => new Promise(done => { const q = http.request({ host: '127.0.0.1', port: ports.dsh, path: `/__lock/${name}`, method: 'POST', headers: { 'content-type': 'application/json', 'x-test-from': '100.64.0.9', cookie } }, r => { let t = ''; r.on('data', d => { t += d; }); r.on('end', () => done([r.statusCode, t, r.headers['set-cookie']?.[0]?.split(';')[0]])); }); q.end(JSON.stringify(body)); });
  const { challenge, at } = JSON.parse((await post('challenge', {}))[1]), { cert } = byPassword(owners.read(), 'Test-only 7', undefined, at, challenge), [code, , cookie] = await post('unlock', { cert }); assert.equal(code, 200); assert.equal((await post('beat', { idle: 0 }, cookie))[0], 200);
  assert.equal((await run('signout')).code, 0); assert.equal((await post('beat', { idle: 0 }, cookie))[0], 401); const again = await run('new'); assert.equal(again.code, 1); assert.match(again.said, /typed at the keyboard/); assert.equal((await run('')).code, 2);
  assert.equal((await run('off')).code, 0); assert.ok(await doorsClosed());
});
test('a page that is not shared at the moment stays that way', async () => { const { [ports.opencode]: _, ...rest } = usual(); writeFileSync(state, JSON.stringify(rest)); const on = await run('on'); assert.equal(on.code, 0, on.said); assert.equal(json(state)[ports.opencode], undefined); assert.match(on.said, /opencode: not shared at the moment/); assert.equal((await run('off')).code, 0); assert.deepEqual(json(state), rest); assert.ok(await doorsClosed()); });
test('the chat does not follow: everything is turned back by itself', async () => { follows = false; const on = await run('on'); assert.equal(on.code, 1); assert.match(on.said, /does not go through the lock[\s\S]*Turning everything back[\s\S]*The lock is off/); assert.deepEqual(json(state), usual()); assert.equal(live().on, false); assert.ok(await doorsClosed()); });
test('Tailscale refuses in the middle: everything is turned back by itself', async () => { const on = await run('on', { FAKE_FAILS: `=${ports.dsh} http://127.0.0.1:${settings.sites[1].port}` }); assert.equal(on.code, 1); assert.match(on.said, /no permission/); assert.deepEqual(json(state), usual()); assert.equal(live().on, false); assert.ok(await doorsClosed()); });
test('a port of the lock is taken: nothing was changed', async () => { const thief = net.createServer(); await new Promise(done => thief.listen(settings.sites[3].port, '127.0.0.1', done)); const on = await run('on'); thief.close(); assert.equal(on.code, 1); assert.match(on.said, /did not start/); assert.deepEqual(json(state), usual()); assert.equal(live().on, false); });
test('without a password it does not even begin', async () => { rmSync(path.join(settings.home), { recursive: true, force: true }); writeFileSync(file, JSON.stringify({ ...settings, tryout: path.join(root, 'nowhere') })); const on = await run('on'); assert.equal(on.code, 1); assert.match(on.said, /no password yet/); assert.deepEqual(json(state), usual()); });
test('off, and at once on again: the lock is there to stay', async () => {
  for (const what of ['on', 'off', 'on']) { const { code, said } = await run(what); assert.equal(code, 0, said); }
  await sleep(5000);      // the one from before has left by now
  const there = await Promise.all(settings.sites.map(({ port }) => new Promise(done => { const socket = net.connect(port, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); done(true); }).once('error', () => done(false)); })));
  assert.deepEqual(there, settings.sites.map(() => true)); assert.equal((await run('off')).code, 0); assert.ok(await doorsClosed());
});
test('programs that read the switch all the time do not get in its way', async () => {
  const file = path.join(settings.home, 'live/live.json'), greedy = Array.from({ length: 3 }, () => spawn(process.execPath, ['-e', `const fs = require('fs'); for (;;) try { fs.readFileSync(${JSON.stringify(file)}); } catch {}`]));
  try { for (let i = 0; i < 6; i++) for (const what of ['on', 'off']) { const { code, said } = await run(what); assert.equal(code, 0, `${what}, round ${i + 1}: ${said}`); assert.equal(live().on, what === 'on'); } } finally { for (const child of greedy) child.kill(); }
  assert.ok(await doorsClosed());
});
