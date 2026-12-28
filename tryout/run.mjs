// Runs the try-out: the practice chat and a read-only copy of the phone UI, both behind the lock.
//
//   node tryout/run.mjs            on this PC only
//   node tryout/run.mjs --share    also at its own two addresses in the private network, for as long as it runs
//   --settings FILE                other settings than settings.json
//
// It is separate from everything that is in use. Stop it, and the addresses are gone.
import { spawn } from 'node:child_process'; import { existsSync, readFileSync } from 'node:fs'; import path from 'node:path';
import { Gate } from '../gate.mjs'; import { practice } from './practice.mjs';
const root = path.join(import.meta.dirname, '..'), from = process.argv.indexOf('--settings'), settings = JSON.parse(readFileSync(from > 0 ? process.argv[from + 1] : path.join(root, 'settings.json'), 'utf8')), dist = path.resolve(root, settings.chatApp);
if (!existsSync(path.join(dist, 'index.html'))) { console.error('Build the practice chat first: node tryout/build-chat.mjs <folder of the chat app>'); process.exit(1); }
const TAILSCALE = 'C:\\Program Files\\Tailscale\\tailscale.exe', shares = new Set(), sleep = ms => new Promise(done => setTimeout(done, ms)); let stopping = false;
const gate = new Gate(settings); gate.handlers = { practice: practice(dist, gate.owners.read) }; await gate.start();
const stop = async code => { if (stopping) return; stopping = true; for (const child of shares) child.kill(); await gate.stop(); process.exit(code); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => stop(0));

/** In the foreground, Tailscale shares an address only while its command runs. It takes one change at a time, so a refused one is tried again. */
async function share(site) {
  const port = site.hosts.at(0).split(':')[1];
  for (let i = 0; i < 6 && !stopping; i++) {
    const child = spawn(TAILSCALE, ['serve', `--https=${port}`, `http://127.0.0.1:${site.port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let said = ''; for (const out of [child.stdout, child.stderr]) out.on('data', data => { said += data; });
    const ended = new Promise(done => child.once('exit', done)); shares.add(child); const early = await Promise.race([ended.then(() => true), sleep(2500).then(() => false)]);
    if (!early) { ended.then(async () => { shares.delete(child); if (!stopping) { console.error(`${site.name}: sharing ended, starting it again`); await sleep(2000); share(site); } }); return true; }
    shares.delete(child); if (!/etag|precondition/i.test(said)) { console.error(`${site.name}: cannot be shared. ${said.trim().split('\n').at(-1) ?? ''}`); return false; } await sleep(700);
  }
  return false;
}
for (const site of settings.sites) { const shared = process.argv.includes('--share') && await share({ ...site, hosts: site.hosts.filter(host => !/^(127\.0\.0\.1|localhost):/.test(host)) }); console.log(`${site.name}: http://127.0.0.1:${site.port}/${shared ? `  and  https://${site.hosts[0]}/` : ''}`); }
console.log('ready');
