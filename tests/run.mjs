// Runs the tests:  npm test                  all of them, about five minutes
//                  npm test -- page door     only the files with one of these words in their name
//
// The programs that know of the lock belong to our other projects. Those that a test needs (programs.json) are put into a
// made-up home folder: from the project next to this one, otherwise from GitHub, at a fixed commit. Without them, the tests
// that need them are skipped. Nothing that is installed on this PC is changed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), home = path.join(root, '.test-home'), at = (...parts) => path.join(home, ...parts), words = process.argv.slice(2);
if (!existsSync(path.join(root, 'tryout/chat-dist/index.html'))) { console.error('The browser tests need the practice chat first. The README, "Work on it", says how to build it.'); process.exit(1); }
const remove = () => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
remove();
for (const { project, commit, path: file, sha256, place } of JSON.parse(readFileSync(path.join(import.meta.dirname, 'programs.json'), 'utf8'))) {
  const near = path.join(root, '..', project, file);
  let data = existsSync(near) ? readFileSync(near) : undefined;
  if (!data) try {
    const answer = await fetch(`https://raw.githubusercontent.com/IdrisAppliedAIResearch/${project}/${commit}/${file}`); if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    data = Buffer.from(await answer.arrayBuffer());
    if (createHash('sha256').update(data).digest('hex') !== sha256) { console.error(`${project}/${file} is not the file in programs.json`); process.exit(1); }
  } catch (error) { console.log(`${project}/${file} is not here (${error.message}), so the tests that need it are skipped`); continue; }
  mkdirSync(path.dirname(at(place)), { recursive: true }); writeFileSync(at(place), data);
}
for (const folder of ['AppData/Local', 'AppData/Roaming']) mkdirSync(at(folder), { recursive: true });

const browsers = { win32: path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright'), darwin: path.join(homedir(), 'Library/Caches/ms-playwright') }[platform()] ?? path.join(homedir(), '.cache/ms-playwright');
// DSH's own packages, only to read: those of an installed DSH, otherwise the few that came with npm ci.
const dsh = [path.join(process.env.APPDATA ?? '', 'npm/node_modules/@deepseek-ai/dsh/node_modules'), path.join(root, 'node_modules')].find(folder => existsSync(path.join(folder, '@deepseek-ai/dsh-user-approval')));
const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: at('AppData/Roaming'), LOCALAPPDATA: at('AppData/Local'), PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? browsers, ...(dsh ? { DSH_MODULES: dsh } : {}) };
const files = readdirSync(import.meta.dirname).filter(name => name.endsWith('.test.mjs') && (!words.length || words.some(word => name.includes(word)))).map(name => path.join('tests', name));
// A failed test may leave a question open. Its file ends anyway, so that the reason is shown.
const { status } = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-concurrency=1', ...files], { cwd: root, env, stdio: 'inherit' });
if (status === 0) remove();
process.exitCode = status ?? 1;
