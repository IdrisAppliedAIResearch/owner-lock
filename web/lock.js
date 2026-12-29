// The lock, as the first script of every page behind the door.
//
// On a phone it covers the page until Face ID or the password opens it, and again when the page is left or
// nobody has touched it for a while. On the PCs it stays out of the way and asks for the password only when
// something needs the owner's yes:   const proof = await window.ownerLock.approve({ request, text })
//
// The key that says yes is made here, cannot be exported, and is gone when the page locks or closes.
(() => {
  'use strict';
  const page = document.documentElement.dataset.ownerLock === 'page', realFetch = window.fetch.bind(window), encode = text => new TextEncoder().encode(text);
  const b64u = data => { let s = ''; for (const byte of new Uint8Array(data)) s += String.fromCharCode(byte); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); };
  const bytes = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  const sha256 = data => crypto.subtle.digest('SHA-256', data);
  // The same lines as in lib/proof.mjs.
  const certText = c => ['owner-lock', 'unlock', '1', c.challenge, c.key, String(c.at)].join('\n');
  const allowText = a => ['owner-lock', 'allow', '1', a.for, a.request, a.hash, String(a.at)].join('\n');
  const faceText = f => ['owner-lock', 'add-face', '1', f.id, f.publicKey, f.name, String(f.at)].join('\n');

  // The point that belongs to a secret number on the curve P-256. Browsers only take both together.
  const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n, 1n];
  const mod = n => ((n % P) + P) % P, inverse = n => { let [a, b, x, y] = [mod(n), P, 1n, 0n]; while (b) { const q = a / b; [a, b, x, y] = [b, a - q * b, y, x - q * y]; } return mod(x); };
  const twice = ([x, y, z]) => { const d = mod(z * z), g = mod(y * y), b = mod(x * g), a = mod(3n * (x - d) * (x + d)), u = mod(a * a - 8n * b); return [u, mod(a * (4n * b - u) - 8n * g * g), mod(2n * y * z)]; };
  const plus = (p, q) => { if (!p) return q; const zz = mod(p[2] * p[2]), qq = mod(q[2] * q[2]), u = mod(p[0] * qq), v = mod(q[0] * zz), s = mod(p[1] * q[2] * qq), t = mod(q[1] * p[2] * zz), h = mod(v - u), r = mod(t - s); if (!h) return r ? null : twice(p); const hh = mod(h * h), hhh = mod(h * hh), w = mod(u * hh), x = mod(r * r - hhh - 2n * w); return [x, mod(r * (w - x) - s * hhh), mod(h * p[2] * q[2])]; };
  const point = d => { let sum = null; for (let i = 255n; i >= 0n; i--) { if (sum) sum = twice(sum); if (d >> i & 1n) sum = plus(sum, G); } const z = inverse(sum[2]), zz = mod(z * z); return [mod(sum[0] * zz), mod(sum[1] * zz * z)]; };
  const number = data => BigInt(`0x${[...new Uint8Array(data)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`), wide = n => b64u(n.toString(16).padStart(64, '0').match(/../g).map(pair => parseInt(pair, 16)));

  const visit = document.currentScript?.dataset.visit;
  let here = Number(visit) || 0, state = null, mine = null, locked = page, ahead = 0, tapped = Date.now(), waiting = [], screen = null, prepared = null;
  const post = async (name, body = {}) => { const answer = await realFetch(`/__lock/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }); const value = await answer.json().catch(() => ({})); if (!answer.ok) throw Object.assign(new Error(value.error ?? 'failed'), value); return value; };
  const load = async () => { const answer = await realFetch('/__lock/state', { cache: 'no-store' }); if (!answer.ok) throw new Error('not reachable'); state = await answer.json(); ahead = state.now - Date.now(); return state; };
  /** Whether this device has a Face ID that still counts. After a new password it does not, and the device is offered one again. ('1': from before the name was kept.) */
  const known = id => { try { if (id) localStorage.setItem('owner-lock-face', id); const mine = localStorage.getItem('owner-lock-face'); return state.faces.includes(mine) || (mine === '1' && state.faces.length > 0); } catch { return false; } };
  const free = () => state.free || state.locks === false;
  /** At the PCs only the password is asked for: their own face or finger readers know nothing of this Face ID. */
  const faceHere = () => !state.free && canScan() && state.faces.length > 0;
  const canScan = () => Boolean(window.PublicKeyCredential && navigator.credentials && state?.rpId && (location.hostname === state.rpId || location.hostname.endsWith(`.${state.rpId}`)));

  // ---- proving who it is ----
  /** A new key for this page, and the lines that Face ID or the password will sign for it. */
  const draft = async by => { const { challenge, at } = await post('challenge'); const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']); return { pair, cert: { v: 1, by, challenge, at, key: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)) } }; };
  const signed = async (pair, text) => b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, encode(text)));
  /** Made ahead of the tap: iPhones start a scan only right after a tap, without a pause for the network in between. */
  const prepare = () => { prepared ??= draft('face').then(async d => ({ ...d, digest: await sha256(encode(certText(d.cert))), until: Date.now() + 3 * 60_000 })); prepared.catch(() => { prepared = null; }); return prepared; };
  const enter = async cert => { here = (await post('unlock', { cert })).visit ?? 0; };
  const scan = async ready => {
    const { pair, cert, digest } = ready; prepared = null;
    const { id, response } = await navigator.credentials.get({ publicKey: { challenge: digest, rpId: state.rpId, userVerification: 'required', timeout: 60_000, allowCredentials: state.faces.map(face => ({ type: 'public-key', id: bytes(face), transports: ['internal'] })) } });
    cert.face = { id, data: b64u(response.authenticatorData), client: b64u(response.clientDataJSON) }; cert.signature = b64u(response.signature);
    await enter(cert); known(id); mine = { pair, cert, opened: Date.now() };
  };
  const byPassword = async password => {
    const { pair, cert } = await draft('password'), { salt, iterations } = state.password;
    const long = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt: bytes(salt), iterations }, await crypto.subtle.importKey('raw', encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']), 384);
    const d = number(long) % (N - 1n) + 1n, [x, y] = point(d), key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: wide(d), x: wide(x), y: wide(y) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    cert.signature = await signed({ privateKey: key }, certText(cert));
    await enter(cert); mine = { pair, cert, opened: Date.now() };
  };
  const addFace = async () => {
    const made = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: state.rpId, name: 'My desktop' }, user: { id: encode('owner'), name: 'Owner', displayName: 'Owner' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], attestation: 'none', timeout: 60_000, authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' }, excludeCredentials: [] } });
    const face = { id: made.id, publicKey: b64u(made.response.getPublicKey()), name: /iPhone|iPad|Mac|Android|Windows/.exec(navigator.userAgent)?.[0] ?? 'Device', at: Date.now() + ahead };
    await post('add-face', { cert: mine.cert, face, signature: await signed(mine.pair, faceText(face)) }); state.faces.push(face.id); known(face.id);
  };

  // ---- what it looks like ----
  const svg = (inside, size) => `<svg viewBox="0 0 48 48" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inside}</svg>`;
  const FACE = svg('<path d="M5 14V9a4 4 0 0 1 4-4h5M34 5h5a4 4 0 0 1 4 4v5M43 34v5a4 4 0 0 1-4 4h-5M14 43H9a4 4 0 0 1-4-4v-5M16 18v4M32 18v4M25 18v8h-3M17 31c4 4 10 4 14 0"/>', 48);
  const KEY = svg('<circle cx="16" cy="32" r="8"/><path d="m22 26 17-17M33 15l5 5M28 20l4 4"/>', 24), GO = svg('<path d="M10 24h28M27 13l11 11-11 11"/>', 22), SHIELD = svg('<path d="M24 5 8 11v11c0 10 7 17 16 21 9-4 16-11 16-21V11zM17 24l5 5 9-10"/>', 34);
  const build = small => {
    const dialog = document.createElement('dialog'); dialog.id = 'owner-lock'; dialog.dataset.look = state?.look ?? document.documentElement.dataset.look ?? 'desktop'; if (small) dialog.className = 'small'; dialog.setAttribute('aria-label', small ? 'Confirm that it is you' : 'Locked');
    dialog.innerHTML = `<div class="ol-box">${small ? `<div class="ol-shield">${SHIELD}</div><p class="ol-name">Confirm it’s you</p>` : `${state?.icon ? '<img class="ol-icon" alt="" width="72" height="72">' : ''}<p class="ol-name"></p>`}
      <div class="ol-main"><button type="button" class="ol-face" aria-label="Unlock with Face ID" hidden>${FACE}</button>
      <form class="ol-form" hidden><input class="ol-user" type="text" name="username" autocomplete="username" value="owner" tabindex="-1" aria-hidden="true" readonly><input class="ol-word" type="password" name="password" autocomplete="current-password" aria-label="Password" placeholder="Password" enterkeyhint="go" spellcheck="false" autocapitalize="off"><button type="submit" class="ol-go" aria-label="Unlock">${GO}</button></form></div>
      <p class="ol-say" role="status"></p><button type="button" class="ol-other"></button></div>`;
    if (!small) { dialog.querySelector('.ol-name').textContent = state?.name ?? ''; const icon = dialog.querySelector('.ol-icon'); if (icon) icon.src = state.icon; }
    return dialog;
  };

  /** Shows the lock and resolves once it is open. `small`: a window over the page that can be closed, for a yes on a PC. */
  const show = small => {
    if (screen) return screen.done;
    const dialog = build(small), $ = name => dialog.querySelector(`.ol-${name}`), say = (text, bad = false) => { $('say').textContent = text; $('say').classList.toggle('bad', bad); };
    let open, refuse, busy = false, timer; const done = new Promise((yes, no) => { open = yes; refuse = no; }); done.catch(() => {});
    const close = () => { clearInterval(timer); dialog.close(); dialog.remove(); screen = null; };
    const finish = () => { close(); open(); };
    const mode = name => {
      dialog.dataset.mode = name; $('face').hidden = name === 'password'; $('form').hidden = name !== 'password'; $('face').setAttribute('aria-label', name === 'offer' ? 'Use Face ID from now on' : 'Unlock with Face ID');
      const other = $('other'); other.hidden = (small && !faceHere()) || (name === 'password' && (!canScan() || !state.faces.length)); other.classList.toggle('word', name === 'offer'); other.innerHTML = name === 'password' ? FACE.replaceAll('"48"', '"26"').replace('viewBox="0 0 26 26"', 'viewBox="0 0 48 48"') : name === 'offer' ? 'Not now' : KEY; other.setAttribute('aria-label', name === 'password' ? 'Use Face ID' : name === 'offer' ? 'Not now' : 'Use the password');
      if (name === 'offer') say('Use Face ID from now on?'); else say(small ? 'Counts in this tab for 10 minutes' : '');
      (name === 'password' ? $('word') : $('face')).focus({ preventScroll: true });
    };
    const pause = wait => { const until = Date.now() + wait; clearInterval(timer); $('word').disabled = true; const tick = () => { const left = Math.ceil((until - Date.now()) / 1000); if (left <= 0) { clearInterval(timer); $('word').disabled = false; say(''); $('word').focus({ preventScroll: true }); } else say(`Too many tries. Again in ${left} s`, true); }; tick(); timer = setInterval(tick, 500); };
    const act = async (work, self) => { if (busy) return; busy = true; dialog.setAttribute('aria-busy', 'true'); try { await work(); } catch (problem) { if (problem.wait > 0) pause(problem.wait); else if (problem.message === 'wrong password') { say('Wrong password', true); $('word').select(); } else if (problem.name === 'NotAllowedError' || problem.name === 'AbortError') say(self ? '' : 'Not recognized. Try again', !self); else if (problem.message === 'too old') say('Try again', true); else say(problem instanceof TypeError ? 'No connection' : 'That did not work. Try again', true); prepared = null; if (canScan() && state.faces.length) prepare().catch(() => {}); } finally { busy = false; dialog.removeAttribute('aria-busy'); } };
    const look = self => act(async () => { let ready = prepared && await prepared; if (!ready || ready.until < Date.now()) { prepared = null; ready = await prepare(); } await scan(ready); finish(); }, self);
    $('face').onclick = () => dialog.dataset.mode === 'offer' ? act(async () => { await addFace(); finish(); }) : look(false);
    $('other').onclick = () => { if (busy) return; if (dialog.dataset.mode === 'offer') finish(); else mode(dialog.dataset.mode === 'password' ? 'face' : 'password'); };
    $('form').onsubmit = event => { event.preventDefault(); const word = $('word').value; if (!word || $('word').disabled) return; act(async () => { say(''); await byPassword(word); $('word').value = ''; if (!state.free && state.adds !== false && canScan() && !known()) mode('offer'); else finish(); }); };
    dialog.oncancel = event => { event.preventDefault(); if (small && !busy) { close(); refuse(Object.assign(new Error('Not confirmed.'), { name: 'NotConfirmed' })); } };
    dialog.addEventListener('keydown', event => { if (event.key === 'Tab') dialog.dataset.keys = ''; });      // the ring around a button is for people who use the keyboard
    if (small) dialog.onclick = event => { if (event.target === dialog) dialog.oncancel(event); };
    screen = { done, small }; document.documentElement.append(dialog); dialog.showModal();
    const start = () => { if (!window.isSecureContext || !crypto.subtle) {
        // The always-on computer's plain address leads on to its own secure one by itself, so that one link is enough: power button, lock, page.
        if (state.goOn && location.protocol === 'http:') { location.replace(state.secure + location.pathname + location.search + location.hash); return; }
        mode('face'); $('face').hidden = true; $('other').hidden = !state.secure; $('other').classList.add('word', 'main'); $('other').textContent = 'Open the secure page'; $('other').onclick = () => { location.href = state.secure + location.pathname + location.search + location.hash; }; say('This address cannot use Face ID'); return; }
      if (!state.password && !state.faces.length) { mode('password'); $('form').hidden = true; say('Not set up yet', true); return; } const face = (!small || faceHere()) && canScan() && state.faces.length > 0; mode(face ? 'face' : 'password'); if (face) { prepare().catch(() => {}); if (known() && document.visibilityState === 'visible') look(true); } };
    const connect = () => load().then(() => { if (!small && !page && state.icon && !$('icon')) $('name').textContent = state.name; start(); }).catch(() => { say('No connection', true); setTimeout(() => { if (screen?.done === done) connect(); }, 2000); });
    if (state) start(); else connect();
    screen.again = () => { if (dialog.dataset.mode === 'face' && !busy) look(true); };
    return done;
  };

  // ---- the PC is off ----
  /** This page came through the always-on computer, which stays when the PC goes. Then it has something better to show than a lock that cannot open: the button that switches the PC on. */
  const away = async () => { if (!screen || screen.small || document.visibilityState === 'hidden' || (state && !state.relay)) return; try { const answer = await realFetch('/power/status', { cache: 'no-store', signal: AbortSignal.timeout(4000) }); if (answer.ok && (await answer.json()).ready === false) location.replace('/'); } catch {} };
  setInterval(away, 3000);

  // ---- when it locks ----
  const release = () => { locked = false; tapped = Date.now(); const all = waiting; waiting = []; for (const go of all) go(); };
  const lock = left => { if (locked || !state || free()) return; locked = true; mine = null; if (left) navigator.sendBeacon('/__lock/leave', new Blob([JSON.stringify({ visit: here })], { type: 'application/json' })); show(false).then(release); };
  const idle = () => Date.now() - tapped;
  const beat = () => { if (!locked && state && !free()) post('beat', { idle: idle() }).catch(problem => { if (problem.locked) lock(); }); };
  for (const name of ['pointerdown', 'keydown']) addEventListener(name, () => { if (!locked) tapped = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { away(); if (!state) return; if (free()) { if (!state.free && document.visibilityState === 'hidden') mine = null; return; } if (document.visibilityState === 'hidden') lock(true); else if (locked) screen?.again?.(); });
  addEventListener('pageshow', event => { if (event.persisted && state && !free() && !locked) lock(); });
  setInterval(() => { if (!state) return; if (mine && (idle() > state.idle || Date.now() - mine.opened > state.longest)) mine = null; if (!free() && !locked && idle() > state.idle) lock(); }, 1000);
  setInterval(beat, 20_000);

  // While it is locked, what the page wants to load waits instead of failing. What the door refuses is asked again.
  if (!page) window.fetch = async (input, options) => {
    if (locked) await new Promise(go => waiting.push(go));
    const again = input instanceof Request ? input.clone() : input, answer = await realFetch(input, options);
    if (answer.status !== 401 || answer.headers.get('x-owner-lock') !== 'locked') return answer;
    lock(); if (locked) await new Promise(go => waiting.push(go));
    return realFetch(again, options);
  };

  // From the lock page to the page itself: the key goes along once, through the browser's own store, which keeps it unreadable.
  const store = (mode, work) => new Promise((done, failed) => { const open = indexedDB.open('owner-lock', 1); open.onupgradeneeded = () => open.result.createObjectStore('once'); open.onerror = () => failed(open.error); open.onsuccess = () => { const db = open.result, deal = db.transaction('once', mode), result = work(deal.objectStore('once')); deal.oncomplete = () => { db.close(); done(result?.result); }; deal.onerror = deal.onabort = () => { db.close(); failed(deal.error); }; }; });
  const handOver = () => store('readwrite', box => box.put({ ...mine, until: Date.now() + 15_000 }, 'mine'));
  const takeOver = async () => { const found = await store('readwrite', box => { const got = box.get('mine'); box.delete('mine'); return got; }); if (found && found.until > Date.now()) mine = { pair: found.pair, cert: found.cert, opened: found.opened }; };

  const ready = page ? load().catch(() => null).then(() => show(false)).then(async () => { try { await handOver(); } catch {} location.reload(); return new Promise(() => {}); })
    : load().then(async () => { if (free()) return; if (state.open) { try { await takeOver(); } catch {} } else lock(); }).catch(() => {});

  // ---- questions in cards that know nothing of this lock: DSH's own and OpenCode's own ----
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', CODE = /\(([A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4})\)/, YES = /^\s*(allow|approve|yes)\b/i;
  const codeOf = async (request, text) => { const c = [...new Uint8Array(await sha256(encode(`${request}\n${text}`)))].slice(0, 8).map(byte => LETTERS[byte % 32]).join(''); return `${c.slice(0, 4)}-${c.slice(4)}`; };
  /** What is open, without anything whose code does not belong to its text. */
  const questions = async () => { const answer = await window.fetch('/__lock/questions', { cache: 'no-store' }), { questions: all = [] } = await answer.json(), sure = []; for (const q of all) if (await codeOf(q.request, q.text) === q.code) sure.push(q); return sure; };
  // Letters that are written from right to left take the signs between them along, so a path could seem to lead elsewhere.
  const BACKWARDS = /([\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]+)/u;
  const PARTS = new RegExp(`(⟨[^⟩]*⟩)|${BACKWARDS.source}`, 'u');
  /** Fills an element with a text whose parts stand in their real order, from left to right. What was hidden stands out. */
  const write = (element, text) => {
    element.dir = 'ltr';
    // Between the ordinary parts stand two each: a named character or nothing, and letters from right to left or nothing.
    element.replaceChildren(...text.split(PARTS).flatMap((part, i) => {
      if (!part) return [];
      const piece = i % 3 === 0 ? document.createTextNode(part) : document.createElement(i % 3 === 1 ? 'mark' : 'bdi');
      if (i % 3 !== 0) piece.textContent = part;
      return [piece];
    }));
  };
  const flat = text => text.replace(/\s+/g, ''), covers = (shown, text) => { const all = flat(shown); return text.split('\n').map(flat).every(line => all.includes(line)); };
  const send = async (name, body) => { const answer = await window.fetch(`/__lock/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!answer.ok) throw new Error((await answer.json().catch(() => ({}))).error ?? 'That did not work.'); };
  const cardOf = element => { for (let box = element, i = 0; box && box !== document.body && i < 12; box = box.parentElement, i++) { const code = CODE.exec(box.textContent ?? '')?.[1]; if (code) return { box, code }; } return null; };
  const passed = new WeakSet(), busy = new Set();
  const confirmCard = async (code, button) => {
    if (busy.has(code)) return; busy.add(code);
    try { const question = (await questions()).find(q => q.code === code); if (question && (BACKWARDS.test(question.text) || !covers(cardOf(button)?.box.textContent ?? '', question.text))) { location.assign('/__lock/confirm'); return; }     // the card does not show what would run, or not in its real order: this page does
      if (question) await send('proof', { proof: await window.ownerLock.approve({ request: question.request, text: question.text }) }); passed.add(button); button.click(); }
    catch (problem) { if (problem.name !== 'NotConfirmed') console.warn('owner lock:', problem.message); } finally { busy.delete(code); }
  };
  const isYes = button => YES.test(button.textContent ?? '') || YES.test(button.getAttribute('aria-label') ?? '');
  addEventListener('click', event => { const button = event.target?.closest?.('button'); if (!button || !event.isTrusted && !passed.has(button)) return; if (passed.has(button)) { passed.delete(button); return; } if (!isYes(button)) return; const card = cardOf(button); if (!card) return; event.preventDefault(); event.stopImmediatePropagation(); confirmCard(card.code, button); }, true);
  // DSH's card also takes Enter for a yes.
  addEventListener('keydown', event => { if (event.key !== 'Enter' || event.isComposing || event.target?.closest?.('button,a,input,textarea,select,[contenteditable]')) return; const box = event.target?.closest?.('[data-approval-key]'), code = box && CODE.exec(box.textContent)?.[1], button = code && [...box.querySelectorAll('button')].find(isYes); if (!button) return; event.preventDefault(); event.stopImmediatePropagation(); confirmCard(code, button); }, true);

  window.ownerLock = {
    ready, questions, write, answer: async (question, yes) => yes ? send('proof', { proof: await window.ownerLock.approve({ request: question.request, text: question.text }) }) : send('deny', { request: question.request }),
    /**
     * The owner's yes to exactly this text. Asks for Face ID or the password if that was too long ago.
     * device: whose question it is, from somebody who knows, never from the device that asks.
     * shown: what the person saw. If that does not hold every line of the text, nothing is signed.
     */
    async approve({ request, text, device, shown }) {
      if (shown !== undefined && !covers(shown, text)) throw new Error('This shows something else than what would be allowed.');
      await ready; if (locked) await new Promise(go => waiting.push(go));
      // Signed out everywhere, or a new password: what this page has proved before that no longer counts.
      if (mine) { await load().catch(() => {}); if (mine && mine.cert.at < state.since) mine = null; }
      if (!mine) { await load(); if (free()) await show(true); else { locked = true; await show(false); release(); } }
      const allow = { for: device ?? state.device, request, hash: b64u(await sha256(encode(text))), at: Date.now() + ahead }, { pair, cert } = mine; tapped = Date.now();
      return { cert, allow, signature: await signed(pair, allowText(allow)) };
    },
    /** For a page that wants to show whether the next yes will ask. */
    get confirmed() { return Boolean(mine); },
  };
})();
