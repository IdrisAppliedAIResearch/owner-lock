// Puts the owner's lock into the three programs that have to know of it, and takes it out again.
// While the lock is off, or not installed, they work exactly as before.
//
//   node install/guards.mjs check      which of them have it, and whether the others can get it; touches nothing
//   node install/guards.mjs propose    leaves the changed file beside each one as *.with-owner-lock, to be read first
//   node install/guards.mjs apply      puts it in, for example after an upgrade of DSH or of this lock; keeps each original
//   node install/guards.mjs undo       takes it out again. What others have changed in the file since stays.
//   --only dsh,opencode,control        some of them. --dsh FILE, --opencode FILE, --control FILE: other files.
//   --only laptop                      the launcher of the laptop's pages, only if the laptop gets the lock too (docs/guide.md)
//
// The originals are in %LOCALAPPDATA%\owner-lock\originals, with a list. Each place has to be found exactly once,
// or nothing is changed at all. DSH, OpenCode and Desktop Controls read these files when they start.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { replace } from '../lib/replace.mjs';

const loader = (quote, tab) => [
  '// owner-lock: while the owner\'s lock is on, an Allow counts only with Face ID or the password. Off, or not installed: no difference.',
  `const OWNER_LOCK = pathJoin(process.env.LOCALAPPDATA ?? pathJoin(homedir(), 'AppData', 'Local'), 'owner-lock');`,
  `let ownerLock = null;`,
  `/** The lock's program, or null. It is looked for with each question until it is there, so it may be installed later. */`,
  `const ownersLock = async () => ownerLock ??= await import(pathToFileURL(pathJoin(OWNER_LOCK, 'app', 'lib', 'guard.mjs')).href).then(({ OwnerGuard }) => new OwnerGuard(), () => null);`,
  '/** The lock\'s program is missing or broken. If the lock is on, or its switch cannot be read, that means no. */',
  `function ownerLockIsOn() { try { return !/"on"\\s*:\\s*false/.test(readFileSync(pathJoin(OWNER_LOCK, 'live', 'live.json'), 'utf8')); } catch (error) { return error.code !== 'ENOENT'; } }`,
].map(line => line.replaceAll("'", quote === '"' && !line.startsWith('//') && !line.startsWith('/**') ? '"' : "'")).join('\n');
// A question has to show what it is about, whether the lock is on or not. Both guards refuse a removal that hides something.
const readable = tab => String.raw`// Characters without a picture of their own, or ones that turn the reading direction around, would show the user another target
// than the one that goes. A whole emoji may contain some.
const HIDDEN = /[[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]--[ \t\r\n]]/gv;
function hiddenCharacters(text) {
	const found = [...new Set(String(text ?? "").replace(/\p{RGI_Emoji}/gv, "").match(HIDDEN) ?? [])].map((c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"));
	if (found.length === 0) return null;
	return "Removal rejected: the command or the reason contains hidden characters (U+" + found.join(", U+") + "), so the user would not see what they are asked about. If one belongs to the name of the target, spell it out, for example: "
		+ "$c=[char]::ConvertFromUtf32(0x" + found[0] + "); Remove-Item -LiteralPath \"C:\\folder\\one$" + "{c}two.txt\"";
}

`.replaceAll('\t', tab);
const UNPROVEN = 'It was allowed, but nobody confirmed that with Face ID or the password, so it does not count.';
export const DSH = [
  ['import { basename, dirname, join as pathJoin, resolve as pathResolve } from "node:path";', old => `${old}\nimport { pathToFileURL } from "node:url";\nimport { readFileSync } from "node:fs";\n\n${loader('"')}\nasync function withOwner(request, call, ask) { const lock = await ownersLock(); return lock !== null ? await lock.question(request, call, ask) : ownerLockIsOn() ? "unproven" : await ask(request); }`],
  ['function removalViolation(command) {\n', old => `${readable('\t')}${old}\tconst hidden = hiddenCharacters(command);\n\tif (hidden !== null) return hidden;\n`],
  ['\t\t\tconst violation = removalViolation(args.command);\n', () => '\t\t\tconst violation = removalViolation(args.command) ?? hiddenCharacters(args.reason);\n'],
  // A target that is not written in full belongs to a folder. The guard looked only at the one a session began in, and approved_removal ran in the one DSH was started in.
  ['/** The removal target of a gate exec:', old => String.raw`/** A path that belongs to no folder, because it is written in full. */
const inFull = (path) => /^(?:[a-z]:[\\/]|\\\\)/i.test(path ?? "");
/** Where a call runs: in the folder it names, or in the one its session works in now, which the agent can change. */
function folderOf(agent, args) {
	const events = agent?.session?.snapshotEvents?.() ?? [], said = args?.workdir;
	let own = agent?.session?.header?.cwd;
	for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "working-directory/change") { own = events[i].data.cwd; break; }
	if (typeof said !== "string" || said === "") return own;
	return inFull(said) ? said : own === undefined ? undefined : pathResolve(own, said);
}
/** A call as its question shows it: with its folder if it names one, or if it removes something that is not written in full. */
function withFolder(agent, args, removal) {
	const folder = folderOf(agent, args);
	const needed = Boolean(args?.workdir) || (removal && typeof args?.command === "string" && !inFull(extractTarget(args.command)));
	return needed && folder !== undefined ? { ...args, workdir: folder } : args;
}
${old}`],
  ['\tconst cwd = exec.agent?.session?.header?.cwd;\n', () => '\tconst cwd = folderOf(exec.agent, exec.arguments);\n'],
  ['function runPowerShellOnce(command, signal) {\n', () => 'function runPowerShellOnce(command, signal, cwd) {\n'],
  ['["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, signal });', () => '["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, signal, ...cwd === undefined ? {} : { cwd } });'],
  ['() => runPowerShellOnce(args.command, exec.signal));', () => '() => runPowerShellOnce(args.command, exec.signal, folderOf(exec.agent, exec.arguments)));'],
  ['\tpathJoin(homedir(), ".local", "share", "opencode")\n', () => '\tpathJoin(homedir(), ".local", "share", "opencode"),\n\tOWNER_LOCK\n'],
  ['async function approvalDecision(ctx, exec, req) {', () => 'async function approvalDecision(ctx, exec, req) {\n\treturn await withOwner(req, withFolder(exec.agent, exec.arguments, true), (request) => dispatchApproval(ctx, exec, request));\n}\n\nasync function dispatchApproval(ctx, exec, req) {'],
  ['\t\tconst outcome = await approvalDecision(ctx, exec, req);\n\t\tswitch (outcome) {\n\t\t\tcase "allowed-once":\n\t\t\t\treturn { kind: "allow" };', old => `${old}\n\t\t\tcase "unproven":\n\t\t\t\treturn { kind: "deny", reason: denialText(exec.name, "${UNPROVEN} The target was not touched.") };`],
  ['\t\t\t\tcase "allowed-once":\n\t\t\t\t\treturn await runPowerShellOnce(args.command, exec.signal);', () => `\t\t\t\tcase "allowed-once":\n\t\t\t\t\treturn await runPowerShellOnce(args.command, exec.signal, folderOf(exec.agent, exec.arguments));\n\t\t\t\tcase "unproven":\n\t\t\t\t\tthrow new Error(denialText("approved_removal", "${UNPROVEN} The target was not touched."));`],
  ['\t\tcase "unavailable":\n\t\t\t// Unattended: leave the file untouched', old => `\t\tcase "unproven":\n\t\t\treturn { kind: "deny", reason: denialText(exec.name, "${UNPROVEN} The target was not touched.") };\n${old}`],
  ['\tconst policy = config.policy ?? "ask";\n', old => `${old}
	// owner-lock: DSH's own questions, such as writing outside the project folder, pass through here as well.
	ctx.inject(["approval"], (scope) => {
		const service = scope.approval, ask = service.request;
		const callOf = (req) => { const events = req.agent?.session?.snapshotEvents?.() ?? []; for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "tool/call" && events[i].data.callId === req.callId) { try { return withFolder(req.agent, JSON.parse(events[i].data.arguments), false); } catch { return String(events[i].data.arguments); } } return req.reason ?? req.toolName; };
		service.request = async function (req) { const outcome = await withOwner(req, callOf(req), (request) => ask.call(service, request)); return outcome === "unproven" ? "rejected" : outcome; };
		scope.effect(() => () => { service.request = ask; });
	});
`],
];
export const OPENCODE = [
  ['function removalViolation(command) {\n', old => `${readable('  ')}${old}  const hidden = hiddenCharacters(command);\n  if (hidden !== null) return hidden;\n`],
  ['           const violation = removalViolation(command);\n', () => '           const violation = removalViolation(command) ?? hiddenCharacters(reason);\n'],
  ["import { existsSync, lstatSync, realpathSync } from 'node:fs';", () => "import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';\nimport { homedir } from 'node:os';\nimport { pathToFileURL } from 'node:url';"],
  ["import { basename, dirname, join, resolve } from 'node:path';", old => `${old}\nconst pathJoin = join;\n\n${loader("'")}`],
  ["             await context.ask({permission:'deletion',patterns:[command],always:[],metadata:{reason,command,directory:context.directory}});", () => `             const ask = ({note, text}) => context.ask({permission:'deletion',patterns:note ? [text, note] : [command],always:[],metadata:{reason,command:text ?? command,directory:context.directory}});
             const lock = await ownersLock();
             if (lock === null) { if (ownerLockIsOn()) throw Error('The owner\\'s lock is on, but its program is missing, so nothing can be deleted. The target was not touched.'); await ask({}); }
             else if (await lock.around(/^(?:[a-z]:[\\\\/]|\\\\\\\\)/i.test(scratchTarget ?? '') ? command : {command, workdir:context.directory}, async question => { await ask(question); return 'allowed'; }, {signal:context.abort, about:reason}) !== 'allowed') throw Error('${UNPROVEN} The target was not touched. Leave it untouched and continue the remaining authorized work.');`],
];
export const CONTROL = [
  ["TAILSCALE = r'C:\\Program Files\\Tailscale\\tailscale.exe'\n", old => `${old}NODE = r'C:\\Program Files\\nodejs\\node.exe'
# The owner's lock (owner-lock): Face ID or a password in front of the pages, for every device except the PCs.
LOCK = Path(os.environ.get('LOCALAPPDATA') or Path.home()/'AppData'/'Local')/'owner-lock'
`],
  ['class Runtime:\n', old => `def lock_state():
    """What the switch of the owner's lock says. Only a missing file means off: one that cannot be read counts as on."""
    try:
        state = json.loads((LOCK/'live'/'live.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {'on': False}
    except (OSError, ValueError):
        return {'on': True}
    return state if isinstance(state, dict) and isinstance(state.get('on'), bool) else {'on': True}


def door(service, port):
    """The port to share in the private network for a service: the lock's while it is on, otherwise the service's own."""
    state = lock_state()
    if not state['on']:
        return port
    found = (state.get('doors') or {}).get(service)
    if not isinstance(found, int):
        raise RuntimeError("The owner's lock is on, but it does not say where. The page was not shared.")
    return found


${old}`],
  ["[TAILSCALE, 'serve', '--bg', '--https=8443', 'http://127.0.0.1:4096']", () => `[TAILSCALE, 'serve', '--bg', '--https=8443', f'http://127.0.0.1:{door("opencode", 4096)}']`],
  ['    def ensure_notifier(self):\n', old => `    def ensure_lock(self):
        """While the owner's lock is on, the pages are only reachable through its program, so it has to run."""
        state = lock_state()
        if not state['on'] or not isinstance(state.get('port'), int) or listening(state['port']):
            return False
        with (LOCK/'live'/'lock.log').open('ab') as log:
            subprocess.Popen([NODE, str(LOCK/'app'/'live.mjs'), str(LOCK/'live')], cwd=LOCK/'live', stdin=subprocess.DEVNULL, stdout=log, stderr=log, creationflags=NO_WINDOW)
        return True

${old}`],
  [`    def monitor(self):
        while True:
            try:
`, old => `${old}                self.runtime.ensure_lock()
            except Exception:
                pass
            try:
`],
];
/** The laptop's launcher starts the lock together with its pages, because nothing else runs there all the time. */
export const LAPTOP = [
  ['function Test-Port([int]$port) {\n', old => `# The owner's lock (owner-lock): Face ID or a password in front of these pages, for every device except the PCs.
$Lock = Join-Path (Split-Path $Root) 'AppData\\Local\\owner-lock'

${old}`],
  [`function Start-Address {
    # In the foreground on purpose: this address exists only while this program runs. Tailnet only.
    Start-Part "phone-$Service-address" $Tailscale @('serve', "--https=$($it.Https)", "http://127.0.0.1:$($it.Port)")
}
`, () => `function Start-Address([int]$port) {
    # In the foreground on purpose: this address exists only while this program runs. Tailnet only.
    Start-Part "phone-$Service-address" $Tailscale @('serve', "--https=$($it.Https)", "http://127.0.0.1:$port")
}
function Get-Door {
    # The port to share: the lock's while it is on, otherwise the page's own. 0: it is on but cannot say where, so nothing is shared.
    $state = $null
    foreach ($try in 1..4) {
        if (-not (Test-Path "$Lock\\live\\live.json")) { return $it.Port }
        try { $state = Get-Content "$Lock\\live\\live.json" -Raw | ConvertFrom-Json; break } catch { Start-Sleep -Milliseconds 50 }   # somebody replaces it right now
    }
    if ($state.on -is [bool] -and -not $state.on) { return $it.Port }
    return [int]($state.doors.$Service -as [int])
}
function Start-Lock([int]$door) {
    # One program stands in front of both pages. It ends with the launcher that started it; then the other one starts it again.
    if ($gate -and -not $gate.HasExited) { return }
    $client = New-Object Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1', $door) }
    catch { $script:gate = Start-Part "phone-$Service-lock" $Node @("$Lock\\app\\live.mjs", "$Lock\\live") "$Lock\\live" }
    finally { $client.Dispose() }
}
`],
  [`$address = Start-Address
while (-not $main.HasExited) {
    Start-Sleep -Seconds 3
    if ($address.HasExited) { $address = Start-Address }         # Tailscale itself was restarted
}
`, () => `$address = $null
while (-not $main.HasExited) {
    # The address follows the switch of the owner's lock, without a restart.
    $door = Get-Door
    if ($door -and $door -ne $it.Port) { try { Start-Lock $door } catch { Write-Warning "The lock did not start: $_" } }
    if ($address -and ($address.HasExited -or $door -ne $shared)) {   # HasExited: Tailscale itself was restarted
        Stop-Process -Id $address.Id -Force -ErrorAction SilentlyContinue; $address.WaitForExit()
        $address = $null
    }
    if ($door -and -not $address) { $address = Start-Address $door; $shared = $door }
    Start-Sleep -Seconds 3
}
`],
];

