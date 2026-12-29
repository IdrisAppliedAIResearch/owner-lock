// The door as it will stand in front of the real pages: the always-on computer, plain addresses, and pages without a lock of their own.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Gate } from '../gate.mjs';
import { Owners } from '../lib/owners.mjs';
import { passwordEntry } from '../lib/proof.mjs';
import { LAPTOP, PASSWORD, PHONE, chromium, faceId, lockOf, show, sleep, typePassword, visitor, webkit } from './browser.mjs';
const PI = '100.64.0.5', PI_PAGE = 'https://always-on.example.ts.net', PC = '100.64.0.1', PHONE_IP = '100.64.0.9', SECURE = 'https://desk.example.ts.net:8447';
let root, gate, upstream, port, open, seen = [], sockets = [];
before(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'door-'));
  upstream = http.createServer((q, r) => {
    let data = ''; q.on('data', d => { data += d; }); q.on('end', () => {
      seen.push([q.method, q.url, data]);
      if (q.url === '/api/status') return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ boot_id: 'b1', csrf: 'c1', job: 'private', metrics: { tokens: 1 } }));
      if (q.url.startsWith('/api/')) return r.writeHead(200, { 'content-type': 'application/json' }).end('{"done":true}');
      if (q.url === '/stream') { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write('data: 1\n\n'); setTimeout(() => r.end('data: 2\n\n'), 400); return; }
      r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><h1>The page</h1></body></html>');
    });
  });
  upstream.on('upgrade', (q, socket) => { sockets.push(socket); socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'); socket.on('data', d => socket.write(`echo ${d}`)); socket.on('error', () => {}); });
  await new Promise(done => upstream.listen(0, '127.0.0.1', done));
  const behind = `http://127.0.0.1:${upstream.address().port}`;
  gate = await new Gate({ data: root, free: [PC], sites: [
    { id: 'desktop', name: 'Desktop', port: 0, upstream: behind, secure: SECURE, relays: [PI], helpers: { [PI]: { 'GET /api/status': 'status', 'POST /api/power-shutdown': 'pass' } } },
    { id: 'open', name: 'Open', port: 0, upstream: behind, lock: false },
  ] }).start();
  [port, open] = gate.settings.sites.map(site => site.port);
  gate.settings.sites[0].hosts.push(`plain.example:${port}`);
  new Owners(root).write({ rpId: 'localhost', origins: [...[port, open].map(p => `http://localhost:${p}`), PI_PAGE], password: passwordEntry(PASSWORD, 2000), faces: [] });
});
after(async () => { await gate.stop(); for (const socket of sockets) socket.destroy(); await new Promise(done => { upstream.close(done); upstream.closeAllConnections(); }); rmSync(root, { recursive: true, force: true }); });
const ask = (method, url, { from, body, ...headers } = {}, at = port) => new Promise((done, failed) => {
  const request = http.request({ host: '127.0.0.1', port: at, method, path: url, headers: { ...(from ? { 'x-forwarded-for': from, 'x-forwarded-proto': 'http' } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, r => { let data = ''; r.on('data', d => { data += d; }); r.on('end', () => done({ status: r.statusCode, to: r.headers.location, data })); });
  request.on('error', failed); request.end(body);
});
const browser = { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' };

test('the always-on computer still sees that the PC is up, and can still switch it off on schedule', async () => {
  const status = await ask('GET', '/api/status', { from: PI });
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.data), { boot_id: 'b1', csrf: 'c1' }, 'nothing private in it');
  assert.equal((await ask('POST', '/api/power-shutdown', { from: PI, body: '{"confirmation":"x"}', 'x-control-token': 'c1' })).status, 200);
  assert.deepEqual(seen.at(-1), ['POST', '/api/power-shutdown', '{"confirmation":"x"}']);
});
test('it cannot do anything else, and what it passes on for somebody has to unlock', async () => {
  for (const [method, url] of [['GET', '/api/schedules'], ['POST', '/api/action'], ['GET', '/api/artifacts/list'], ['POST', '/api/status'], ['GET', '/app.js']]) assert.equal((await ask(method, url, { from: PI, ...(method === 'POST' ? { body: '{}' } : {}) })).status, 401, `${method} ${url}`);
  for (const [method, url] of [['GET', '/api/status'], ['POST', '/api/power-shutdown']]) assert.equal((await ask(method, url, { from: PI, ...browser, ...(method === 'POST' ? { body: '{}' } : {}) })).status, 401);
  for (const [method, url] of [['GET', '/api/status'], ['POST', '/api/power-shutdown']]) assert.equal((await ask(method, url, { from: PHONE_IP, ...(method === 'POST' ? { body: '{}' } : {}) })).status, 401, 'another device cannot claim to be it');
});
test('a plain address leads a phone to the secure one, with the whole link; the PCs stay where they are', async () => {
  const page = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
  const phone = await ask('GET', '/?task=7', { from: PHONE_IP, ...page });
  assert.deepEqual([phone.status, phone.to], [307, `${SECURE}/?task=7`]);
  assert.equal((await ask('GET', '/', { from: PC, ...page })).status, 200);
  assert.equal((await ask('GET', '/', { from: PI, ...page })).status, 401, 'through the always-on computer the phone gets the lock itself');
});
test('without a secure address the lock says so and offers the way', async () => {
  const b = await chromium.launch({ args: ['--host-resolver-rules=MAP plain.example 127.0.0.1'] });
  try { const context = await visitor(b, PHONE, PI), page = await context.newPage(); await page.goto(`http://plain.example:${port}/?view=controls`); await page.getByText('This address cannot use Face ID').waitFor(); await page.route('https://desk.example.ts.net:8447/**', route => route.fulfill({ body: 'secure page' })); await page.getByText('Open the secure page').click(); await page.getByText('secure page').waitFor(); assert.equal(page.url(), `${SECURE}/?view=controls`); } finally { await b.close(); }
});
for (const [engine, type] of Object.entries({ chromium, webkit })) test(`the always-on computer's plain address goes on to its secure one by itself (${engine})`, async () => {
  const b = await type.launch(engine === 'chromium' ? { args: ['--host-resolver-rules=MAP plain.example 127.0.0.1'] } : { proxy: { server: `http://127.0.0.1:${port}`, bypass: 'always-on.example.ts.net' } });
  try { const context = await visitor(b, PHONE, PI); await context.setExtraHTTPHeaders({ 'x-forwarded-for': PI, 'x-forwarded-proto': 'http', 'x-relayed': PI_PAGE }); const page = await context.newPage(); await page.route(`${PI_PAGE}/**`, route => route.fulfill({ contentType: 'text/html', body: 'secure page' })); await page.goto(`http://plain.example:${port}/?view=controls`).catch(() => {}); await page.getByText('secure page').waitFor({ timeout: 8000 }); assert.equal(page.url(), `${PI_PAGE}/?view=controls`); } finally { await b.close(); }
});
test('a phone opens the plain address the way it really does: without a word on what it wants to open', async () => {
  const phone = await ask('GET', '/?task=7', { from: PHONE_IP, accept: 'text/html,*/*;q=0.8' });
  assert.deepEqual([phone.status, phone.to], [307, `${SECURE}/?task=7`]);
  assert.equal((await ask('GET', '/app.js', { from: PHONE_IP, accept: '*/*' })).status, 401, 'only a page is led there');
});
test('what the always-on computer passes on says so, and then it has no rights of its own', async () => {
  for (const [method, url] of [['GET', '/api/status'], ['POST', '/api/power-shutdown']]) assert.equal((await ask(method, url, { from: PI, 'x-relayed': PI_PAGE, ...(method === 'POST' ? { body: '{}' } : {}) })).status, 401, url);
  const state = async headers => { const { relay, secure } = JSON.parse((await ask('GET', '/__lock/state', headers)).data); return [relay, secure]; };
  assert.deepEqual(await state({ from: PI, 'x-relayed': PI_PAGE }), [true, PI_PAGE], 'its own secure page');
  assert.deepEqual(await state({ from: PI }), [true, SECURE], 'it has none');
  assert.deepEqual(await state({ from: PI, 'x-relayed': 'https://elsewhere.example' }), [true, SECURE], 'only an address that counts here');
  assert.deepEqual(await state({ from: PHONE_IP, 'x-relayed': PI_PAGE }), [false, SECURE], 'nobody else can say that');
});
for (const [engine, type] of Object.entries({ chromium, webkit })) test(`the PC is switched off: a page from the always-on computer goes to its power button instead of a lock that cannot open (${engine})`, async () => {
  const b = await type.launch();
  try {
    for (const [from, leads] of engine === 'chromium' ? [[PI, true], [PHONE_IP, false]] : [[PI, true]]) {     // WebKit keeps no secure cookie for a local address
      const context = await visitor(b, PHONE, from); await context.setExtraHTTPHeaders({ 'x-forwarded-for': from, 'x-forwarded-proto': leads ? 'http' : 'https' }); const page = await context.newPage(); let asked = 0;
      // The lock page, the page itself left open, and the page as it is when the PC was already off: all three have to find the way.
      await page.goto(`http://localhost:${port}/`); await typePassword(page); await Promise.race([page.getByText('Not now').click().catch(() => {}), page.getByText('The page').waitFor()]); await page.getByText('The page').waitFor();
      await page.waitForFunction(() => !document.querySelector('#owner-lock'));
      await page.route('**/__lock/**', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Desktop is unavailable."}' }));
      await page.route('**/power/status', route => { asked++; return route.fulfill({ contentType: 'application/json', body: '{"ready":false}' }); });
      await page.route(`http://localhost:${port}/`, route => route.fulfill({ contentType: 'text/html', body: 'the power button' }));
      await show(page, false); await sleep(200); await show(page, true);
      if (leads) await page.getByText('the power button').waitFor({ timeout: 6000 }); else { await sleep(3500); assert.equal(asked, 0, 'a page straight from the PC does not ask for it'); assert.equal(await lockOf(page).count(), 1); }
      await context.close();
    }
    const context = await visitor(b, PHONE, PI), page = await context.newPage(); await page.goto(`http://localhost:${port}/`); await lockOf(page).waitFor(); await page.route('**/power/status', route => route.fulfill({ contentType: 'application/json', body: '{"ready":false}' })); await page.route(`http://localhost:${port}/`, route => route.fulfill({ contentType: 'text/html', body: 'the power button' }));
    await page.getByText('the power button').waitFor({ timeout: 6000 }); await context.close();
  } finally { await b.close(); }
});
test('streams and sockets pass, but not without unlocking', async () => {
  const stream = await ask('GET', '/stream', { from: PC }); assert.equal(stream.data, 'data: 1\n\ndata: 2\n\n');
  const socket = from => new Promise(done => { const s = net.connect(port, '127.0.0.1', () => s.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Forwarded-For: ${from}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)); let data = ''; s.on('data', d => { data += d; if (data.includes('101') && !data.includes('echo')) s.write('hi'); if (data.includes('echo hi') || data.includes('401')) { s.destroy(); done(data.split('\r\n')[0]); } }); });
  assert.match(await socket(PC), /101/); assert.match(await socket(PHONE_IP), /401/);
});
test('it can be stopped while a PC still has a page with a live connection open', async () => {
  const other = await new Gate({ data: root, free: [PC], sites: [{ id: 'x', name: 'X', port: 0, upstream: `http://127.0.0.1:${upstream.address().port}` }] }).start(), at = other.settings.sites[0].port;
  const closed = await new Promise(done => { const s = net.connect(at, '127.0.0.1', () => s.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${at}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)); s.on('error', () => {}); s.once('data', async () => { const gone = new Promise(end => s.on('close', () => end(true))); await Promise.race([other.stop(), sleep(3000).then(() => done('did not stop'))]); done(await gone); }); });
  assert.equal(closed, true);
});
for (const [engine, type] of Object.entries({ chromium, webkit })) test(`a page without a lock of its own opens for everybody, but a yes still asks (${engine})`, async () => {
  const b = await type.launch();
  try {
    const context = await visitor(b, PHONE, PHONE_IP), page = await context.newPage(), face = engine === 'chromium' ? await faceId(page) : null;
    assert.equal((await page.goto(`http://localhost:${open}/`)).status(), 200); assert.equal(await lockOf(page).count(), 0);
    const yes = page.evaluate(() => window.ownerLock.approve({ request: 'r'.repeat(22), text: 'Delete' }).then(p => p.allow.for, e => e.message)); await page.locator('#owner-lock.small').waitFor(); await typePassword(page); if (face) { await sleep(400); await page.locator('.ol-face').click(); }
    assert.equal(await yes, 'desktop');
    if (face) { await page.reload(); const again = page.evaluate(() => window.ownerLock.approve({ request: 'r'.repeat(22), text: 'Delete' }).then(p => p.cert.by, e => e.message)); assert.equal(await again, 'face', 'one look is enough next time'); }
    if (process.env.SHOTS) { const c2 = await visitor(b, LAPTOP, '100.64.0.77'), p2 = await c2.newPage(); await p2.goto(`http://localhost:${open}/`); p2.evaluate(() => { window.ownerLock.approve({ request: 'r'.repeat(22), text: 'Delete' }).catch(() => {}); }); await p2.locator('#owner-lock.small').waitFor(); await sleep(500); await p2.screenshot({ path: `${process.env.SHOTS}/${engine}-small-face.png` }); }
    await context.close();
  } finally { await b.close(); }
});
test('who is asking: only a request without the header comes from this PC, and what is no address is a stranger', async () => {
  const seenBy = async said => (await ask('GET', '/api/schedules', said === undefined ? {} : { 'x-forwarded-for': said })).status;
  assert.equal(await seenBy(undefined), 200, 'this PC itself'); assert.equal(await seenBy(PC), 200, 'the other PC'); assert.equal(await seenBy(`6.6.6.6, ${PC}`), 200, 'the last one counts, Tailscale adds it');
  for (const said of ['', ' ', ',', `${PC},`, `${PC}, `, 'this PC', 'localhost', 'unknown', '127.0.0.1', '::1', `[${PC}]`, `${PC}:443`, `${PC} ${PC}`, '100.64.0.01', '0x64400001', PHONE_IP]) assert.equal(await seenBy(said), 401, JSON.stringify(said));
  // Nor does a stranger get at what only programs on this PC may use.
  for (const said of ['', `${PC},`]) { assert.equal((await ask('GET', `/__lock/proof?request=${'x'.repeat(22)}`, { 'x-forwarded-for': said })).status, 404); assert.equal((await ask('POST', '/__lock/ask', { 'x-forwarded-for': said, body: JSON.stringify({ request: 'x'.repeat(22), text: 'a', code: 'b' }) })).status, 404); }
});
