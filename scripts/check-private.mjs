// Keeps secrets and private details out of git. Runs before every commit (.githooks) and in CI.
//   node scripts/check-private.mjs                  every file that git tracks
//   node scripts/check-private.mjs --staged         what is about to be committed, and by whom
//   node scripts/check-private.mjs --message FILE   a commit message
//   node scripts/check-private.mjs --since COMMIT   only the lines added since then; with --staged: --added.
//                                                   For a fork, where all the rest is someone else's.
// Looks for the shapes below, and for your own words: one per line (names, hosts, addresses) in a file called
// .private-words, here or in a folder above. "name*" also finds longer words. It says where something is, never what.
// .private-allow lists exact matches that are fine, such as the address ranges in a test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SHAPES = {
  'private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  'access token': /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,}|hf_[A-Za-z0-9]{30,}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|tskey-[\w-]{10,})/g,
  'password or key in text': /(?:password|passwd|secret|api[_-]?key|(?:auth|access)[_-]?token)["']?\s*[:=]\s*["'](?!example|your|test|placeholder)[^"'\s$<{%]{12,}["']/gi,
  'tailnet name': /\b(?!your-|example)[\w-]+(?<!example|your-tailnet)\.ts\.net\b/gi,
  'Tailscale address': /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g,
  'home network address': /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g,
  'MAC address': /\b(?!00[:-]00[:-]5e|ff[:-]ff|(?:00[:-]){5}00)(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi,
  'home folder': /(?:[a-z]:[\\/]+users|\/(?:home|Users))[\\/]+(?!(?:me|you|user|name|public|example|runner|node)\b)[\w.-]+/gi,
  'e-mail address': /\b(?!noreply@|git@)[\w.%+-]+@(?!example\.|users\.noreply\.github\.com)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|dev|edu|gov|co)\b/gi,
};

const git = (...args) => execFileSync('git', args, { maxBuffer: 2 ** 30 });
const lines = file => fs.readFileSync(file, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));

function ownWords() {
  for (let folder = process.cwd(); ; folder = path.dirname(folder)) {
    const file = path.join(folder, '.private-words');
    if (fs.existsSync(file)) return lines(file);
    if (folder === path.dirname(folder)) return [];
  }
}
const PUBLIC = 'idrisappliedairesearch@gmail.com';      // the contact for the commercial license
const words = ownWords(), allowed = new Set([PUBLIC, ...fs.existsSync('.private-allow') ? lines('.private-allow') : []]);
const pattern = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*$/, '[A-Za-z0-9]*');
if (words.length) SHAPES['your own word'] = new RegExp(`(?<![A-Za-z0-9])(?:${words.sort((a, b) => b.length - a.length).map(pattern).join('|')})(?![A-Za-z0-9])`, 'gi');

const found = [];
function look(place, data, first = 1) {
  const binary = data.subarray(0, 8000).includes(0), text = data.toString(binary ? 'latin1' : 'utf8');
  for (const [kind, shape] of Object.entries(SHAPES)) {
    if (binary && kind !== 'your own word') continue;
    for (const match of text.matchAll(shape)) if (!allowed.has(match[0])) found.push(`${place}${binary ? '' : `:${first - 1 + text.slice(0, match.index).split('\n').length}`}: ${kind}`);
  }
}

function lookAtAdded(...range) {
  let name = '', header = false, line = 0;
  for (const text of git('diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', ...range).toString().split('\n')) {
    if (text.startsWith('--- ')) header = true;
    else if (header && text.startsWith('+++ ')) { name = text.slice(6).trimEnd(); header = false; look('file name', Buffer.from(name)); }
    else if (text.startsWith('@@')) line = Number(/\+(\d+)/.exec(text)[1]);
    else if (text.startsWith('+')) look(name, Buffer.from(text.slice(1)), line++);
  }
}

const args = process.argv.slice(2), after = option => args.includes(option) ? args[args.indexOf(option) + 1] : undefined;
const names = (...command) => git(...command, '-z').toString().split('\0').filter(Boolean);
const message = after('--message'), since = after('--since'), staged = args.includes('--staged');
if (message) look('commit message', fs.readFileSync(message));
else {
  const range = since ? [since, 'HEAD'] : args.includes('--added') ? ['--cached'] : null;
  if (range) lookAtAdded(...range);
  else for (const name of staged ? names('diff', '--cached', '--name-only', '--diff-filter=ACMR') : names('ls-files')) {
    look(name, staged ? git('show', `:${name}`) : fs.readFileSync(name));
    look('file name', Buffer.from(name));
  }
  const ours = range && new Set(names('diff', '--name-only', '--diff-filter=A', ...range));
  for (const name of names('ls-files', '--cached', '--ignored', '--exclude-standard')) if (!ours || ours.has(name)) found.push(`${name}: .gitignore says this file stays out`);
  if (staged) look('your git name and e-mail (git config user.email)', git('var', 'GIT_AUTHOR_IDENT'));
}
for (const line of new Set(found)) console.error(line);
if (found.length) { console.error('Private details found. Take them out, or add an exact harmless match to .private-allow.'); process.exit(1); }
if (!message) console.log(`nothing private found${words.length ? `, checked for ${words.length} words of your own` : ''}`);
