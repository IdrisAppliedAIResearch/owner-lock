// The practice chat: the real app with a made-up agent that asks ten times whether it may delete something.
// Behind it is a stand-in for the guard. It checks every Allow the way the real one will, and deletes nothing.
import { existsSync, readFileSync } from 'node:fs'; import path from 'node:path'; import { randomUUID } from 'node:crypto';
import { Questions } from '../lib/proof.mjs';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const root = 'C:\\Practice', remove = (what, folder) => `Remove-Item -LiteralPath '${root}\\${what}'${folder ? ' -Recurse' : ''}`;
const ASKS = [
  ['An old copy of the holiday photos.', remove('holiday-photos-copy', true)], ['A download that was cut off.', remove('downloads\\setup.part')],
  ['This one wants to write outside its folder, and is far longer than any screen. Allow and Deny have to stay in view.', Array.from({ length: 160 }, (_, i) => `Copy-Item '${root}\\music\\track-${String(i + 1).padStart(3, '0')}.mp3' 'D:\\music\\'`).join('\n')],
  ['Build files that can be made again.', remove('website\\build', true)], ['A log from last year.', remove('logs\\2025.log')], ['The second copy of a report.', remove('reports\\report (1).pdf')],
  ['An empty folder.', remove('new folder', true)], ['A backup with a very long name.', remove(`backups\\${'weekly-backup-before-the-big-move-'.repeat(4)}final.zip`)], ['Thumbnails.', remove('photos\\.thumbs', true)], ['The last one.', remove('temp\\scratch.txt')],
];
const now = () => new Date().toISOString();

class Room {
  constructor(owners) { this.version = 1; this.waiting = new Set(); this.owners = owners; this.reset(); }
  changed() { this.version++; for (const go of this.waiting) go(); this.waiting.clear(); }
  message(sender, text, extra = {}) { this.sequence = (this.sequence ?? 0) + 1; return { id: randomUUID(), sequence: this.sequence, kind: 'text', sender, created_at: now(), status: 'received', text, heard: null, mime: null, media_url: null, metadata: { audience: sender === 'human' ? 'desktop' : 'human', channel: sender === 'human' ? 'human' : 'settlement', ...extra }, files: [], attachments: [] }; }
  reset() { this.questions = new Questions(this.owners, 'desktop'); this.at = 0; this.asked = null; this.proofs = new Set(); this.by = new Set(); this.allowed = 0; this.refused = 0; this.messages = [this.message('desktop', 'This is the try-out. I will ask you ten times whether I may delete something. **Nothing is really deleted**, so allow or deny as you like.')]; clearTimeout(this.timer); this.timer = setTimeout(() => this.next(), 900); }
  next() {
    if (this.at >= ASKS.length) { const how = [...this.by].map(by => by === 'face' ? 'Face ID' : 'the password').join(' and '); this.asked = null; this.messages = [...this.messages, this.message('desktop', `Done. ${this.allowed} allowed, ${ASKS.length - this.allowed} denied.\n\n${this.proofs.size ? `You proved that it was you **${this.proofs.size === 1 ? 'once' : `${this.proofs.size} times`}**, with ${how}.` : 'A Deny needs no proof.'} Nothing was deleted.\n\nWrite anything to start again.`)]; this.changed(); return; }
    const [why, command] = ASKS[this.at], reason = `Practice ${this.at + 1} of ${ASKS.length}. ${why}`; this.asked = { id: randomUUID(), device: 'desktop', asked_at: now(), tool: 'approved_removal', reason, command, owner: this.questions.ask(command) }; this.changed();
  }
  answer(id, { allow, proof }) {
    if (this.asked?.id !== id) return [404, { ok: false, error: 'this request was already answered' }];
    if (typeof allow !== 'boolean') return [400, { ok: false, error: 'allow must be true or false' }];
    if (allow) { const problem = this.questions.problem(this.asked.owner.request, proof); if (problem) { this.refused++; return [428, { ok: false, error: 'Only you can allow this, with Face ID or your password.', problem }]; } this.proofs.add(proof.cert.challenge); this.by.add(proof.cert.by); this.allowed++; } else this.questions.close(this.asked.owner.request);
    this.at++; this.asked = null; this.changed(); this.timer = setTimeout(() => this.next(), 700); return [200, { ok: true }];
  }
  state(selected) {
    const last = this.messages.at(-1), working = this.asked || this.at < ASKS.length ? ['desktop'] : [], model = { state: 'ready', model: 'practice' };
    const chat = { id: 'practice', title: 'Practice: ten questions', last_message: last.text.replaceAll('**', ''), last_sender: last.sender, created_at: this.messages[0].created_at, updated_at: last.created_at, requires_laptop: 0, status: 'active', working, needs_you: Boolean(this.asked) };
    return { ok: true, version: this.version, presence: { desktop: { model, working: working.length > 0 }, laptop: { state: 'online', since: chat.created_at, model, working: false } }, conversations: [chat], ...(selected === 'practice' ? { conversation_id: 'practice', messages: this.messages, turns: working.length ? [{ message_id: this.messages[0].id, device: 'desktop', origin: 'human', state: 'working', detail: '', retried: false, queued_at: chat.created_at, started_at: chat.created_at, finished_at: null, progress: null }] : [], notice: null, approvals: this.asked ? [this.asked] : [] } : {}) };
  }
}

