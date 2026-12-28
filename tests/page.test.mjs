import { after, before, describe, test } from 'node:test'; import assert from 'node:assert/strict'; import { passwordEntry } from '../lib/proof.mjs'; import http from 'node:http';
import { LAPTOP, PASSWORD, PHONE, bubble, chromium, door, faceId, lockOf, show, sleep, typePassword, visitor, webkit } from './browser.mjs';
const expect = async (look, what, ms = 8000) => { const until = Date.now() + ms; let last; while (Date.now() < until) { try { last = await look(); if (last) return last; } catch (e) { last = e.message; } await sleep(50); } assert.fail(`${what} (last: ${String(last).slice(0, 200)})`); };
const practiceNumber = page => page.evaluate(() => Number(/Practice (\d+) of/.exec(document.querySelector('section[aria-label*="needs your permission"]')?.textContent ?? '')?.[1] ?? 0));
const press = async (page, name) => { const n = await expect(() => practiceNumber(page), 'a question'); await sleep(550); await bubble(page).getByRole('button', { name }).click(); return n; };
const unlocks = d => { let n = 0; const post = d.gate.json.bind(d.gate); d.gate.json = (r, status, value, headers) => { if (headers?.['set-cookie'] || (status === 200 && value.ok && r.req.url === '/__lock/unlock' && !headers)) n++; post(r, status, value, headers); }; return () => n; };
const engines = { chromium, webkit };

