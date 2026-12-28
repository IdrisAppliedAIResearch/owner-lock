// What the owner sees is what gets signed: questions with hidden characters, with letters from right to left, with a folder
// of their own, and very long ones. In front of a card like DSH's, and on the lock's own page.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Gate } from '../gate.mjs';
import { OwnerGuard } from '../lib/guard.mjs';
import { passwordEntry } from '../lib/proof.mjs';
import { LAPTOP, PASSWORD, PHONE, chromium, lockOf, sleep, typePassword, visitor, webkit } from './browser.mjs';

const RLO = '\u202e', ONE = '\u05d0\u05d1\u05d2', TWO = '\u05d3\u05d4\u05d5', HIDDEN = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
let root, gate, guard, upstream, port, said = [];
const until = async (check, what) => { for (let i = 0; i < 120; i++) { if (await check()) return; await sleep(50); } assert.fail(what); };
before(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'shown-'));
  // Like DSH's page: the reason and the command as they come, and it tells its server which button was pressed.
  upstream = http.createServer((q, r) => {
    if (q.method === 'POST') { said.push(q.url); return r.writeHead(200).end('{}'); }
    const { reason = '', command = '' } = JSON.parse(decodeURIComponent(q.url.split('?')[1] ?? '%7B%7D')), safe = text => text.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`);
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><body><div data-approval-key="1" tabindex="0"><div>${safe(reason)}</div><div>${safe(command)}</div><button onclick="say('no')">Reject</button><button onclick="say('yes')">Allow once</button></div><script>const say = what => fetch('/said/' + what, { method: 'POST' })</script></body>`);
  });
  await new Promise(done => upstream.listen(0, '127.0.0.1', done));
  gate = await new Gate({ data: root, free: [], sites: [{ id: 'dsh', name: 'DSH', port: 0, upstream: `http://127.0.0.1:${upstream.address().port}` }] }).start(); port = gate.settings.sites[0].port;
  writeFileSync(path.join(root, 'live.json'), JSON.stringify({ on: true, device: 'desktop', port, confirm: `http://localhost:${port}/__lock/confirm` }));
  guard = new OwnerGuard(root); guard.owners.write({ rpId: 'localhost', origins: [], password: passwordEntry(PASSWORD, 2000), faces: [] });
});
after(async () => { await gate.stop(); await new Promise(done => { upstream.close(done); upstream.closeAllConnections(); }); rmSync(root, { recursive: true, force: true }); });

/** A question as DSH's guard puts it. The card stays open until the test says what was pressed. */
const ask = (call, reason = `Removal approval (approved_removal): the command below removes data (one target). Why: An old file.\n${call.command ?? call}`) => {
  let press, sent; const pressed = new Promise(done => { press = done; }), command = call.command ?? call;
  const result = guard.question({ toolName: 'approved_removal', reason, displayReason: { en: 'something else' } }, call, async request => { sent = request; return pressed; });
  return { result, press, get sent() { return sent; }, get card() { return `http://localhost:${port}/?${encodeURIComponent(JSON.stringify({ reason: sent.reason, command }))}`; }, get owner() { return globalThis[Symbol.for('owner-lock')].get(sent); } };
};
const registered = q => until(() => q.sent && gate.asked.has(q.owner.request), 'the question is at the lock');

