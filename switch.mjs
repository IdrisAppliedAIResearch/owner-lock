// Switches the owner's lock on or off for the real pages.
//
//   node switch.mjs prepare   installs the program, changes no page. Not while the lock is on: it would mix two versions
//   node switch.mjs on        puts the lock in front of the pages, checks them, and turns everything back if something does not follow
//   node switch.mjs off       leads every page back as it was
//   node switch.mjs status    what is on, and what each address leads to
//   node switch.mjs signout   signs every device out
//   node switch.mjs new       a new password, typed at the keyboard; forgets every Face ID. For a lost phone or password.
//   node switch.mjs           a small menu with all of this
//
// Settings: live.settings.json beside this file, or --settings FILE. Nothing has to be restarted for on or off.
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Owners } from './lib/owners.mjs';
import { passwordEntry } from './lib/proof.mjs';
import { rename, replace } from './lib/replace.mjs';
import { state as programs } from './install/guards.mjs';
import { strong } from './set-password.mjs';

const here = import.meta.dirname, option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; };
const settings = JSON.parse(readFileSync(option('--settings') ?? path.join(here, 'live.settings.json'), 'utf8'));
const base = settings.home ?? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'), 'owner-lock'), app = path.join(base, 'app'), live = path.join(base, 'live');
const [tailscale, ...before] = settings.tailscale ?? ['C:\\Program Files\\Tailscale\\tailscale.exe'];
const sleep = ms => new Promise(done => setTimeout(done, ms)), read = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const write = (file, value) => replace(file, JSON.stringify(value, null, 2));
const good = text => console.log(`  ok   ${text}`), bad = text => console.log(`  !!   ${text}`);
const site = id => settings.sites.find(s => s.id === id), door = id => `http://127.0.0.1:${site(id).port}`;

// ---- Tailscale's addresses ----
async function ts(...args) {
  for (let i = 0; ; i++) {
    const result = spawnSync(tailscale, [...before, ...args], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    if (result.status === 0) return result.stdout;
    const said = `${result.stderr ?? ''}${result.stdout ?? ''}${result.error?.message ?? ''}`.trim();
    // It takes one change at a time, and somebody else may be making one.
    if (i >= 5 || !/etag|precondition/i.test(said)) throw new Error(`Tailscale refused "${args.join(' ')}": ${said.split('\n').at(-1)}`);
    await sleep(700);
  }
}
/** Where each shared port leads now: from the settings that stay, and from commands that share while they run. */
async function targets() {
  const status = JSON.parse(await ts('serve', 'status', '--json') || '{}'), found = {};
  for (const part of [status, ...Object.values(status.Foreground ?? {})]) for (const [host, { Handlers = {} }] of Object.entries(part.Web ?? {})) found[host.split(':').at(-1)] = Handlers['/']?.Proxy;
  return found;
}
const lead = ({ kind, port }, target) => target ? ts('serve', '--bg', `--${kind}=${port}`, target) : ts('serve', `--${kind}=${port}`, 'off');

// ---- checks ----
// Not with fetch(): that marks its requests as a script's, and a script gets a plain refusal instead of the lock's page.
const ask = (url, headers = {}) => new Promise(done => {
  const request = (url.startsWith('https:') ? https : http).get(url, { headers, timeout: 6000 }, answer => {
    let text = '';
    answer.on('data', part => { text += part; });
    answer.on('end', () => done({ status: answer.statusCode, text }));
  });
  request.on('timeout', () => request.destroy(new Error('no answer')));
  request.on('error', error => done({ status: 0, text: error.message }));
});
const isLock = async (url, id) => { const { status, text } = await ask(`${url}/__lock/state`); try { return status === 200 && JSON.parse(text).name === site(id).name; } catch { return false; } };
const address = route => `${route.kind}://${settings.host}:${route.port}`;
const taken = port => new Promise(done => { const socket = net.connect(port, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); done(true); }).once('error', () => done(false)); });
const until = async (seconds, check) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(400)) if (await check()) return true; return false; };

function prepare() {
  if (read(path.join(live, 'live.json'))?.on) throw new Error('The lock is on. Switch it off first: node switch.mjs off');
  mkdirSync(live, { recursive: true });
  const next = `${app}.new`;
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next);
  for (const name of ['gate.mjs', 'live.mjs', 'lib', 'web']) cpSync(path.join(here, name), path.join(next, name), { recursive: true });
  rmSync(`${app}.old`, { recursive: true, force: true });
  if (existsSync(app)) rename(app, `${app}.old`);
  rename(next, app);
  good(`program installed in ${app}`);
  const { sites, free, idleMinutes, longestMinutes, device } = settings;
  write(path.join(live, 'settings.json'), { device, free, ...(idleMinutes ? { idleMinutes } : {}), ...(longestMinutes ? { longestMinutes } : {}), sites });
  // The password and the Face IDs come from the try-out. What was added since stays.
  const mine = new Owners(live).read(), tried = settings.tryout ? new Owners(settings.tryout).read() : {}, password = mine.password ?? tried.password;
  const faces = [...(mine.faces ?? []), ...(tried.faces ?? [])].filter((face, i, all) => all.findIndex(other => other.id === face.id) === i);
  if (!password) throw new Error('There is no password yet. Run: node switch.mjs new');
  new Owners(live).write({ ...mine, rpId: settings.rpId, origins: settings.origins, password, faces });
  good(`the password is set up, and ${faces.length === 1 ? 'one Face ID' : `${faces.length} Face IDs`}`);
  if (!read(path.join(live, 'live.json'))) write(path.join(live, 'live.json'), { on: false, device });
}

