// What a guard on this PC uses, in DSH and in OpenCode. While the lock is switched off it changes nothing at all.
//
//   const owner = new OwnerGuard();
//   const answer = await owner.around(call, question => ask the way it was always asked, { signal });
//
// `ask...` gets { text, note, owner } to show and hand on, and says 'allowed' or something else. `text` is what gets
// signed: the whole call, with everything visible that a person could not see (plain.mjs). An 'allowed' counts only
// when the owner has proved it: through the page that asked (owner.check), or through the lock's own mailbox.
// Everything that goes wrong here means no: no lock program, no proof, no time left.
import { spawn } from 'node:child_process'; import { createHash } from 'node:crypto'; import { readFileSync } from 'node:fs'; import { homedir } from 'node:os'; import path from 'node:path';
import { Owners } from './owners.mjs'; import { brief, described, hides } from './plain.mjs'; import { Questions } from './proof.mjs';
export const liveFolder = () => path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'), 'owner-lock', 'live');
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Short, for a person to compare, and made from the question itself: another question cannot carry it. web/lock.js makes it the same way. */
export const codeOf = (request, text) => { const d = createHash('sha256').update(`${request}\n${text}`).digest(); const c = [...d.subarray(0, 8)].map(b => LETTERS[b % 32]).join(''); return `${c.slice(0, 4)}-${c.slice(4)}`; };

export class OwnerGuard {
  constructor(folder = liveFolder()) { this.folder = folder; this.owners = new Owners(folder); this.questions = new Questions(this.owners.read, () => this.live().device ?? 'nobody'); }
  /**
   * { on, device, port, confirm } as the switch has written it. Only a file that is not there means "not installed".
   * One that cannot be read counts as on, from the first look: nothing can be proved then, so the answer is no.
   */
  live() {
    for (let tries = 1; ; tries++) {
      try { this.last = JSON.parse(readFileSync(path.join(this.folder, 'live.json'), 'utf8')); if (typeof this.last?.on !== 'boolean') this.last = { on: true }; break; }
      catch (error) {
        if (error.code === 'ENOENT') { this.last = { on: false }; break; }
        // Windows refuses a file for a moment while somebody replaces it.
        if (tries < 4) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); continue; }
        if (!this.last?.on) this.last = { on: true };
        break;
      }
    }
    return this.last;
  }
  get on() { return this.live().on === true; }

  async #post(name, body, signal) { return await fetch(`http://127.0.0.1:${this.live().port}/__lock/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(3000) }); }
  /** On the laptop nothing waits for questions all the time: there the first one starts the lock's program. `starter` is its node. */
  async #awake() {
    const { port, starter } = this.live(), there = () => fetch(`http://127.0.0.1:${port}/__lock/state`, { signal: AbortSignal.timeout(2000) }).then(answer => answer.ok, () => false);
    if (!starter || await there()) return;
    spawn(starter, [path.join(this.folder, '..', 'app', 'live.mjs'), this.folder], { cwd: this.folder, detached: true, windowsHide: true, stdio: 'ignore' }).on('error', () => {}).unref();
    for (let i = 0; i < 24 && !await there(); i++) await new Promise(done => setTimeout(done, 250));
  }
  /** Puts the question into the mailbox and waits until a proof that fits lies there. What else lies there does not matter. */
  async #mailbox(question, entry, signal) {
    let asked = false;
    while (!signal.aborted) {
      try { if (!asked) { await this.#awake(); await this.#post('ask', entry); asked = true; } const answer = await fetch(`http://127.0.0.1:${this.live().port}/__lock/proof?request=${question.request}&wait=20`, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) }); const { proof, denied } = await answer.json(); if (denied) { question.deny(); return false; } if (proof && question.check(proof) === '') return true; if (!proof) continue; } catch { asked = false; }      // the lock's program was restarted and has forgotten the question
      if (signal.aborted) break;
      await new Promise(done => { const timer = setTimeout(done, 1000); signal.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true }); });
    }
    return question.proven;
  }

  /** @param call a command, or the arguments of a tool. @param about why, for the lock's own page. */
  async around(call, put, { signal, patience = 180_000, about = '', tool = '' } = {}) {
    const live = this.live(); if (!live.on) return await put({});
    const text = described(call, tool), { request } = this.questions.ask(text), code = codeOf(request, text), question = { request, proven: false, check: proof => { if (question.proven) return ''; const problem = this.questions.problem(request, proof); if (!problem) { question.proven = true; settle('allowed'); } return problem; }, deny: () => settle('rejected') };
    let settle; const confirmed = new Promise(done => { settle = done; }), over = new AbortController(), all = signal ? AbortSignal.any([signal, over.signal]) : over.signal;
    const mailbox = this.#mailbox(question, { request, text, code, about: brief(about) }, all).catch(() => {});
    try {
      // The lock's own page can answer too, so whichever comes first counts. `withdraw` takes the other card away.
      const withdraw = new AbortController(), shown = put({ text, note: `${hides(text) ? CAREFUL : ''}Needs your Face ID or password (${code}). If nothing asks for it: ${live.confirm}`, code, owner: { request, text, check: question.check }, withdraw: withdraw.signal });
      const gone = new Promise(done => { all.addEventListener('abort', () => done({ outcome: 'cancelled' }), { once: true }); if (all.aborted) done({ outcome: 'cancelled' }); });      // whether the card notices or not
      const first = await Promise.race([Promise.resolve(shown).then(outcome => ({ outcome })), confirmed.then(outcome => ({ outcome, here: true })), gone]);
      if (first.here || question.proven) { withdraw.abort(); Promise.resolve(shown).catch(() => {}); return first.outcome; }
      if (first.outcome !== 'allowed') return first.outcome;
      // Somebody or something said yes without proving who it was. The owner gets a moment to do that.
      let timer; const late = new Promise(done => { timer = setTimeout(done, patience, 'unproven'); all.addEventListener('abort', () => done('cancelled'), { once: true }); });
      const last = await Promise.race([confirmed, late]); clearTimeout(timer); return last;
    } finally {
      over.abort(); this.questions.close(request);
      // Only then: the question itself may still be on its way, and would stay on the lock's page if this overtook it.
      mailbox.then(() => this.#post('done', { request })).catch(() => {});
    }
  }
}
const CAREFUL = 'CAREFUL: this contains hidden characters. Read it on the page that opens, and deny it if you did not expect them. ';
/**
 * What a card shows, in words that nobody can misread: the note, then what would happen, and last the agent's reason in one
 * short line, where it cannot push anything out of sight. The chat takes only what follows "Why:". If something was hidden,
 * the card does not show it at all, and an Allow leads to the lock's own page.
 */