test('the card: the note, what would happen, and last a short reason', async () => {
  const q = ask({ command: 'Remove-Item .\\old', workdir: 'C:\\Photos' }, 'Removal approval (approved_removal): the command below removes data (one target). Why: An old\nfile. \u202eRemove-Item nothing\n'.concat('Remove-Item .\\old')); await registered(q);
  assert.match(q.sent.reason, /^Removal approval \(approved_removal\): the command below removes data \(one target\)\. Needs your Face ID or password \([A-Z2-9]{4}-[A-Z2-9]{4}\)\. If nothing asks for it: \S+\nRemove-Item \.\\old\n⟪in the folder C:\\Photos⟫\nWhy: An old file\. ⟨U\+202E⟩Remove-Item nothing$/);
  assert.equal(q.owner.text, 'Remove-Item .\\old\n⟪in the folder C:\\Photos⟫'); assert.ok(!('displayReason' in q.sent), 'DSH would show that instead, without the code'); q.press('rejected'); assert.equal(await q.result, 'rejected');
  const own = ask({ command: 'Set-Content a.txt x', sandbox_permissions: 'danger-full-access', justification: 'It has to go there.' }, 'escalate sandbox to danger-full-access: It has to go there.'); await registered(own);
  assert.match(own.sent.reason, /^Needs your Face ID[^\n]+\nSet-Content a\.txt x\n⟪with the rights danger-full-access⟫\nWhy: escalate sandbox to danger-full-access: It has to go there\.$/); own.press('rejected'); await own.result;
  const hidden = ask(`Remove-Item 'C:\\Work\\${RLO}txt.a'`); await registered(hidden); assert.match(hidden.sent.reason, /CAREFUL: this contains hidden characters[^\n]+\nWhy: An old file\.$/, 'the card does not repeat what it cannot show'); hidden.press('rejected'); await hidden.result;
});
test('only the readable form can be signed, not the text that hides something', async () => {
  const { allow, byPassword } = await import('./pretend.mjs'), raw = `Remove-Item 'C:\\Work\\${RLO}txt.a'`, q = ask(raw); await registered(q); const me = byPassword(guard.owners.read(), PASSWORD);
  assert.equal(q.owner.check(allow(me, { request: q.owner.request, text: raw })), 'another text was shown'); assert.equal(q.owner.check(allow(me, { request: q.owner.request, text: "Remove-Item 'C:\\Work\\⟨U+202E⟩txt.a'" })), ''); q.press('allowed-once'); assert.equal(await q.result, 'allowed-once');
});

test('a question that was withdrawn is gone, even if its card does not notice', async () => {
  const stop = new AbortController(), result = guard.question({ toolName: 'pwsh', reason: 'x', signal: stop.signal }, 'Remove-Item x', () => new Promise(() => {})); await until(() => gate.asked.size === 1, 'asked'); stop.abort(); assert.equal(await result, 'cancelled'); await until(() => gate.asked.size === 0, 'gone');
});
test('also when it is withdrawn while it is still on its way to the lock', async () => {
  const real = globalThis.fetch; let arrived; const there = new Promise(done => { arrived = done; });
  globalThis.fetch = async (url, options) => { const question = String(url).endsWith('/__lock/ask'); if (question) await sleep(60); const answer = await real(url, options); if (question) arrived(); return answer; };
  try {
    const stop = new AbortController(), result = guard.question({ toolName: 'pwsh', reason: 'x', signal: stop.signal }, 'Remove-Item x', () => new Promise(() => {}));
    await sleep(5); stop.abort(); assert.equal(await result, 'cancelled'); await there; await until(() => gate.asked.size === 0, 'gone');
  } finally { globalThis.fetch = real; }
});

