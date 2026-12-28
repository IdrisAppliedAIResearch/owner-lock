// The lock in front of a small page with made-up questions, on this computer only:  npm run demo
//   node demo/demo.mjs [port]      this port and the next one. 4170 if you name none
//
// Behind the lock is an ordinary program. It knows two things of the lock: its page asks `window.ownerLock` for a proof
// (page.js), and it checks that proof with `Questions` before it believes a yes. `visible` makes sure that a command hides nothing.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Gate } from '../gate.mjs';
import { Owners } from '../lib/owners.mjs';
import { visible } from '../lib/plain.mjs';
import { passwordEntry, Questions } from '../lib/proof.mjs';

const PASSWORD = 'open sesame', phone = Number(process.argv[2] ?? 4170), pc = phone + 1;
const data = mkdtempSync(path.join(tmpdir(), 'owner-lock-demo-')), owners = new Owners(data);
owners.write({ rpId: 'localhost', origins: [phone, pc].map(port => `http://localhost:${port}`), password: passwordEntry(PASSWORD), faces: [] });

// ---- the program that asks ----
const questions = new Questions(owners.read, 'this PC');
const remove = (what, more = '') => `Remove-Item -LiteralPath 'C:\\Practice\\${what}'${more}`;
const WISHES = [['An old copy of the holiday photos.', remove('holiday-photos-copy', ' -Recurse')], ['Build files that can be made again.', remove('website\\build', ' -Recurse')], ['A log from last year.', remove('logs\\last-year.log')]];
/** Each visitor, phone or PC, has questions of its own. */
const open = new Map();
const ask = visitor => { open.set(visitor, WISHES.map(([why, command]) => ({ why, ...questions.ask(visible(command)) }))); return open.get(visitor); };
function answer(visitor, { request, allow, proof }) {
  const wish = open.get(visitor)?.find(wish => wish.request === request);
  if (!wish || wish.answer) return [404, { error: 'This question was already answered.' }];
  if (allow === true) {
    const problem = questions.problem(request, proof);
    if (problem) return [403, { error: `Refused: ${proof ? problem : 'nobody has proved that the owner said yes'}.` }];
  } else questions.close(request);
  wish.answer = allow === true ? `Allowed, proved with ${proof.cert.by === 'face' ? 'Face ID' : 'the password'}` : 'Denied. That needs no proof';
  return [200, { answer: wish.answer }];
}
const FILES = { '/': ['page.html', 'text/html; charset=utf-8'], '/page.js': ['page.js', 'text/javascript; charset=utf-8'], '/page.css': ['page.css', 'text/css; charset=utf-8'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
const program = http.createServer((request, response) => {
  const visitor = request.headers['x-forwarded-for'] ?? 'this PC', json = (status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (request.method === 'GET' && FILES[request.url]) { const [name, type] = FILES[request.url]; response.writeHead(200, { 'content-type': type }).end(readFileSync(path.join(import.meta.dirname, name))); return; }
  if (request.method === 'GET' && request.url === '/questions') { json(200, ask(visitor)); return; }
  if (request.method !== 'POST' || request.url !== '/answer') { json(404, { error: 'not found' }); return; }
  let text = ''; request.on('data', part => { text += part; }).on('end', () => { try { json(...answer(visitor, JSON.parse(text))); } catch { json(400, { error: 'unreadable' }); } });
});
const listen = (server, port) => new Promise((done, failed) => server.once('error', failed).listen(port, '127.0.0.1', () => done(server.address().port)));

// ---- the lock in front of it ----
let gate, front;
async function start() {
  const upstream = `http://127.0.0.1:${await listen(program, 0)}`, site = { name: 'Demo', upstream, icon: '/icon.svg', open: ['/icon.svg'] };
  gate = await new Gate({ data, device: 'this PC', sites: [{ ...site, id: 'phone', port: 0, hosts: [`localhost:${phone}`] }, { ...site, id: 'pc', port: pc }] }).start();
  // Plays Tailscale: it says which device a request comes from. Only those without an address of their own count as this PC.
  front = http.createServer((request, response) => {
    const headers = { ...request.headers, 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'http' };
    const out = http.request({ host: '127.0.0.1', port: gate.settings.sites[0].port, method: request.method, path: request.url, headers }, back => { response.writeHead(back.statusCode, back.headers); back.pipe(response); });
    out.on('error', () => response.destroy()); request.pipe(out);
  });
  await listen(front, phone);
}
async function stop(code = 0) {
  for (const server of [front, program]) { server?.close(); server?.closeAllConnections(); }
  await gate?.stop();
  rmSync(data, { recursive: true, force: true });
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => stop());
process.on('disconnect', () => stop());      // a test that started it is gone
try { await start(); } catch (error) {
  console.error(error.code === 'EADDRINUSE' ? `Port ${phone} or ${pc} is in use. Name another one: npm run demo -- 5000` : error.message);
  await stop(1);
}
console.log(`
  The lock, in front of a page with made-up questions. Nothing is really deleted.

    As a phone:   http://localhost:${phone}/   locked, until you type the password
    As the PC:    http://localhost:${pc}/   open, and asks you only when you press Allow

    Password:     ${PASSWORD}

  If this computer has Windows Hello or Touch ID, the phone's page offers it in place of Face ID.
  Ctrl+C ends the demo.
`);