/** A site for the gate. Every device has a practice of its own, so two screens do not disturb each other. */
export function practice(dist, owners) {
  const rooms = new Map();
  const handler = async (request, response, url, gate) => {
    if (url.pathname === '/' || url.pathname === '/group') { response.writeHead(302, { location: '/group/?chat=practice' }).end(); return; }
    if (url.pathname.startsWith('/group/')) {
      const file = path.resolve(dist, decodeURIComponent(url.pathname.slice(7)) || 'index.html'); if (!file.startsWith(path.resolve(dist) + path.sep) || !existsSync(file)) return gate.json(response, 404, { error: 'not found' });
      let data = readFileSync(file); if (file.endsWith('.html')) data = Buffer.from(gate.withLock(data.toString('utf8'), request)); response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...(file.endsWith('.html') ? { 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'" } : {}) }).end(data); return;
    }
    const device = gate.device(request), test = request.headers['x-practice-room'], name = `${device} ${typeof test === 'string' ? test.slice(0, 40) : ''}`; if (!rooms.has(name)) { if (rooms.size > 200) rooms.clear(); rooms.set(name, new Room(owners)); } const room = rooms.get(name);
    if (url.pathname === '/api/state') {
      const wait = Math.min(25, Number(url.searchParams.get('wait')) || 0); if (wait && Number(url.searchParams.get('since')) === room.version) await new Promise(done => { const go = () => { clearTimeout(timer); room.waiting.delete(go); done(); }, timer = setTimeout(go, wait * 1000); room.waiting.add(go); request.once('close', go); response.once('close', go); });
      return gate.json(response, 200, room.state(url.searchParams.get('conversation')));
    }
    if (request.method === 'POST') { const body = await gate.body(request, 2_000_000), answer = /^\/api\/conversations\/practice\/approvals\/([\w-]+)$/.exec(url.pathname);
      if (answer) return gate.json(response, ...room.answer(answer[1], body));
      if (url.pathname === '/api/conversations/practice/messages') { const said = room.message('human', String(body.text ?? '').slice(0, 2000)); room.reset(); room.messages = [said, ...room.messages]; room.changed(); return gate.json(response, 200, { ok: true, message: said }); }
      return gate.json(response, 200, { ok: true }); }
    gate.json(response, 200, { ok: true, authenticated: true, no_auth: true, device: 'desktop', conversations: room.state().conversations });
  };
  handler.rooms = rooms; return handler;
}