function reworded(reason, call, text, note) {
  const command = typeof call === 'string' ? call : call?.command ?? '', words = brief(command && reason.endsWith(command) ? reason.slice(0, -command.length) : reason), at = words.search(/\bWhy: /);
  const [head, why] = at >= 0 ? [words.slice(0, at), words.slice(at)] : ['', words && `Why: ${words}`];
  return [head + note, ...(hides(text) ? [] : [text]), ...(why ? [why] : [])].join('\n');
}
/**
 * Where other plugins of the same DSH find what the owner has to sign for a question: globalThis[Symbol.for('owner-lock')].get(request)
 * gives { request, text, check(proof) } or nothing. It cannot hang on the question itself, because DSH sends that to its pages
 * and refuses anything that is not plain data.
 */
const SHELF = (globalThis[Symbol.for('owner-lock')] ??= new WeakMap());
/**
 * For DSH: a question is an object that travels through its pages and plugins, and the answer is one of DSH's words.
 * @param call the arguments of the tool that asks, or a text if there are none
 */
OwnerGuard.prototype.question = async function (request, call, ask) {
  const reason = request.reason ?? '';
  const answer = await this.around(call, async ({ text, note, owner, withdraw }) => {
    if (owner === undefined) return await ask(request);
    // DSH shows `displayReason` instead of the reason. The code would be missing on its card then, and nothing would ask for the proof.
    const { displayReason, ...rest } = request, sent = { ...rest, reason: reworded(reason, call, text, note), signal: request.signal ? AbortSignal.any([request.signal, withdraw]) : withdraw };
    SHELF.set(sent, owner);
    const outcome = await ask(sent);
    return outcome === 'allowed-once' ? 'allowed' : outcome;
  }, { signal: request.signal, tool: request.toolName, about: /\bWhy: ([^\n]+)/.exec(reason)?.[1] ?? reason });
  return answer === 'allowed' ? 'allowed-once' : answer;
};
export const UNPROVEN = 'It was allowed, but nobody confirmed that with Face ID or the password, so it does not count.';
