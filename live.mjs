// Runs the lock in front of the real pages. The switch starts it, and Desktop Controls does if it is not there.
// Nothing runs all the time on the laptop: there its pages start it, or the first question does.
//
//   node live.mjs <folder with settings.json, live.json and owners.json>
//
// It ends by itself when the lock is switched off, when the switch has installed another version, and on the laptop
// when nothing needs it any more.
import { readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Gate } from './gate.mjs';
import { Owners } from './lib/owners.mjs';

const folder = path.resolve(process.argv[2]), started = Date.now();
const read = name => { try { return JSON.parse(readFileSync(path.join(folder, name), 'utf8')); } catch { return undefined; } };
const settings = { ...read('settings.json'), data: folder }, owners = new Owners(folder);

/** The laptop has the owner's keys from the desktop (`keys` is its address). While that is off, those known last count. */
async function follow() {
  try {
    const answer = await fetch(`${settings.keys}/__lock/keys`, { signal: AbortSignal.timeout(3000) }), { rpId, password, faces, since } = await answer.json();
    if (!answer.ok || !rpId || !password?.publicKey || !Array.isArray(faces)) return;
    const next = { rpId, origins: settings.origins, password, faces, since };
    if (JSON.stringify(next) !== JSON.stringify(owners.read())) owners.write(next);
  } catch {}
}
if (settings.keys) await follow();          // before any door opens: a phone that was lost stays out

const gate = await new Gate(settings).start().catch(error => {
  // The usual reason: it runs already.
  console.error(error.code === 'EADDRINUSE' ? 'The lock runs already.' : error.message);
  process.exit(error.code === 'EADDRINUSE' ? 0 : 1);
});
const version = read('live.json')?.version;
writeFileSync(path.join(folder, 'running.json'), JSON.stringify({ pid: process.pid, since: new Date().toISOString() }));
console.log(`${new Date().toISOString()} the lock runs: ${gate.settings.sites.map(site => `${site.name} on ${site.port}`).join(', ')}`);

let needed = Date.now();
if (settings.keys) {
  const runs = ({ upstream }) => new Promise(done => {
    const { hostname, port } = new URL(upstream), socket = net.connect(Number(port), hostname);
    socket.once('connect', () => { socket.destroy(); done(true); }).once('error', () => done(false));
  });
  setInterval(follow, (settings.keysSeconds ?? 60) * 1000);
  setInterval(async () => { if (gate.asked.size || (await Promise.all(settings.sites.map(runs))).includes(true)) needed = Date.now(); }, 2000);
}

let wasOn = false, leaving = false;
setInterval(() => {
  const live = read('live.json');
  if (live?.on) wasOn = true;
  // The switch starts the lock first and turns it on when it has checked it, or says since when it is off again.
  // A file that cannot be read is no reason to stop. One that never says anything is, after a while.
  const off = live?.on === false && (wasOn || live.off > started || Date.now() - started > 90_000);
  const other = live?.version !== undefined && live.version !== version;
  const alone = settings.keys && Date.now() - needed > (settings.aloneSeconds ?? 60) * 1000;
  if (leaving || (!off && !other && !alone)) return;
  leaving = true;
  // The addresses are led back first. Whoever is still here gets a moment to finish.
  setTimeout(async () => { await gate.stop(); process.exit(0); }, 3000);
}, 1000);