/** A program that has lost its part of the lock, usually through an upgrade, would let an Allow pass without the owner. */
function unaware() { return settings.programs === false ? [] : programs().filter(({ there, knows }) => there && !knows); }
const repair = 'node install\\guards.mjs apply';

/** The laptop's lock, if it has one, goes with this one. If the laptop does not answer, it says so and stays as it is. */
function laptop(what) {
  if (!existsSync(path.join(live, 'laptop.json'))) return;
  console.log('\nThe laptop:');
  const run = () => spawnSync(process.execPath, [path.join(here, 'laptop', 'laptop.mjs'), what, '--with-desktop'], { stdio: 'inherit', windowsHide: true }).status === 0;
  // Its pages are open to every device of the network until this works. One failed try must not leave them so.
  for (let tries = 1; !run() && what === 'on'; tries++) {
    if (tries >= 3) { bad('The laptop\'s lock could NOT be switched on. If the laptop is running, its pages are open now. Try: node laptop\\laptop.mjs on'); process.exitCode = 1; return; }
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 5000)']);
  }
}

async function on() {
  const file = path.join(live, 'live.json');
  if (read(file)?.on) return good('it is on already');
  const missing = unaware();
  if (missing.length) throw new Error(`${missing.map(({ name }) => name).join(' and ')} would not ask for the owner. First run: ${repair}   and restart ${missing.map(({ restart }) => restart).join(' and ')}.`);
  prepare();
  const version = Date.now(), now = await targets(), out = openSync(path.join(live, 'lock.log'), 'a');
  write(file, { on: false, device: settings.device, version });
  // Switched off a moment ago, the lock from before takes a few seconds to leave. Too early, the new one would meet it, think that it runs already, and end.
  await until(10, async () => !(await Promise.all(settings.sites.map(({ port }) => taken(port)))).includes(true));
  spawn(process.execPath, [path.join(app, 'live.mjs'), live], { detached: true, windowsHide: true, stdio: ['ignore', out, out], cwd: live }).unref();
  try {
    for (const { id, name } of settings.sites) if (!await until(12, () => isLock(door(id), id))) throw new Error(`The lock for ${name} did not start. See lock.log.`);
    // Another device must see the lock and nothing else.
    for (const s of settings.sites) {
      const { status, text } = await ask(`${door(s.id)}/`, { 'x-forwarded-for': '100.64.255.254', 'x-forwarded-proto': 'https', accept: 'text/html' }), locked = status === 401 && text.includes('data-owner-lock="page"');
      if (locked !== (s.lock !== false)) throw new Error(`${s.name} does not show what it should to another device (${status}).`);
    }
    good('the lock runs, and holds against another device');
    write(path.join(live, 'routes-before.json'), now);
    for (const route of settings.routes) if (!route.follows && (now[route.port] || route.off === null)) await lead(route, door(route.site));
    write(file, { on: true, device: settings.device, version, port: site(settings.confirmSite ?? settings.sites[0].id).port, confirm: settings.confirm, doors: Object.fromEntries(settings.sites.map(s => [s.id, s.port])), since: new Date().toISOString() });
    for (const route of settings.routes) {
      const { name, lock } = site(route.site);
      if (!now[route.port] && route.off !== null) { good(`${name}: not shared at the moment, and behind the lock as soon as it is`); continue; }
      if (!await until(20, () => isLock(address(route), route.site))) throw new Error(`${name} at port ${route.port} does not go through the lock.`);
      good(`${name}: ${address(route)}/${lock === false ? '  (opens without the lock, but an Allow asks)' : ''}`);
    }
    console.log('\nThe lock is on. To switch it off: node switch.mjs off');
    laptop('on');
  } catch (error) {
    bad(error.message);
    console.log('\nTurning everything back.');
    await off();
    process.exitCode = 1;
  }
}

