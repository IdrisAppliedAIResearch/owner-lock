// Builds a copy of the chat app for the practice chat, which the browser tests use as well.
//   node tryout/build-chat.mjs <folder of agent-group-chat, after npm ci>
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'; import { spawnSync } from 'node:child_process'; import path from 'node:path';
const from = path.resolve(process.argv[2]), here = import.meta.dirname, copy = path.join(here, 'chat-app'), out = path.join(here, 'chat-dist');
rmSync(copy, { recursive: true, force: true }); mkdirSync(copy, { recursive: true });
for (const name of ['src', 'public', 'index.html', 'package.json', 'tsconfig.json', 'vite.config.ts']) cpSync(path.join(from, name), path.join(copy, name), { recursive: true });
symlinkSync(path.join(from, 'node_modules'), path.join(copy, 'node_modules'), 'junction');
// The build tool may run with low rights, because of where it is stored, and can then only tidy up next to itself.
const temp = path.join(from, '.qa', 'owner-lock-temp'); mkdirSync(temp, { recursive: true }); process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
const run = (...args) => { const r = spawnSync(process.execPath, args, { cwd: copy, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp } }); if (r.status !== 0) { console.error((r.stdout + r.stderr).slice(-2500)); process.exit(1); } };
run('node_modules/typescript/bin/tsc', '--noEmit'); run('node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'); rmSync(copy, { recursive: true, force: true }); console.log(existsSync(path.join(out, 'index.html')) ? 'practice copy built' : 'FAILED');
