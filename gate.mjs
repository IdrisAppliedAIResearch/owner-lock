// The lock at the door: one small program between Tailscale and the pages.
//
//   node gate.mjs <settings.json>
//
// Requests that come through the private network carry the device's address (X-Forwarded-For, set by Tailscale
// itself). The PCs named in `free` open pages as before. Every other device has to unlock first, and is locked
// again when the page is left or nobody has touched it for a while. Local programs do not come through here.
// The pages behind it are not changed: they get one script, web/lock.js, that shows the lock.
import { createHash } from 'node:crypto'; import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'; import http from 'node:http'; import net from 'node:net'; import path from 'node:path';
import { certProblem, faceProblem, fresh } from './lib/proof.mjs'; import { Owners } from './lib/owners.mjs';

const HERE = import.meta.dirname, MINUTE = 60_000, HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'proxy-connection']);
const digest = value => createHash('sha256').update(value).digest('hex');
const escape = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Gate {
  constructor(settings, { handlers = {}, now = () => Date.now() } = {}) {
    this.settings = { idleMinutes: 10, longestMinutes: 60, leaveSeconds: 4, quietSeconds: 90, free: [], ...settings };
    this.owners = new Owners(settings.data); this.handlers = handlers; this.now = now;
    this.challenges = new Map(); this.sessions = new Map(); this.tries = new Map(); this.servers = []; this.sockets = new Map(); this.asked = new Map(); this.proofs = new Map(); this.denied = new Set(); this.waiting = new Set(); this.live = new Set();
  }

  log(device, what) { try { mkdirSync(this.settings.data, { recursive: true }); const file = path.join(this.settings.data, 'events.log'); try { if (statSync(file).size > 1e6) return; } catch {} appendFileSync(file, `${new Date(this.now()).toISOString()} ${device} ${what}\n`); } catch {} }

  // ---- who is asking ----
  /** Only a request without that header comes from this PC. Whatever is not an address comes from a stranger. */
  device(request) { const said = request.headers['x-forwarded-for']; if (said === undefined) return 'this PC'; const from = String(said).split(',').at(-1).trim(); return net.isIP(from) ? from : 'a stranger'; }
  free(request) { const device = this.device(request); return device === 'this PC' || this.settings.free.includes(device); }
  session(site, request) {
    const name = `owner-lock-${site.id}=`, cookie = String(request.headers.cookie ?? '').split(';').map(c => c.trim()).find(c => c.startsWith(name));
    const id = cookie && digest(cookie.slice(name.length)), session = id && this.sessions.get(id);
    if (!session || session.site !== site.id) return undefined;
    // A new password, a lost phone, or "sign out everywhere": nobody stays in.
    if (session.since !== (this.owners.read().since ?? 0)) { this.end(id); return undefined; }
    const now = this.now(), { idleMinutes, longestMinutes, leaveSeconds, quietSeconds } = this.settings;
    const over = now - session.tapped > idleMinutes * MINUTE || now - session.opened > longestMinutes * MINUTE || now - session.heard > quietSeconds * 1000 || (session.leaving && now - session.leaving > leaveSeconds * 1000);
    if (over) { this.end(id); return undefined; }
    return session;
  }
  end(id) { this.sessions.delete(id); for (const socket of this.sockets.get(id) ?? []) socket.destroy(); this.sockets.delete(id); }

  /** The always-on computer's own secure address, if it names one that counts here. */
  relay(site, request, owners) { const named = request.headers['x-relayed']; return site.relays?.includes(this.device(request)) && owners.origins?.includes(named) ? named : ''; }

  /** A page may only talk to itself: no other website can send something here, whatever is open in the same browser. */
  own(site, request) {
    const host = String(request.headers.host ?? '').toLowerCase(); if (!site.hosts.includes(host)) return false;
    const { origin, 'sec-fetch-site': from, 'sec-fetch-mode': mode, 'sec-fetch-dest': dest } = request.headers;
    if (origin !== undefined) { try { if (new URL(origin).host.toLowerCase() !== host) return false; } catch { return false; } }
    if (from === undefined || from === 'same-origin' || from === 'none') return true;
    return request.method === 'GET' && mode === 'navigate' && dest === 'document';
  }

  // ---- answers ----
  json(response, status, value, headers = {}) { if (response.headersSent || response.destroyed) return; const data = Buffer.from(JSON.stringify(value)); response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': data.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }).end(data); }
  async body(request, limit = 20_000) { if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) throw Object.assign(new Error('send JSON'), { status: 415 }); const parts = []; let size = 0; for await (const part of request) { size += part.length; if (size > limit) throw Object.assign(new Error('too large'), { status: 413 }); parts.push(part); }
    try { const value = JSON.parse(Buffer.concat(parts).toString('utf8')); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch {} throw Object.assign(new Error('not JSON'), { status: 400 }); }
  file(response, name, type) { const data = readFileSync(path.join(HERE, 'web', name)); response.writeHead(200, { 'content-type': type, 'content-length': data.length, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(data); }
  lockPage(site, request, response) {
    const page = `<!doctype html><html lang="en" data-owner-lock="page" data-look="${escape(site.look ?? 'desktop')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#101b22"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="${escape(site.name)}"><title>${escape(site.name)}</title>${site.icon ? `<link rel="apple-touch-icon" href="${escape(site.icon)}"><link rel="icon" href="${escape(site.icon)}">` : ''}<link rel="stylesheet" href="/__lock/lock.css"><script src="/__lock/lock.js"></script></head><body></body></html>`;
    response.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }).end(request.method === 'HEAD' ? undefined : page);
  }

  // ---- the lock's own addresses, /__lock/... ----
  wait(device) { const tries = this.tries.get(device); return tries ? Math.max(0, tries.until - this.now()) : 0; }
  async lock(site, request, response, name) {
    const device = this.device(request), owners = this.owners.read(), now = this.now();
    if (request.method === 'GET') {
      if (name === 'lock.js') return this.file(response, 'lock.js', 'text/javascript; charset=utf-8');
      if (name === 'confirm.js') return this.file(response, 'confirm.js', 'text/javascript; charset=utf-8');
      if (name === 'lock.css') return this.file(response, 'lock.css', 'text/css; charset=utf-8');
      if (name === 'state') { const session = this.session(site, request); return this.json(response, 200, { free: this.free(request), open: Boolean(session), device: this.settings.device ?? 'desktop', name: site.name, adds: !this.settings.keys, icon: site.icon ?? '', look: site.look ?? 'desktop', rpId: owners.rpId ?? '', faces: (owners.faces ?? []).map(({ id }) => id), password: owners.password ? { salt: owners.password.salt, iterations: owners.password.iterations } : null, idle: this.settings.idleMinutes * MINUTE, longest: this.settings.longestMinutes * MINUTE, secure: this.relay(site, request, owners) || (site.secure ?? ''), relay: Boolean(site.relays?.includes(device)), goOn: Boolean(this.relay(site, request, owners)), locks: site.lock !== false, since: owners.since ?? 0, now }); }
      // Public keys only. The other PC takes them from here, so that a new password or a lost phone counts there as well.
      if (name === 'keys') return this.free(request) ? this.json(response, 200, { rpId: owners.rpId, password: owners.password, faces: owners.faces ?? [], since: owners.since }) : this.locked(response);
    }
    // The mailbox between pages and guards. Nothing in it is secret or trusted: a guard checks every proof by itself.
    const local = device === 'this PC', inside = this.free(request) || site.lock === false || Boolean(this.session(site, request));
    if (request.method === 'GET' && name === 'proof' && local) { const url = new URL(request.url, 'http://x'), wanted = String(url.searchParams.get('request')), until = now + Math.min(25, Number(url.searchParams.get('wait')) || 0) * 1000; while (!this.proofs.has(wanted) && !this.denied.has(wanted) && this.now() < until && !response.destroyed) await this.news(until - this.now(), response); return this.json(response, 200, { proof: this.proofs.get(wanted) ?? null, denied: this.denied.has(wanted) }); }
    if (request.method === 'GET' && name === 'questions') return inside ? this.json(response, 200, { questions: [...this.asked.values()] }) : this.locked(response);
    if (request.method === 'GET' && name === 'confirm') { if (!inside) return this.lockPage(site, request, response); request.visit = this.session(site, request) ? ++this.session(site, request).visit : 0; return this.confirmPage(site, request, response); }
    if (request.method !== 'POST') return this.json(response, 404, { error: 'not found' });
    if (name === 'challenge') { for (const [c, until] of this.challenges) if (until < now) this.challenges.delete(c); if (this.challenges.size > 2000) return this.json(response, 429, { error: 'too many at once' }); const challenge = fresh(32); this.challenges.set(challenge, now + 5 * MINUTE); return this.json(response, 200, { challenge, at: now }); }
    const body = await this.body(request, name === 'ask' ? 300_000 : 20_000), known = value => typeof value === 'string' && /^[\w-]{16,64}$/.test(value);
    if (name === 'ask' && local) { if (!known(body.request) || typeof body.text !== 'string' || typeof body.code !== 'string') return this.json(response, 400, { error: 'incomplete' }); if (this.asked.size >= 100) this.asked.delete(this.asked.keys().next().value); this.asked.set(body.request, { request: body.request, text: body.text.slice(0, 250_000), about: String(body.about ?? '').slice(0, 2000), code: body.code.slice(0, 20), at: now }); this.tell(); return this.json(response, 200, { ok: true }); }
    if (name === 'done' && local) { this.asked.delete(body.request); this.proofs.delete(body.request); this.denied.delete(body.request); this.tell(); return this.json(response, 200, { ok: true }); }
    if (name === 'proof') { if (!inside) return this.locked(response); const wanted = body.proof?.allow?.request; if (!known(wanted) || !this.asked.has(wanted)) return this.json(response, 404, { error: 'This question is no longer open.' }); this.proofs.set(wanted, body.proof); this.tell(); return this.json(response, 200, { ok: true }); }
    if (name === 'deny') { if (!inside) return this.locked(response); if (!this.asked.has(body.request)) return this.json(response, 404, { error: 'This question is no longer open.' }); this.denied.add(body.request); this.tell(); return this.json(response, 200, { ok: true }); }
    // Said by a page that was left. If the same tab has opened a new page meanwhile, that one stays open.
    if (name === 'leave') { const session = this.session(site, request); if (session && body.visit === session.visit) session.leaving ||= now; return this.json(response, 200, { ok: true }); }
    if (name === 'beat') { const session = this.session(site, request); if (!session) return this.locked(response); if (session.leaving) return this.locked(response); session.heard = now; if (Number.isFinite(body.idle) && body.idle >= 0) session.tapped = Math.max(session.tapped, now - body.idle); return this.json(response, 200, { ok: true }); }
    if (name === 'unlock') {
      if (this.wait(device) > 0) return this.json(response, 429, { error: 'wait', wait: this.wait(device) });
      const { cert } = body, ours = this.challenges.delete(cert?.challenge), problem = ours ? certProblem(cert, owners, { now, maxAge: 5 * MINUTE }) : 'too old';
      if (problem) {
        // Only wrong guesses count: a scan that was cancelled, or a page that stood open too long, is no guess.
        if (problem === 'wrong password' || problem === 'wrong signature') { const count = (this.tries.get(device)?.count ?? 0) + 1; const pause = count < 5 ? 0 : Math.min(15 * MINUTE, 30_000 * 2 ** (count - 5)); this.tries.set(device, { count, until: now + pause }); this.log(device, `${site.id}: ${problem}, try ${count}`); return this.json(response, 403, { error: problem, wait: pause }); }
        this.log(device, `${site.id}: refused, ${problem}`); return this.json(response, 403, { error: problem });
      }
      this.tries.delete(device); this.log(device, `${site.id}: unlocked by ${cert.by}`);
      if (this.free(request)) return this.json(response, 200, { ok: true });
      const id = fresh(32); this.sessions.set(digest(id), { site: site.id, opened: now, tapped: now, heard: now, device, visit: 1, since: owners.since ?? 0 });
      for (const [key, session] of this.sessions) if (now - session.opened > this.settings.longestMinutes * MINUTE) this.end(key);
      return this.json(response, 200, { ok: true, visit: 1 }, { 'set-cookie': `owner-lock-${site.id}=${id}; Path=/; HttpOnly; SameSite=Strict${request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` });
    }
    if (name === 'add-face') { const problem = this.settings.keys ? 'a Face ID is added on the pages of the desktop' : faceProblem(body, owners, { now }); if (problem) { this.log(device, `${site.id}: Face ID not added, ${problem}`); return this.json(response, 403, { error: problem }); }
      const { id, publicKey, name: called } = body.face; this.owners.write({ ...owners, faces: [...(owners.faces ?? []).filter(face => face.id !== id), { id, publicKey, name: called, added: new Date(now).toISOString() }] }); this.log(device, `${site.id}: Face ID added, ${called}`); return this.json(response, 200, { ok: true }); }
    this.json(response, 404, { error: 'not found' });
  }
  locked(response) { this.json(response, 401, { ok: false, locked: true, error: 'Locked.' }, { 'x-owner-lock': 'locked' }); }

  tell() { for (const go of [...this.waiting]) go(); }
  news(ms, response) { return new Promise(done => { const go = () => { clearTimeout(timer); this.waiting.delete(go); response.off('close', go); done(); }, timer = setTimeout(go, Math.max(0, ms)); this.waiting.add(go); response.once('close', go); }); }
  /** Where every question can be answered, whatever page showed it first. */
  confirmPage(site, request, response) { const page = this.withLock(`<!doctype html><html lang="en" data-look="${escape(site.look ?? 'desktop')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#101b22"><title>Confirm</title><script src="/__lock/confirm.js" defer></script></head><body class="ol-confirm"><main></main></body></html>`, request); response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }).end(page); }

  // ---- every request ----
  async handle(site, request, response) {
    const url = new URL(request.url, 'http://x');
    if (!this.own(site, request)) return this.json(response, 403, { error: 'This request did not come from the page itself.' });
    if (url.pathname.startsWith('/__lock/')) return this.lock(site, request, response, url.pathname.slice(8));
    const reading = request.method === 'GET' || request.method === 'HEAD', session = this.session(site, request);
    const device = this.device(request), browser = Object.keys(request.headers).some(name => name.startsWith('sec-fetch-'));
    // Over a plain address no browser says what it wants to open (Sec-Fetch-…), only what it can read.
    const opening = request.method === 'GET' && request.headers['sec-fetch-dest'] !== 'iframe' && (request.headers['sec-fetch-mode'] === 'navigate' || (request.headers['sec-fetch-mode'] === undefined && /text\/html/.test(request.headers.accept ?? '')));
    // The always-on computer needs two fixed things without a person: whether the page is up, and its own power button. What it only passes on says so.
    const helper = !browser && request.headers['x-relayed'] === undefined && site.helpers?.[device]?.[`${request.method} ${url.pathname}`];
    if (helper === 'status') return this.shortStatus(site, response);
    if (helper === 'pass') return this.forward(site, request, response);
    // Face ID and the lock need a secure address. A plain one leads there, except for the PCs.
    if (site.secure && !this.free(request) && !site.relays?.includes(device) && request.headers['x-forwarded-proto'] !== 'https' && opening) return response.writeHead(307, { location: site.secure + request.url, 'cache-control': 'no-store' }).end();
    if (site.lock !== false && !this.free(request) && !(reading && site.open?.includes(url.pathname))) {
      if (!session) return opening ? this.lockPage(site, request, response) : this.locked(response);
      if (session.leaving) { if (opening) session.leaving = undefined; else return this.locked(response); }
      session.heard = this.now(); if (opening) request.visit = ++session.visit;
    }
    if (site.readOnly && !reading) return this.json(response, 403, { error: 'This is the try-out. Nothing is sent from here.' });
    const handler = this.handlers[site.handler]; if (handler) return handler(request, response, url, this);
    this.forward(site, request, response);
  }
  /** Only what a helper needs: that the page is up, and the token for the one action it may send. */
  shortStatus(site, response) { http.get(`${site.upstream}/api/status`, answer => { let data = ''; answer.on('data', part => { data += part; }); answer.on('end', () => { try { const { boot_id, csrf } = JSON.parse(data); this.json(response, answer.statusCode, { boot_id, csrf }); } catch { this.json(response, 502, { error: 'unreadable' }); } }); }).on('error', () => this.json(response, 502, { error: `${site.name} does not answer.` })); }
  headers(site, request) { const to = new URL(site.upstream), headers = {}; for (const [name, value] of Object.entries(request.headers)) if (!HOP.has(name) && name !== 'host') headers[name] = value; headers.host = to.host; if (headers.origin !== undefined) headers.origin = to.origin; const cookies = String(headers.cookie ?? '').split(';').map(c => c.trim()).filter(c => c && !c.startsWith('owner-lock-')).join('; '); if (cookies) headers.cookie = cookies; else delete headers.cookie; return headers; }
  forward(site, request, response) {
    const to = new URL(site.upstream), headers = this.headers(site, request), dest = request.headers['sec-fetch-dest'], document = request.method === 'GET' && !request.url.startsWith('/api/') && !['iframe', 'frame', 'embed', 'object', 'script', 'style', 'image', 'font'].includes(dest);   // also the copy that an app keeps for offline use
    if (document) { headers['accept-encoding'] = 'identity'; delete headers['if-none-match']; delete headers['if-modified-since']; }
    const out = http.request({ host: to.hostname, port: to.port, method: request.method, path: request.url, headers }, answer => {
      const kept = {}; for (const [name, value] of Object.entries(answer.headers)) if (!HOP.has(name)) kept[name] = value;
      if (!document || answer.statusCode !== 200 || !/^text\/html/i.test(answer.headers['content-type'] ?? '')) { response.writeHead(answer.statusCode, kept); answer.pipe(response); return; }
      const parts = []; answer.on('data', part => parts.push(part)); answer.on('end', () => { const page = Buffer.from(this.withLock(Buffer.concat(parts).toString('utf8'), request)); delete kept['content-length']; delete kept.etag; response.writeHead(200, { ...kept, 'content-length': page.length, 'cache-control': 'no-store' }).end(page); });
    });
    out.on('error', () => { if (response.headersSent) response.destroy(); else this.json(response, 502, { error: `${site.name} does not answer.` }); });
    response.on('close', () => { if (!response.writableFinished) out.destroy(); });
    request.pipe(out);
  }
  /** First in the page, so that nothing of it runs or shows before the lock does. */
  withLock(page, { visit = 0 } = {}) { const tags = `<link rel="stylesheet" href="/__lock/lock.css"><script src="/__lock/lock.js" data-visit="${visit}"></script>`; return /<head[^>]*>/i.test(page) ? page.replace(/<head[^>]*>/i, head => head + tags) : tags + page; }

  upgrade(site, request, socket, head) {
    this.live.add(socket); socket.on('close', () => this.live.delete(socket)); socket.on('error', () => socket.destroy()); const session = this.session(site, request);
    if (!site.upstream || site.readOnly || !this.own(site, request) || (site.lock !== false && !this.free(request) && (!session || session.leaving))) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    const to = new URL(site.upstream), upstream = net.connect(Number(to.port), to.hostname, () => { const lines = Object.entries({ ...this.headers(site, request), connection: 'Upgrade', upgrade: request.headers.upgrade }).map(([name, value]) => `${name}: ${value}`); upstream.write([`${request.method} ${request.url} HTTP/1.1`, ...lines, '', ''].join('\r\n')); if (head.length) upstream.write(head); upstream.pipe(socket); socket.pipe(upstream); });
    upstream.on('error', () => socket.destroy()); socket.on('close', () => upstream.destroy()); upstream.on('close', () => socket.destroy());
    if (session) { const id = [...this.sessions].find(([, value]) => value === session)[0]; if (!this.sockets.has(id)) this.sockets.set(id, new Set()); this.sockets.get(id).add(socket); socket.on('close', () => this.sockets.get(id)?.delete(socket)); }
  }

  async start() {
    for (const site of this.settings.sites) { site.hosts = [...(site.hosts ?? []), `127.0.0.1:${site.port}`, `localhost:${site.port}`].map(host => host.toLowerCase());
      const server = http.createServer((request, response) => { Promise.resolve(this.handle(site, request, response)).catch(error => this.json(response, error.status ?? 500, { error: error.status ? error.message : 'Something went wrong.' })); });
      server.on('upgrade', (request, socket, head) => this.upgrade(site, request, socket, head)); server.on('clientError', (_error, socket) => socket.destroy());
      await new Promise((done, failed) => { server.once('error', failed); server.listen(site.port, '127.0.0.1', done); }); if (site.port === 0) { site.port = server.address().port; site.hosts = [`127.0.0.1:${site.port}`, `localhost:${site.port}`, ...site.hosts.filter(host => !host.endsWith(':0'))]; } this.servers.push(server); }
    this.sweep = setInterval(() => { for (const [id, session] of this.sessions) { const now = this.now(), s = this.settings; if (now - session.tapped > s.idleMinutes * MINUTE || now - session.heard > s.quietSeconds * 1000 || now - session.opened > s.longestMinutes * MINUTE || (session.leaving && now - session.leaving > s.leaveSeconds * 1000)) this.end(id); } }, 2000); this.sweep.unref();
    return this;
  }
  async stop() { clearInterval(this.sweep); for (const id of [...this.sessions.keys()]) this.end(id); for (const socket of this.live) socket.destroy(); await Promise.all(this.servers.map(server => new Promise(done => { server.close(done); server.closeAllConnections(); }))); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const settings = JSON.parse(readFileSync(process.argv[2], 'utf8')); const gate = await new Gate(settings).start(); for (const site of settings.sites) console.log(`${site.name}: http://127.0.0.1:${site.port}/`); process.on('SIGTERM', () => gate.stop().then(() => process.exit(0)));
}