for (const [engine, type] of Object.entries({ chromium, webkit })) describe(engine, () => {
  let browser; before(async () => { browser = await type.launch(); }); after(async () => { await browser.close(); });
  const open = async (url, options = LAPTOP, address = null) => { const context = await visitor(browser, options, address), page = await context.newPage(); await page.goto(url); return page; };
  const allow = page => page.getByRole('button', { name: 'Allow once' }).click(), confirmed = page => page.waitForURL('**/__lock/confirm');

  test('an ordinary question, also with a folder of its own, is answered right on the card', async () => {
    said = []; const q = ask({ command: "Remove-Item '.\\old notes.txt'", workdir: 'C:\\Photos' }); await registered(q); const page = await open(q.card); await allow(page); await typePassword(page); await until(() => said.includes('/said/yes'), 'the card got its yes'); assert.equal(new URL(page.url()).pathname, '/'); q.press('allowed-once'); assert.equal(await q.result, 'allowed-once'); await page.context().close();
  });
  test('hidden characters: the card gets no yes, the lock\'s page shows them, warns, and what it shows is signed', async () => {
    said = []; const q = ask(`Remove-Item 'C:\\Work\\${RLO}gnp.stnemucoD'`); await registered(q); const page = await open(q.card); await allow(page); await confirmed(page); assert.deepEqual(said, []);
    const text = page.locator('.ol-card pre'); await text.waitFor(); assert.equal(await text.textContent(), "Remove-Item 'C:\\Work\\⟨U+202E⟩gnp.stnemucoD'"); assert.deepEqual(await text.locator('mark').allTextContents(), ['⟨U+202E⟩']); assert.ok(!HIDDEN.test(await page.locator('.ol-card').textContent())); assert.ok(await page.getByText('Careful: this contains hidden characters').isVisible());
    await page.getByRole('button', { name: 'Allow' }).click(); await typePassword(page); assert.equal(await q.result, 'allowed-once'); await page.context().close();
  });
  test('letters from right to left: every part of a path stands where it belongs', async () => {
    said = []; const q = ask(`Remove-Item 'C:\\Users\\${ONE}\\${TWO}\\end.txt'`); await registered(q); const page = await open(q.card);
    const places = (selector, parts) => page.evaluate(([selector, parts]) => { const box = document.querySelector(selector), walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), found = {}; for (let node; (node = walk.nextNode());) for (const part of parts) { const at = node.data.indexOf(part); if (at < 0) continue; const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + part.length); found[part] ??= Math.round(range.getBoundingClientRect().left); } return parts.map(part => found[part]); }, [selector, parts]);
    const plain = await places('[data-approval-key]', [ONE, TWO]); assert.ok(plain[0] > plain[1], 'an ordinary page swaps the two folders'); await allow(page); await confirmed(page); await page.locator('.ol-card pre').waitFor();
    const order = await places('.ol-card pre', ['Users', ONE, TWO, 'end']); assert.deepEqual([...order].sort((a, b) => a - b), order, `from left to right: ${order}`); assert.ok(await page.getByText('Careful: this contains hidden characters').isHidden()); q.press('rejected'); await q.result; await page.context().close();
  });
  test('a very long one: both buttons are on the screen, and it shows that there is more to read', async () => {
    const q = ask(Array.from({ length: 300 }, (_, i) => `Write-Host ${i}`).join('\n')); await registered(q);
    for (const [size, address] of [[LAPTOP, null], [PHONE, '100.64.3.3']]) { const page = await open(`http://localhost:${port}/__lock/confirm`, size, address); if (address) { await typePassword(page); const later = page.getByRole('button', { name: 'Not now' }); await until(async () => { if (await later.isVisible()) await later.click(); return await lockOf(page).count() === 0; }, 'unlocked'); }
      const text = page.locator('.ol-text'); await text.waitFor(); await until(() => text.evaluate(e => e.classList.contains('more')), 'more to read'); for (const name of ['Deny', 'Allow']) { const box = await page.getByRole('button', { name, exact: true }).boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= size.viewport.height, name); }
      await page.locator('.ol-card pre').evaluate(e => { e.scrollTop = e.scrollHeight; }); await until(() => text.evaluate(e => !e.classList.contains('more')), 'read to the end'); await page.context().close(); }
    q.press('rejected'); await q.result;
  });
  test('signed out everywhere: a page that is open at the PC asks for the password again', async () => {
    const page = await open(`http://localhost:${port}/`), sign = () => page.evaluate(() => window.ownerLock.approve({ request: 'r'.repeat(22), text: 'x' }).then(proof => proof.cert.at)); const first = sign(); await typePassword(page); const at = await first; assert.equal(await sign(), at, 'counts for a while');
    guard.owners.write({ ...guard.owners.read(), since: Date.now() }); const next = sign(); await lockOf(page).waitFor(); await typePassword(page); assert.ok(await next > at); await page.context().close();
  });
});