const home = homedir(), option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; };
const base = option('--home') ?? path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'owner-lock'), originals = path.join(base, 'originals'), list = path.join(originals, 'list.json');
/** DSH's guard is a plugin of ours, and those carry the scope of whoever has installed them. */
function dshGuard() {
  const modules = path.join(process.env.APPDATA ?? '', 'npm/node_modules/@deepseek-ai/dsh/node_modules'), scopes = existsSync(modules) ? readdirSync(modules).filter(name => name.startsWith('@')) : [];
  const files = ['@idris', ...scopes].map(scope => path.join(modules, scope, 'dsh-removal-approvals/index.js'));
  return files.find(existsSync) ?? files[0];
}
export const PARTS = [
  { id: 'dsh', name: 'DSH\'s guard', restart: 'DSH', changes: DSH, file: option('--dsh') ?? dshGuard() },
  { id: 'opencode', name: 'OpenCode\'s guard', restart: 'OpenCode', changes: OPENCODE, file: option('--opencode') ?? path.join(home, '.config/opencode/plugins/removal-approvals.js') },
  { id: 'control', name: 'Desktop Controls', restart: 'Desktop Controls', changes: CONTROL, file: option('--control') ?? path.join(home, 'llm-control/phone-control.py') },
  // Only with --only laptop. This is the copy on the desktop, from which llm-control\\laptop\\deploy-laptop.ps1 brings it to the laptop.
  { id: 'laptop', name: 'The launcher of the laptop\'s pages', restart: 'the laptop\'s pages, after llm-control\\laptop\\deploy-laptop.ps1', changes: LAPTOP, file: option('--laptop') ?? path.join(home, 'llm-control/laptop/phone-services.ps1'), later: true },
];
const sum = text => createHash('sha256').update(text).digest('hex'), lines = text => text.replaceAll('\r\n', '\n'), count = (text, piece) => text.split(piece).length - 1;
const like = (original, text) => original.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text;
const has = (text, changes) => changes.every(([place, change]) => count(text, change(place)) === 1);
/** The text with the lock in it: { text }, { done } if it has it already, or { problem }. */
export function patched(source, changes) {
  let text = lines(source);
  if (has(text, changes)) return { done: true };
  if (text.includes('owner-lock')) return { older: true, problem: 'it has only a part of the change, or another version of it' };
  for (const [place, change] of changes) {
    if (count(text, place) !== 1) return { problem: `found ${count(text, place)} times: ${place.trim().slice(0, 70)}` };
    text = text.replace(place, () => change(place));
  }
  return { text: like(source, text) };
}
/** The text without it. Whatever else has changed in the file stays. */
export function unpatched(source, changes) {
  let text = lines(source);
  for (const [place, change] of [...changes].reverse()) {
    if (count(text, change(place)) !== 1) return { problem: `not found as it was put in: ${place.trim().slice(0, 60)}` };
    text = text.replace(change(place), () => place);
  }
  return { text: like(source, text) };
}
/** Does each program know of the lock? After an upgrade one may have lost it. */
export const state = () => PARTS.filter(part => !part.later).map(({ id, name, restart, file, changes }) => ({ id, name, restart, file, there: existsSync(file), knows: existsSync(file) && has(lines(readFileSync(file, 'utf8')), changes) }));

