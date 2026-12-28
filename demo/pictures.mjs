// Takes the pictures in docs/images again, from the demo:  npm run pictures
import { fork } from 'node:child_process';
import path from 'node:path';
import { PHONE, chromium, faceId, lockOf, show, sleep, typePassword } from '../tests/browser.mjs';

const PORT = 4180, PASSWORD = 'open sesame', root = path.join(import.meta.dirname, '..'), out = name => ({ path: path.join(root, 'docs/images', `${name}.png`) });
const demo = fork(path.join(root, 'demo/demo.mjs'), [String(PORT)], { stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
await new Promise(done => demo.stdout.on('data', text => { if (String(text).includes('Ctrl+C')) done(); }));
const browser = await chromium.launch();
try {
  const phone = await (await browser.newContext({ ...PHONE, viewport: { width: 390, height: 844 } })).newPage(), face = await faceId(phone);
  await phone.goto(`http://localhost:${PORT}/`); await phone.getByLabel('Password').fill('open'); await sleep(300); await phone.screenshot(out('password'));
  await typePassword(phone, PASSWORD); await phone.getByRole('button', { name: 'Use Face ID from now on' }).click();
  const allow = phone.getByRole('button', { name: 'Allow' }); await allow.first().click(); await phone.getByText('Allowed, proved with').waitFor(); await sleep(300); await phone.screenshot(out('questions'));
  // The person comes back to the app, and the face is not seen yet.
  await face.recognizes(false); await show(phone, false); await sleep(300); await show(phone, true); await lockOf(phone).locator('.ol-face').waitFor(); await sleep(700); await phone.screenshot(out('face-id'));
  const pc = await (await browser.newContext({ viewport: { width: 900, height: 720 }, deviceScaleFactor: 2 })).newPage();
  await pc.goto(`http://localhost:${PORT + 1}/`); await pc.getByRole('button', { name: /Play the agent/ }).click(); await sleep(300); await pc.getByRole('button', { name: 'Allow' }).nth(1).click(); await pc.getByText('Confirm it’s you').waitFor(); await sleep(400); await pc.screenshot(out('pc'));
  console.log('docs/images: password, questions, face-id, pc');
} finally { await browser.close(); demo.disconnect(); }