for (const [engine, type] of Object.entries(engines)) describe(engine, () => {
  let browser, d; before(async () => { browser = await type.launch(); d = await door(); }); after(async () => { await browser.close(); await d.stop(); });

  test('a phone sees nothing but the lock, and the password opens it', async () => {
    const context = await visitor(browser), page = await context.newPage(), problems = []; page.on('pageerror', e => problems.push(e.message));
    const first = await page.goto(`${d.desktop}/#task=7`); assert.equal(first.status(), 401); await expect(() => page.locator('#owner-lock .ol-word').isVisible(), 'the password field'); assert.ok(!(await page.content()).includes('The page'));
    assert.deepEqual(await page.evaluate(async () => { const r = await fetch('/api/status'); return [r.status, (await r.text()).includes('secret')]; }), [401, false]);
    await typePassword(page, 'wrong'); await expect(async () => (await page.locator('.ol-say').textContent()) === 'Wrong password', 'it says so'); await typePassword(page);
    if (engine === 'chromium') await page.locator('.ol-other', { hasText: 'Not now' }).click();
    await expect(() => page.getByText('The page').isVisible(), 'the page behind the lock'); assert.equal(await lockOf(page).count(), 0); assert.ok(page.url().endsWith('/#task=7'), 'the link still leads to the same place');
    assert.equal(await page.evaluate(async () => (await (await fetch('/api/status')).json()).secret), 'only for the owner'); assert.deepEqual(problems, []); await context.close();
  });

  test('leaving the app locks it, on the server too; coming back asks again, in place', async () => {
    const context = await visitor(browser), page = await context.newPage(); await page.goto(d.desktop); await typePassword(page); if (engine === 'chromium') await page.locator('.ol-other.word').click(); await expect(() => page.getByText('The page').isVisible(), 'open');
    await page.evaluate(() => { document.querySelector('h1').textContent = 'Half-written text'; }); await show(page, false); await expect(() => lockOf(page).isVisible(), 'locked at once');
    const cookie = (await context.cookies()).map(c => `${c.name}=${c.value}`).join('; '); await sleep(300); const ask = () => fetch(`${d.desktop.replace('localhost', '127.0.0.1')}/api/status`, { headers: { cookie, 'x-forwarded-for': '100.64.1.1' } }).then(r => r.status); assert.equal(await ask(), 401, 'the old sign-in is worth nothing any more'); await show(page, true);
    let late = page.evaluate(() => fetch('/api/status').then(r => r.json())); await sleep(200); await typePassword(page); if (engine === 'chromium') await page.locator('.ol-other.word').click(); await expect(async () => await lockOf(page).count() === 0, 'open again'); assert.ok(await page.getByText('Half-written text').isVisible(), 'nothing was lost'); assert.equal((await late).secret, 'only for the owner', 'what the page asked meanwhile has waited'); await context.close();
  });

  test('in front of a page with strong styles of its own the lock looks exactly like the lock page', async () => {
    const context = await visitor(browser), page = await context.newPage(); await page.goto(d.desktop); await sleep(400); const alone = await page.screenshot({ caret: 'hide' }); await typePassword(page); if (engine === 'chromium') await page.locator('.ol-other.word').click(); await expect(() => page.getByText('The page').isVisible(), 'open'); await show(page, false); await expect(() => lockOf(page).isVisible(), 'locked'); await sleep(400); const over = await page.screenshot({ caret: 'hide' }); if (process.env.SHOTS) { const { writeFileSync } = await import('node:fs'); writeFileSync(`${process.env.SHOTS}/${engine}-alone.png`, alone); writeFileSync(`${process.env.SHOTS}/${engine}-over.png`, over); } assert.ok(alone.equals(over), 'not the same picture'); await context.close();
  });

  test('ten minutes without a tap lock it, on the page and on the server', async () => {
    const context = await visitor(browser), page = await context.newPage(); await page.clock.install(); await page.goto(d.desktop); await page.clock.runFor(1000); await typePassword(page); if (engine === 'chromium') await page.locator('.ol-other.word').click(); await expect(async () => { await page.clock.runFor(100); return page.getByText('The page').isVisible(); }, 'open');
    await page.mouse.click(5, 5); await page.clock.fastForward('09:30'); await page.clock.runFor(1500); assert.equal(await lockOf(page).count(), 0, 'nine and a half minutes are fine'); await page.clock.fastForward('00:40'); await page.clock.runFor(1500); await expect(() => lockOf(page).isVisible(), 'locked'); await context.close();
    const other = await visitor(browser), second = await other.newPage(); await second.goto(d.desktop); await typePassword(second); if (engine === 'chromium') await second.locator('.ol-other.word').click(); await expect(() => second.getByText('The page').isVisible(), 'open'); const cookie = (await other.cookies()).map(c => `${c.name}=${c.value}`).join('; '), ask = () => fetch(`${d.desktop.replace('localhost', '127.0.0.1')}/api/status`, { headers: { cookie, 'x-forwarded-for': '100.64.1.1' } }).then(r => r.status); assert.equal(await ask(), 200); d.clock.shift = 11 * 60_000; assert.equal(await ask(), 401); d.clock.shift = 0; await other.close();
  });

  test('at the laptop: pages open as before, Allow asks once for the password, then ten clicks', async () => {
    const context = await visitor(browser, LAPTOP, null), page = await context.newPage(), problems = [], asked = unlocks(d); page.on('pageerror', e => problems.push(e.message)); await context.setExtraHTTPHeaders({ 'x-practice-room': `laptop-${engine}` }); await page.goto(`${d.chat}/`); assert.equal(await lockOf(page).count(), 0, 'no lock');
    await press(page, 'Allow'); await expect(() => page.locator('#owner-lock.small').isVisible(), 'the small window'); await page.keyboard.press('Escape'); await expect(() => bubble(page).getByText('Not confirmed.').isVisible(), 'the card says that it was not confirmed'); assert.equal(await practiceNumber(page), 1, 'the question stays');
    await press(page, 'Allow'); await typePassword(page, 'not it'); await expect(async () => (await page.locator('.ol-say').textContent()) === 'Wrong password', 'wrong'); await typePassword(page); await expect(async () => await practiceNumber(page) === 2, 'the second question');
    for (let i = 2; i <= 10; i++) { assert.equal(await press(page, i === 5 ? 'Deny' : 'Allow'), i); await expect(async () => await practiceNumber(page) !== i, `after ${i}`); assert.equal(await lockOf(page).count(), 0); }
    await expect(() => page.getByText('9 allowed, 1 denied').first().isVisible(), 'the end'); assert.equal(asked(), 1, 'the password was used once'); assert.deepEqual(problems, []); await context.close();
  });

  test('in the very long question both buttons are on the screen', async () => { for (const [name, size] of [['phone', PHONE], ['laptop', LAPTOP]]) { const context = await visitor(browser, size, null), page = await context.newPage(); await context.setExtraHTTPHeaders({ 'x-practice-room': `long-${engine}-${name}` }); await page.goto(`${d.chat}/`); await press(page, 'Deny'); await expect(async () => await practiceNumber(page) === 2, 'two'); await press(page, 'Deny'); await expect(async () => await practiceNumber(page) === 3, 'three'); await sleep(300); for (const button of ['Allow', 'Deny']) { const box = await bubble(page).getByRole('button', { name: button }).boundingBox(); assert.ok(box.y > 0 && box.y + box.height <= size.viewport.height, `${name}: ${button}`); } await context.close(); } });
});