const kept = () => existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : {};
function run(what, only) {
  const steps = [], parts = PARTS.filter(part => only ? only.includes(part.id) : !part.later || (what === 'undo' && existsSync(part.file) && readFileSync(part.file, 'utf8').includes('owner-lock')));
  let bad = false;
  for (const { id, name, file, changes, restart } of parts) {
    if (!existsSync(file)) { console.log(`${name}: not found, ${file}`); bad = true; continue; }
    const source = readFileSync(file, 'utf8');
    if (what === 'undo') {
      if (!lines(source).includes('owner-lock')) { console.log(`${name}: does not have it`); continue; }
      const { text, problem } = unpatched(source, changes), original = kept()[id];
      if (problem) { console.log(`${name}: CANNOT be taken out, ${problem}${original ? `. The original of ${original.date} is ${original.original}` : ''}`); bad = true; continue; }
      steps.push(() => {
        replace(file, text);
        console.log(`${name}: taken out${original ? sum(text) === original.sum ? ', exactly as it was' : ', later changes of others stay' : ''}. Restart ${restart}.`);
        const all = kept(); if (all[id]) { rmSync(all[id].original, { force: true }); delete all[id]; writeFileSync(list, JSON.stringify(all, null, 2)); }
      });
      continue;
    }
    let { text, done, problem, older } = patched(source, changes), from = source;
    // An older version of the change, and nobody has touched the file since: it starts again from the original.
    const before = kept()[id];
    if (older && before?.now === sum(source) && existsSync(before.original)) { from = readFileSync(before.original, 'utf8'); ({ text, problem } = patched(from, changes)); if (what === 'check' && text) { console.log(`${name}: HAS AN OLDER VERSION, and can get this one`); continue; } }
    if (done) { console.log(`${name}: has it`); continue; }
    if (problem) { console.log(`${name}: CANNOT get it, ${problem}`); bad = true; continue; }
    if (what === 'check') { console.log(`${name}: DOES NOT HAVE IT, and can get it`); continue; }
    if (what === 'propose') { steps.push(() => { writeFileSync(`${file}.with-owner-lock`, text); console.log(`${name}: ${file}.with-owner-lock`); }); continue; }
    steps.push(() => {
      mkdirSync(originals, { recursive: true });
      const original = path.join(originals, `${id}-${path.basename(file)}`), all = kept();
      writeFileSync(original, from); all[id] = { file, original, sum: sum(from), now: sum(text), date: new Date().toISOString().slice(0, 10) }; writeFileSync(list, JSON.stringify(all, null, 2));
      replace(file, text); console.log(`${name}: has it now. Restart ${restart}.`);
    });
  }
  if (bad) { console.log(what === 'check' ? '' : 'Nothing was changed.'); return 1; }
  for (const step of steps) step();
  return 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const what = process.argv[2];
  if (!['check', 'propose', 'apply', 'undo'].includes(what)) { console.error('check, propose, apply or undo'); process.exit(2); }
  process.exit(run(what, option('--only')?.split(',')));
}