async function off() {
  const file = path.join(live, 'live.json'), was = read(file), kept = read(path.join(live, 'routes-before.json')) ?? {};
  // The pages first, so that nobody meets a lock that is gone. The guards, the chat and OpenCode follow the file.
  let now = await targets();
  for (const route of settings.routes) {
    if (route.follows || now[route.port] !== door(route.site)) continue;
    await lead(route, route.off === null ? null : kept[route.port] ?? route.off);
  }
  mkdirSync(live, { recursive: true });
  write(file, { on: false, device: settings.device, off: Date.now(), ...(was?.version ? { version: was.version } : {}) });
  let clean = true;
  for (const route of settings.routes) {
    const back = await until(20, async () => (now = await targets())[route.port] !== door(route.site));
    if (!back) clean = false;
    (back ? good : bad)(`${site(route.site).name}: port ${route.port} ${now[route.port] ? `leads to ${now[route.port]}` : 'is not shared'}`);
  }
  console.log(clean ? '\nThe lock is off. The pages are as they were.' : '\nThe guards no longer ask, but not every page is back.');
  if (!clean) process.exitCode = 1;
  laptop('off');
}

async function status() {
  const state = read(path.join(live, 'live.json')), now = await targets();
  console.log(state?.on ? `The lock is on since ${state.since}.` : 'The lock is off.');
  for (const route of settings.routes) console.log(`  ${site(route.site).name.padEnd(12)} port ${route.port} -> ${now[route.port] ?? 'not shared'}${now[route.port] === door(route.site) ? '  (through the lock)' : ''}`);
  for (const s of settings.sites) console.log(`  ${s.name.padEnd(12)} lock program ${await isLock(door(s.id), s.id) ? 'runs' : 'does not run'}`);
  if (settings.programs !== false) for (const { name, restart, there, knows } of programs()) {
    if (!there) console.log(`  ${name}: not found`);
    else if (knows) console.log(`  ${name}: knows of the lock`);
    else bad(`${name} DOES NOT KNOW OF THE LOCK, probably since an upgrade. Run: ${repair}   and restart ${restart}.`);
  }
}

function signout() {
  const owners = new Owners(live);
  owners.write({ ...owners.read(), since: Date.now() });
  good('every device is signed out');
}

/** One line from the keyboard. A password does not show. */
const line = (question, hidden) => new Promise(done => {
  const input = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  input.question(question, answer => { input.close(); if (hidden) process.stdout.write('\n'); done(answer); });
  if (hidden) input._writeToOutput = text => { if (text.includes(question)) process.stdout.write(question); };
});
async function renew() {
  if (!process.stdin.isTTY) throw new Error('A new password has to be typed at the keyboard.');
  console.log('\n  A new password signs every device out and forgets every Face ID.\n  On each phone you then type it once and add Face ID again.\n');
  const first = await line('  New password: ', true);
  if (!strong(first)) { bad('Too easy to guess. Take at least 12 characters of three kinds, or a longer sentence. Nothing was changed.'); return; }
  if (first !== first.trim()) { bad('It has a space at its start or end. Nothing was changed.'); return; }
  if (await line('  Once more:    ', true) !== first) { bad('The two are not the same. Nothing was changed.'); return; }
  const owners = new Owners(live);
  owners.write({ ...owners.read(), rpId: settings.rpId, origins: settings.origins, password: passwordEntry(first), faces: [], since: Date.now() });
  good('the new password is set up, and every device is signed out');
  console.log('\n  If a phone is lost, remove it in Tailscale as well: login.tailscale.com, Machines.');
}

function mend() { spawnSync(process.execPath, [path.join(here, 'install', 'guards.mjs'), 'apply', ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true }); }

async function menu() {
  if (!process.stdin.isTTY) { console.error('prepare, on, off, status, signout or new'); process.exitCode = 2; return; }
  for (;;) {
    const state = read(path.join(live, 'live.json'));
    const missing = unaware();
    console.log(`\n  The lock is ${state?.on ? `ON since ${new Date(state.since).toLocaleString()}` : 'OFF'}\n`);
    for (const { name, restart } of missing) bad(`${name} does not ask for you any more, probably since an update.\n       Type 5, and then restart ${restart}.\n`);
    console.log(`    1  Switch it ${state?.on ? 'off' : 'on'}\n    2  Lost phone or password: set a new password\n    3  Sign every device out\n    4  Show where each page leads\n${missing.length ? '    5  Put the lock back into what an update has replaced\n' : ''}`);
    const choice = (await line('  Type a number, or just press Enter to close: ')).trim();
    if (!choice) return;
    console.log('');
    try { await ({ 1: state?.on ? off : on, 2: renew, 3: signout, 4: status, ...(missing.length ? { 5: mend } : {}) }[choice] ?? (() => bad('That is not one of the numbers.')))(); } catch (error) { bad(error.message); }
  }
}

const what = process.argv[2] === undefined || process.argv[2].startsWith('--') ? menu : { prepare, on, off, status, signout, new: renew }[process.argv[2]];
if (!what) { console.error('prepare, on, off, status, signout or new'); process.exit(2); }
try { await what(); } catch (error) { bad(error.message); process.exitCode = 1; }
// The keyboard would keep it running.
process.exit();
