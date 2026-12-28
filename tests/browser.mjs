// What the browser tests share: a door with made-up owner data, a pretend phone and a pretend laptop.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'; import http from 'node:http'; import { tmpdir } from 'node:os'; import path from 'node:path';
import { Gate } from '../gate.mjs'; import { Owners } from '../lib/owners.mjs'; import { passwordEntry } from '../lib/proof.mjs'; import { practice } from '../tryout/practice.mjs';
export { chromium, webkit } from 'playwright';
export const PASSWORD = 'Test-only, never real 7', PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, LAPTOP = { viewport: { width: 1440, height: 789 } };
// A page with strong opinions about windows, buttons and fields. The lock has to look the same in front of it.
const LOUD = `body{margin:0}*{line-height:2.2;letter-spacing:.5px}dialog{max-width:390px;width:calc(100% - 36px);max-height:50vh;background:#a22;color:#0f0;border:5px solid #53636c;border-radius:18px;padding:24px;box-shadow:0 0 40px red;text-align:left;opacity:.9}button{font-size:9px;font-weight:900;border:3px solid;border-radius:3px;min-height:90px;min-width:150px;background:#f0f;color:#00f;text-transform:uppercase}input{width:100%;min-height:80px;border:4px solid red;background:#fff;color:#000;border-radius:0}p{color:#777;font-size:30px;margin:40px;text-align:right}img{width:20px;height:20px;border:2px solid}svg{width:10px}form{display:block;padding:50px;background:#fff}h1{color:red}dialog::before{content:'x'}`;
export const sleep = ms => new Promise(done => setTimeout(done, ms));
export async function door({ iterations = 2000, settings = {} } = {}) {
  const data = mkdtempSync(path.join(tmpdir(), 'owner-lock-')), owners = new Owners(data), clock = { shift: 0 };
  const seen = [], upstream = http.createServer((q, r) => { const chunks = []; q.on('data', c => chunks.push(c)); q.on('end', () => { seen.push({ method: q.method, url: q.url, headers: q.headers, body: Buffer.concat(chunks).toString() }); if (q.url.startsWith('/api/')) r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ secret: 'only for the owner', host: q.headers.host, origin: q.headers.origin ?? '' })); else if (q.url.endsWith('.css')) r.writeHead(200, { 'content-type': 'text/css' }).end(LOUD); else if (q.url.endsWith('.js')) r.writeHead(200, { 'content-type': 'text/javascript' }).end('window.ran = true;'); else r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY' }).end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page</title><link rel="stylesheet" href="/page.css"></head><body><h1>The page</h1><p id="got"></p><script src="/app.js"></script></body></html>'); }); });
  await new Promise(done => upstream.listen(0, '127.0.0.1', done));
  const gate = new Gate({ data, sites: [{ id: 'chat', name: 'Group Chat', look: 'chat', port: 0, handler: 'practice', icon: '/group/icons/apple-touch-icon.png', open: ['/group/icons/apple-touch-icon.png'] }, { id: 'desktop', name: 'Desktop', look: 'desktop', port: 0, upstream: `http://127.0.0.1:${upstream.address().port}`, open: ['/icon.png'] }], ...settings }, { now: () => Date.now() + clock.shift, handlers: { practice: practice(path.join(import.meta.dirname, '../tryout/chat-dist'), owners.read) } });
  await gate.start(); const [chat, desktop] = gate.settings.sites.map(site => `http://localhost:${site.port}`);
  owners.write({ rpId: 'localhost', origins: [chat, desktop, chat.replace('localhost', '127.0.0.1')], password: passwordEntry(PASSWORD, iterations), faces: [] });
  return { gate, owners, clock, chat, desktop, seen, async stop() { await gate.stop(); await new Promise(done => { upstream.close(done); upstream.closeAllConnections(); }); if (existsSync(data)) rmSync(data, { recursive: true }); } };
}
let phones = 0;
/** A device on the private network: Tailscale would add its address. */
export const visitor = (browser, options = PHONE, address = `100.64.9.${++phones}`) => browser.newContext({ ...options, extraHTTPHeaders: address ? { 'x-forwarded-for': address, 'x-forwarded-proto': 'http' } : {} });
/** Plays the Face ID of an iPhone. Chromium only. */
export async function faceId(page) { const cdp = await page.context().newCDPSession(page); await cdp.send('WebAuthn.enable'); const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } }); return { recognizes: yes => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: yes }), count: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.reduce((n, c) => n + c.signCount, 0), stored: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length }; }
/** The person leaves the app or comes back. */
export const show = (page, visible) => page.evaluate(v => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v ? 'visible' : 'hidden' }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v }); document.dispatchEvent(new Event('visibilitychange')); }, visible);
export const lockOf = page => page.locator('#owner-lock');
export async function typePassword(page, word = PASSWORD) {
  // Where a Face ID is known, the lock shows that first.
  await page.locator('#owner-lock').waitFor(); await sleep(150); if (!await page.locator('#owner-lock .ol-word').isVisible()) await page.locator('#owner-lock .ol-other').click();
  await page.locator('#owner-lock .ol-word').fill(word); await page.locator('#owner-lock .ol-go').click(); }
export const bubble = page => page.locator('section[aria-label*="needs your permission"]');