describe('Face ID (played by Chromium)', () => {
  let browser, d; before(async () => { browser = await chromium.launch(); d = await door(); }); after(async () => { await browser.close(); await d.stop(); });
  test('set up once; then one look opens the chat, and ten questions need ten taps and no other look', async () => {
    const context = await visitor(browser), page = await context.newPage(), face = await faceId(page), problems = [], asked = unlocks(d); page.on('pageerror', e => problems.push(e.message));
    await page.goto(`${d.chat}/group/?chat=practice`); await typePassword(page); await page.getByRole('button', { name: 'Use Face ID from now on' }).click(); await expect(() => bubble(page).isVisible(), 'the first question'); assert.equal(d.owners.read().faces.length, 1); assert.equal(await face.stored(), 1);
    await page.reload(); await page.getByText('Practice: ten questions').first().click(); await expect(() => bubble(page).isVisible(), 'a reload within the visit stays open'); await show(page, false); await expect(() => lockOf(page).isVisible(), 'left'); const before = asked(); await sleep(200); await show(page, true); await expect(async () => await lockOf(page).count() === 0, 'one look, by itself'); assert.equal(asked() - before, 1);
    const looks = asked(); for (let i = 1; i <= 10; i++) { assert.equal(await press(page, 'Allow'), i); await expect(async () => await practiceNumber(page) !== i, `after ${i}`); assert.equal(await lockOf(page).count(), 0, `no lock at ${i}`); } await expect(() => page.getByText('10 allowed, 0 denied').filter({ visible: true }).first().isVisible(), 'the end'); assert.ok(await page.getByText('with Face ID').filter({ visible: true }).first().isVisible()); assert.equal(asked(), looks, 'no other look'); assert.deepEqual(problems, []);
    await page.goto(`${d.chat}/group/?chat=practice`); await sleep(5000); await context.close();
  });
  test('after a new password the phone is offered Face ID again; until then its old one opens by itself', async () => {
    const context = await visitor(browser), page = await context.newPage(), d = await door(); await faceId(page);
    const opened = () => expect(async () => await page.getByText('The page').isVisible() && await lockOf(page).count() === 0, 'open'), offer = page.getByRole('button', { name: 'Use Face ID from now on' }), stored = value => page.evaluate(v => { if (v) localStorage.setItem('owner-lock-face', v); return localStorage.getItem('owner-lock-face'); }, value);
    try {
      await page.goto(d.desktop); await typePassword(page); await offer.click(); await opened(); assert.equal(await stored(), d.owners.read().faces[0].id);
      // Phones that were set up before the name was kept open by themselves as well, and keep it from then on.
      await stored('1'); await context.clearCookies(); await page.goto(d.desktop); await opened(); assert.equal(await stored(), d.owners.read().faces[0].id);
      const word = 'Another, never real 8'; d.owners.write({ ...d.owners.read(), password: passwordEntry(word, 2000), faces: [], since: 1 });
      await page.goto(d.desktop); await typePassword(page, word); await offer.click(); await opened(); assert.equal(d.owners.read().faces.length, 1); await context.clearCookies(); await page.goto(d.desktop); await opened();
    } finally { await context.close(); await d.stop(); }
  });
  test('a face that is not recognized does not open it; the password still does', async () => {
    const context = await visitor(browser), page = await context.newPage(), face = await faceId(page); d.owners.write({ ...d.owners.read(), faces: [] }); await page.goto(d.desktop); await typePassword(page); await page.getByRole('button', { name: 'Use Face ID from now on' }).click(); await expect(() => page.getByText('The page').isVisible(), 'open'); await face.recognizes(false); await show(page, false); await sleep(200); await show(page, true); await sleep(1200); assert.ok(await lockOf(page).isVisible(), 'still locked'); await page.getByRole('button', { name: 'Unlock with Face ID' }).click(); await sleep(800); assert.ok(await lockOf(page).isVisible(), 'still locked');
    await page.getByRole('button', { name: 'Use the password' }).click(); await typePassword(page); await expect(async () => await lockOf(page).count() === 0, 'the password opens it'); await context.close();
  });
});

