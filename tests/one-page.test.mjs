// The README's way to a lock in front of one page of your own: the example settings, a typed password, on, and off.
// Tailscale and the keyboard are stand-ins; everything goes into a made-up folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Owners } from '../lib/owners.mjs';
import { certProblem } from '../lib/proof.mjs';
import { byPassword } from './pretend.mjs';

const root = path.join(import.meta.dirname, '..'), PASSWORD = 'Made up for this test 7', sleep = ms => new Promise(done => setTimeout(done, ms));
const freePort = () => new Promise(done => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)); }); });
let box, page, address, shares, file, lockPort, sharePort;
/** `tailscale serve`, as far as the switch uses it: which port leads where is in a file, and `address` follows it. */
const TAILSCALE = `import { readFileSync, writeFileSync } from 'node:fs'; const [state, , ...args] = process.argv.slice(2), now = JSON.parse(readFileSync(state, 'utf8'));
if (args[0] === 'status') { console.log(JSON.stringify({ Web: Object.fromEntries(Object.entries(now).map(([port, to]) => ['my-pc:' + port, { Handlers: { '/': { Proxy: to } } }])) })); process.exit(0); }
const port = args.find(arg => /^--https?=/.test(arg)).split('=')[1]; if (args.at(-1) === 'off') delete now[port]; else now[port] = args.at(-1); writeFileSync(state, JSON.stringify(now));`;

before(async () => {
  box = mkdtempSync(path.join(tmpdir(), 'one-page-')); shares = path.join(box, 'shares.json'); file = path.join(box, 'live.settings.json');
  writeFileSync(shares, '{}'); writeFileSync(path.join(box, 'tailscale.mjs'), TAILSCALE);
  page = http.createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head></head><body>my own page</body></html>'));
  await new Promise(done => page.listen(0, '127.0.0.1', done)); [lockPort, sharePort] = [await freePort(), await freePort()];
  address = http.createServer((request, response) => {
    const to = JSON.parse(readFileSync(shares, 'utf8'))[sharePort]; if (!to) { request.socket.destroy(); return; }
    const headers = { ...request.headers, 'x-forwarded-for': request.headers['x-test-from'] ?? '100.64.0.1' };
    http.get(to + request.url, { headers }, answer => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response); }).on('error', () => request.socket.destroy());
  });
  await new Promise(done => address.listen(sharePort, '127.0.0.1', done));
  // The example, with this test's folder and ports. A certificate cannot be had here, so the address is a plain one.
  const settings = JSON.parse(readFileSync(path.join(root, 'examples/one-page.settings.json'), 'utf8')), [site] = settings.sites, [route] = settings.routes;
  writeFileSync(file, JSON.stringify({ ...settings, home: path.join(box, 'home'), tailscale: [process.execPath, path.join(box, 'tailscale.mjs'), shares], host: '127.0.0.1',
    sites: [{ ...site, port: lockPort, hosts: [`127.0.0.1:${sharePort}`], upstream: `http://127.0.0.1:${page.address().port}` }], routes: [{ ...route, kind: 'http', port: sharePort }] }));
});
after(async () => { for (const server of [page, address]) { server.close(); server.closeAllConnections(); } for (let i = 0; i < 10; i++) try { rmSync(box, { recursive: true, force: true }); break; } catch { await sleep(700); } });

/** Runs the switch and types each answer when its question is on the screen. */
const run = (what, ...steps) => new Promise(done => {
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(import.meta.dirname, 'keyboard.mjs')).href, path.join(root, 'switch.mjs'), what, '--settings', file]);
  let said = ''; const type = () => { if (steps.length && said.includes(steps[0][0])) { child.stdin.write(`${steps.shift()[1]}\r`); setTimeout(type, 50); } };
  for (const out of [child.stdout, child.stderr]) out.on('data', text => { said += text; type(); });
  child.on('exit', code => done({ code, said }));
});
const visit = from => new Promise(done => http.get({ host: '127.0.0.1', port: sharePort, headers: { accept: 'text/html', 'x-test-from': from } }, answer => { let text = ''; answer.on('data', part => { text += part; }); answer.on('end', () => done([answer.statusCode, text.includes('my own page')])); }).on('error', () => done([0, false])));

test('without a password it does not start, and says what to do', async () => { const { code, said } = await run('on'); assert.equal(code, 1, said); assert.match(said, /There is no password yet\. Run: node switch\.mjs new/); assert.deepEqual(await visit('100.64.0.9'), [0, false]); });
test('a password, then on: the phone meets the lock, the PC the page', async () => {
  const made = await run('new', ['New password:', PASSWORD], ['Once more:', PASSWORD]); assert.match(made.said, /the new password is set up/); assert.ok(!made.said.includes(PASSWORD));
  const { code, said } = await run('on'); assert.equal(code, 0, said); assert.match(said, /The lock is on\./);
  assert.deepEqual([await visit('100.64.0.9'), await visit('100.64.0.1')], [[401, false], [200, true]]);
  const owners = new Owners(path.join(box, 'home/live')).read(); assert.equal(certProblem(byPassword(owners, PASSWORD).cert, owners), ''); assert.equal(owners.rpId, 'example.ts.net');
});
test('off: with "off": null the address is gone, and the lock\'s program ends', async () => {
  const { code, said } = await run('off'); assert.equal(code, 0, said); assert.deepEqual(await visit('100.64.0.1'), [0, false]);
  for (let i = 0; i < 40; i++) { const up = await new Promise(done => { const socket = net.connect(lockPort, '127.0.0.1', () => { socket.destroy(); done(true); }).on('error', () => done(false)); }); if (!up) return; await sleep(300); }
  assert.fail('the lock\'s program still runs');
});
