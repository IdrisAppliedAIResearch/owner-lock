// What the README tells a stranger to do first: the same command, the addresses and the password that it prints.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';

const root = path.join(import.meta.dirname, '..'), left = () => readdirSync(tmpdir()).filter(name => name.startsWith('owner-lock-demo-'));
const free = port => new Promise(done => { const server = net.createServer(); server.once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true))); });
/** Two neighbors, below the ports that the system hands out by itself. */
const freePair = async () => { for (;;) { const port = 20_000 + Math.floor(Math.random() * 20_000); if (await free(port) && await free(port + 1)) return port; } };
let demo, phone, pc, password, already;
before(async () => {
  const [command, file] = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.demo.split(' ');
  assert.equal(command, 'node'); assert.match(readFileSync(path.join(root, 'README.md'), 'utf8'), /npm run demo/);
  already = left();
  demo = fork(path.join(root, file), [String(await freePair())], { cwd: root, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
  let said = '';
  await new Promise((done, failed) => { demo.stdout.on('data', part => { said += part; if (said.includes('Ctrl+C')) done(); }); demo.once('exit', code => failed(new Error(`the demo ended with ${code}`))); });
  [phone, pc, password] = [/phone:\s+(http:\S+)/, /PC:\s+(http:\S+)/, /Password:\s+(.*\S)/].map(find => find.exec(said)[1]);
});
after(async () => { const ended = new Promise(done => demo.once('exit', done)); demo.disconnect(); assert.equal(await ended, 0); assert.deepEqual(left().filter(name => !already.includes(name)), [], 'nothing is left behind'); });

for (const [engine, type] of Object.entries({ chromium, webkit })) {
  test(`the phone: locked, a wrong password, the right one, then every Allow without another question (${engine})`, async () => {
    const browser = await type.launch(), problems = [];
    try {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage(); page.on('pageerror', error => problems.push(error.message));
      assert.equal((await page.goto(phone)).status(), 401); await page.getByLabel('Password').waitFor(); assert.ok(!(await page.content()).includes('Behind the lock'));
      await page.getByLabel('Password').fill('guess'); await page.getByRole('button', { name: 'Unlock', exact: true }).click(); await page.getByText('Wrong password').waitFor();
      await page.getByLabel('Password').fill(password); await page.getByRole('button', { name: 'Unlock', exact: true }).click();
      if (engine === 'chromium') await page.getByRole('button', { name: 'Not now' }).click();       // it offers Face ID, which WebKit on a PC does not have
      await page.getByRole('heading', { name: 'Behind the lock' }).waitFor();
      for (let i = 0; i < 2; i++) { await page.getByRole('button', { name: 'Allow' }).first().click(); await page.getByText('Allowed, proved with the password').nth(i).waitFor(); }
      await page.getByRole('button', { name: 'Deny' }).first().click(); await page.getByText('Denied. That needs no proof').waitFor();
      assert.equal(await page.locator('#owner-lock').count(), 0); assert.deepEqual(problems, []);
    } finally { await browser.close(); }
  });

  test(`the PC: it opens, a program that says yes by itself is refused, the owner is asked once (${engine})`, async () => {
    const browser = await type.launch(), problems = [];
    try {
      const page = await browser.newPage(); page.on('pageerror', error => problems.push(error.message));
      assert.equal((await page.goto(pc)).status(), 200); await page.getByRole('button', { name: 'Start again' }).click(); await page.getByRole('button', { name: 'Allow' }).nth(2).waitFor();
      await page.getByRole('button', { name: /Play the agent/ }).click(); await page.getByText('Refused: nobody has proved that the owner said yes.').waitFor();
      await page.getByRole('button', { name: 'Allow' }).first().click(); await page.getByText('Confirm it’s you').waitFor(); await page.keyboard.press('Escape'); await page.getByText('Not confirmed.').waitFor();
      await page.getByRole('button', { name: 'Allow' }).first().click(); await page.getByLabel('Password').fill(password); await page.getByRole('button', { name: 'Unlock', exact: true }).click(); await page.getByText('Allowed, proved with the password').waitFor();
      await page.getByRole('button', { name: 'Allow' }).first().click(); await page.getByText('Allowed, proved with the password').nth(1).waitFor(); assert.equal(await page.locator('#owner-lock').count(), 0, 'the second Allow does not ask again');
      assert.deepEqual(problems, []);
    } finally { await browser.close(); }
  });
}

test('every file that the README names is there', () => {
  const text = readFileSync(path.join(root, 'README.md'), 'utf8');
  const names = [...text.matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)|(?:src|href)="(?!https?:)([^"#]+)"/g)].map(found => found[1] ?? found[2]);
  assert.ok(names.length > 3); for (const name of names) assert.ok(existsSync(path.join(root, name)), name);
});