describe('without the owner', () => {
  let browser, d; before(async () => { browser = await chromium.launch(); d = await door(); }); after(async () => { await browser.close(); await d.stop(); });
  const at = url => url.replace('localhost', '127.0.0.1'), send = (url, body, headers = {}) => fetch(at(url), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async r => [r.status, await r.json()]);
  test('an agent on the PC cannot press Allow, but anybody can deny', async () => {
    const room = { 'x-practice-room': 'agent' }, state = async () => (await (await fetch(`${at(d.chat)}/api/state?conversation=practice`, { headers: room })).json()); await state(); const q = await expect(async () => (await state()).approvals[0], 'a question'), url = `${d.chat}/api/conversations/practice/approvals/${q.id}`;
    for (const proof of [undefined, true, {}, { cert: { v: 1 } }]) assert.equal((await send(url, { allow: true, proof }, room))[0], 428); assert.equal((await state()).approvals[0].id, q.id, 'the question is still open'); assert.equal((await send(url, { allow: false }, room))[0], 200);
  });
  test('another device: no session, a made-up one, or one from the other page do not open anything', async () => {
    const other = { 'x-forwarded-for': '100.64.7.7' }; for (const cookie of ['', 'owner-lock-desktop=x', 'owner-lock-desktop=', 'owner-lock-chat=x']) for (const url of ['/api/status', '/x.js', '/api/action']) assert.equal((await fetch(at(d.desktop) + url, { headers: { ...other, cookie } })).status, 401);
    const context = await visitor(browser), page = await context.newPage(); await page.goto(d.chat); await typePassword(page); await sleep(1000); const value = (await context.cookies()).find(c => c.name === 'owner-lock-chat').value; assert.equal((await fetch(`${at(d.desktop)}/api/status`, { headers: { ...other, cookie: `owner-lock-desktop=${value}` } })).status, 401); assert.equal((await fetch(`${at(d.desktop)}/icon.png`, { headers: other })).status, 200, 'only the icon is open'); await context.close();
  });
  test('guessing gets slower and slower, and does not lock out anybody else', async () => {
    const context = await visitor(browser, PHONE, '100.64.8.8'), page = await context.newPage(); await page.goto(d.desktop); for (let i = 0; i < 5; i++) { await typePassword(page, `guess ${i}`); await sleep(350); } await expect(async () => /Too many tries. Again in \d+ s/.test(await page.locator('.ol-say').textContent()), 'a pause'); assert.ok(await page.locator('.ol-word').isDisabled()); assert.equal((await send(`${d.desktop}/__lock/unlock`, { cert: {} }, { 'x-forwarded-for': '100.64.8.8' }))[0], 429); assert.notEqual((await send(`${d.desktop}/__lock/unlock`, { cert: {} }, { 'x-forwarded-for': '100.64.8.9' }))[0], 429); await context.close();
  });
  test('a recorded sign-in cannot be played back', async () => {
    const context = await visitor(browser), page = await context.newPage(); let sent; page.on('request', r => { if (r.url().endsWith('/__lock/unlock')) sent = r.postDataJSON(); }); await page.goto(d.desktop); await typePassword(page); await expect(() => page.locator('.ol-other.word').isVisible(), 'in'); assert.ok(!JSON.stringify(sent).includes(PASSWORD), 'the password itself is never sent'); assert.deepEqual(await send(`${d.desktop}/__lock/unlock`, sent, { 'x-forwarded-for': '100.64.8.10' }), [403, { error: 'too old' }]); await context.close();
  });
  test('other websites and other names are turned away', async () => {
    const raw = headers => new Promise(done => { const u = new URL(at(d.desktop)); http.get({ host: u.hostname, port: u.port, path: '/api/status', headers }, r => { r.resume(); done(r.statusCode); }); }); assert.equal(await raw({ host: 'evil.example' }), 403); assert.equal((await send(`${d.desktop}/api/action`, {}, { origin: 'https://evil.example' }))[0], 403); assert.equal((await fetch(`${at(d.desktop)}/api/status`, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } })).status, 403);
  });
  test('what goes on to the page behind: its own name, no lock cookie, the body as it was', async () => { d.seen.length = 0; const [status, answer] = await send(`${d.desktop}/api/action`, { action: 'x', text: 'ü' }, { origin: at(d.desktop), cookie: 'a=1; owner-lock-desktop=abc' }); assert.equal(status, 200); assert.match(answer.origin, /^http:\/\/127\.0\.0\.1:\d+$/); assert.equal(`http://${answer.host}`, answer.origin); assert.equal(d.seen[0].headers.cookie, 'a=1'); assert.deepEqual(JSON.parse(d.seen[0].body), { action: 'x', text: 'ü' }); });
});
