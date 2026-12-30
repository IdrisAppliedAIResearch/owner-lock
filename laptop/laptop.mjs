// The lock in front of the laptop's own pages, DSH and OpenCode. This runs on the desktop and reaches the laptop through SSH.
//
//   node laptop/laptop.mjs on        installs the lock there, tries it, and switches it on. The pages follow within seconds
//   node laptop/laptop.mjs off       the pages open as before
//   node laptop/laptop.mjs status    what is on there, and whether its programs know of the lock
//
// Nothing of it runs all the time: the laptop's pages start the lock and take it with them when they end. The owner's
// keys come from the desktop, so a new password or a lost phone counts there within a minute. switch.mjs takes the
// laptop along when it switches off, and on again.
//
// Before the first "on", the laptop's launcher and guards have to know of the lock. If one does not, it says what to run (docs/guide.md).
// Settings: laptop.settings.json beside this file, or --settings FILE.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { PARTS, patched } from '../install/guards.mjs';

const here = import.meta.dirname, root = path.dirname(here), option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; };
const settings = JSON.parse(readFileSync(option('--settings') ?? path.join(here, 'laptop.settings.json'), 'utf8')), { sites } = settings;
const desktop = path.join(settings.desktop ?? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'), 'owner-lock'), 'live'), marker = path.join(desktop, 'laptop.json');
const good = text => console.log(`  ok   ${text}`), bad = text => console.log(`  !!   ${text}`), sleep = ms => new Promise(done => setTimeout(done, ms));

const lines = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), sum = file => createHash('sha256').update(lines(file)).digest('hex');
/** The three programs there, each with the file here that it has to be the same as. */
const programs = ['dsh', 'opencode', 'laptop'].map(id => { const part = PARTS.find(p => p.id === id); return { ...part, there: id === 'laptop' ? settings.launcher : part.file, bring: id === 'laptop' ? 'llm-control\\laptop\\deploy-laptop.ps1' : 'python llm-control\\laptop\\sync-laptop.py apply' }; });

function there(what, more = {}) {
  const order = { what, home: settings.home, sites, programs: Object.fromEntries(programs.map(({ id, there: file }) => [id, file])), ...more };
  const [command, ...args] = settings.ssh, { stdout, status } = spawnSync(command, args, { input: `const ORDER = ${JSON.stringify(order)};\n${readFileSync(path.join(here, 'there.js'), 'utf8')}`, encoding: 'utf8', timeout: 90_000, windowsHide: true, maxBuffer: 1e7 });
  try { return JSON.parse(stdout.trim().split('\n').at(-1)); } catch { throw new Error(status === 255 ? 'The laptop does not answer. It is off, asleep or away.' : `The laptop gave no usable answer (${status}).`); }
}
const get = url => new Promise(done => {
  const request = (url.startsWith('https:') ? https : http).get(url, { timeout: 6000 }, answer => { let text = ''; answer.on('data', part => { text += part; }); answer.on('end', () => { try { done(JSON.parse(text)); } catch { done(undefined); } }); });
  request.on('timeout', () => request.destroy()).on('error', () => done(undefined));
});
/** The way a phone takes. From here it needs no Face ID. */
const throughLock = async ({ name, address }) => { const state = await get(`${address}/__lock/state`); return state?.name === name && state.device === settings.device; };
const until = async (seconds, check) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(700)) if (await check()) return true; return false; };

function files() {
  const all = {}, add = (folder, name) => { all[name] = readFileSync(path.join(folder, name)).toString('base64'); };
  for (const name of ['gate.mjs', 'live.mjs']) add(root, name);
  for (const folder of ['lib', 'web']) for (const name of readdirSync(path.join(root, folder))) add(root, `${folder}/${name}`);
  return all;
}
/** What does not ask for the owner there, and what is of another version than here, each with what to run. */
function compare(state) {
  const missing = [], older = [];
  for (const { id, name, file, there: remote, bring, changes } of programs) {
    if (!state.programs[id].knows) missing.push(`${name}: does not know of the lock (${remote}). Run: ${existsSync(file) && patched(readFileSync(file, 'utf8'), changes).done ? '' : `node install\\guards.mjs apply${id === 'laptop' ? ' --only laptop' : ''}   and then `}${bring}`);
    else if (!existsSync(file) || state.programs[id].sum !== sum(file)) older.push(`${name}: another version than here. To bring this one there: ${bring}`);
    if (existsSync(file) && !patched(readFileSync(file, 'utf8'), changes).done) older.push(`${name}: the lines of the lock in ${file} are not as they were put in. Compare them with install\\guards.mjs`);
  }
  return { missing, older };
}

async function on() {
  const state = there('look');
  if (state.live?.on) return good('it is on already');
  const { missing, older } = compare(state);
  if (missing.length) throw new Error(`Not switched on. ${missing.join('\n       ')}`);
  for (const text of older) bad(text);      // the lock with an older guard is still better than none
  const keys = await get(`${settings.keys}/__lock/keys`);
  if (!keys?.password || !keys.rpId) throw new Error('The desktop does not hand out the owner\'s keys. Its lock is off, or older than this. Run: node switch.mjs off, and then on.');
  const live = { on: true, device: settings.device, version: Date.now(), port: sites[0].port, confirm: settings.confirm, doors: Object.fromEntries(sites.map(({ id, port }) => [id, port])), starter: settings.node, since: new Date().toISOString() };
  const done = there('on', { files: files(), live, owners: { rpId: keys.rpId, origins: settings.origins, password: keys.password, faces: keys.faces, since: keys.since }, settings: { device: settings.device, free: settings.free, keys: settings.keys, origins: settings.origins, sites: sites.map(({ address, ...site }) => site) } });
  if (done.problem) { there('off'); throw new Error(`Nothing was switched on: ${done.problem}.`); }
  good('the lock is installed there, starts, and holds against another device');
  writeFileSync(marker, JSON.stringify({ on: true }));
  for (const site of sites) {
    if (!done.pages[site.id]) { good(`${site.name}: does not run now, and is behind the lock as soon as it does`); continue; }
    if (await until(30, () => throughLock(site))) { good(`${site.name}: ${site.address}/`); continue; }
    bad(`${site.name} does not go through the lock. Was it started again after its launcher was changed?`);
    await off(); process.exitCode = 1; return;
  }
  console.log('\nThe laptop\'s lock is on. To switch it off: node laptop\\laptop.mjs off');
}

async function off() {
  const { problem } = there('off'); if (problem) throw new Error(problem);
  if (!process.argv.includes('--with-desktop')) rmSync(marker, { force: true });
  for (const site of sites) if (!await until(20, async () => !await throughLock(site))) { bad(`${site.name} still goes through the lock`); process.exitCode = 1; }
  if (!process.exitCode) good('the laptop\'s lock is off, its pages are as they were');
}

async function status() {
  const state = there('look'), { missing, older } = compare(state);
  console.log(state.live?.on ? `The laptop's lock is on since ${state.live.since}.` : state.live ? 'The laptop\'s lock is off.' : 'The laptop has no lock.');
  for (const site of sites) console.log(`  ${site.name.padEnd(16)} ${state.pages[site.id] ? `runs, ${await throughLock(site) ? 'behind the lock' : 'WITHOUT the lock'}` : 'does not run'}`);
  for (const text of [...missing, ...older]) bad(text);
  if (!missing.length) console.log('  Its launcher and both guards know of the lock.');
}

const what = { on, off, status }[process.argv[2]];
if (!what) { console.error('on, off or status'); process.exit(2); }
try { await what(); } catch (error) { bad(error.message); process.exitCode = 1; }
