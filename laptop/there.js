// Runs on the laptop. laptop.mjs sends it through SSH, with `const ORDER = {...};` in front, and reads one line of JSON.
const fs = require('node:fs'), http = require('node:http'), net = require('node:net'), path = require('node:path');
const { spawn } = require('node:child_process'), { createHash } = require('node:crypto');
const { sites } = ORDER, app = path.join(ORDER.home, 'app'), live = path.join(ORDER.home, 'live'), state = path.join(live, 'live.json');
const sleep = ms => new Promise(done => setTimeout(done, ms));
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };
/** Windows refuses to replace what somebody has open at that moment. As in lib/replace.mjs, which may not be there yet: again for a while, then in place. */
const rename = (from, to) => { for (const end = Date.now() + 1500; ;) try { return fs.renameSync(from, to); } catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || Date.now() > end) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } };
const write = (file, value) => { const text = JSON.stringify(value, null, 2); fs.writeFileSync(`${file}.new`, text); try { rename(`${file}.new`, file); } catch { fs.writeFileSync(file, text); fs.rmSync(`${file}.new`, { force: true }); } };
/** Which version of a program is here, and whether it knows of the lock at all. */
const version = file => { try { const text = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'); return { sum: createHash('sha256').update(text).digest('hex'), knows: text.includes('owner-lock') }; } catch { return { sum: null, knows: false }; } };
const listens = port => new Promise(done => {
  const socket = net.connect(Number(port), '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); done(true); }).once('error', () => done(false));
});
const seen = (port, headers) => new Promise(done => {
  const request = http.get({ host: '127.0.0.1', port, path: '/', headers, timeout: 5000 }, answer => {
    let text = '';
    answer.on('data', part => { text += part; });
    answer.on('end', () => done({ status: answer.statusCode, text }));
  });
  request.on('timeout', () => request.destroy()).on('error', () => done({ status: 0, text: '' }));
});

const orders = {
  look: async () => {},

  async on() {
    // Switched off a moment ago, the lock from before takes a few seconds to leave, and longer while a model is being loaded.
    for (const { port } of sites) for (let i = 0; await listens(port); i++) { if (i >= 180) throw new Error(`port ${port} on the laptop belongs to another program`); await sleep(250); }
    fs.rmSync(`${app}.new`, { recursive: true, force: true });
    for (const [name, data] of Object.entries(ORDER.files)) {
      const file = path.join(`${app}.new`, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    }
    fs.rmSync(app, { recursive: true, force: true });
    rename(`${app}.new`, app);
    fs.mkdirSync(live, { recursive: true });
    write(path.join(live, 'settings.json'), ORDER.settings);
    write(path.join(live, 'owners.json'), ORDER.owners);
    write(state, { on: false, device: ORDER.live.device, version: ORDER.live.version });
    // A trial, before anything changes for the pages: does it start here, and does another device get the lock and nothing else?
    const trial = spawn(ORDER.live.starter, [path.join(app, 'live.mjs'), live], { cwd: live, windowsHide: true, stdio: 'ignore' }), ended = new Promise(done => trial.once('exit', done).once('error', done));
    try {
      for (const { name, port } of sites) {
        for (let i = 0; i < 60 && !await listens(port); i++) await sleep(250);
        const { status, text } = await seen(port, { 'x-forwarded-for': '100.64.255.254', 'x-forwarded-proto': 'https', accept: 'text/html' });
        if (status !== 401 || !text.includes('data-owner-lock="page"')) throw new Error(status ? `${name} does not hold against another device (${status})` : 'the lock does not start on the laptop');
      }
      const keys = await fetch(`${ORDER.settings.keys}/__lock/keys`, { signal: AbortSignal.timeout(8000) }).then(answer => answer.json(), () => undefined);
      if (!keys?.password) throw new Error('the laptop cannot fetch the owner\'s keys from the desktop, so a lost phone would stay valid there');
    } finally { trial.kill(); await ended; }
    write(state, ORDER.live);
  },

  async off() {
    const was = read(state);
    if (was || fs.existsSync(state)) write(state, { on: false, device: 'laptop', off: Date.now(), ...(was?.version ? { version: was.version } : {}) });
  },
};

(async () => {
  let problem;
  try { await orders[ORDER.what](); } catch (error) { problem = error.message; }
  const pages = {}, doors = {}, programs = {};
  for (const { id, port, upstream } of sites) { pages[id] = await listens(new URL(upstream).port); doors[id] = await listens(port); }
  for (const [id, file] of Object.entries(ORDER.programs)) programs[id] = version(file);
  console.log(JSON.stringify({ problem, live: read(state) ?? null, pages, doors, programs }));
  process.exit(0);
})();
