// Makes the owner's password entry from a file, without ever showing the password or anything that gives it away.
//
//   node set-password.mjs <settings.json> <file with the password>          check it and save the entry
//   node set-password.mjs <settings.json> <file with the password> --look   only say what is wrong with the file
//
// Saved is a salt and a public key (lib/proof.mjs). The password cannot be read from them, only guessed, slowly.
import { readFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { ITERATIONS, certProblem, passwordEntry } from './lib/proof.mjs'; import { Owners } from './lib/owners.mjs';

/** The password in these bytes, and what somebody could stumble over. */
export function read(data) {
  const notes = []; let text;
  if (data[0] === 0xff && data[1] === 0xfe) { text = data.subarray(2).toString('utf16le'); notes.push('saved as UTF-16'); }
  else if (data[0] === 0xfe && data[1] === 0xff) { text = Buffer.from(data.subarray(2)).swap16().toString('utf16le'); notes.push('saved as UTF-16'); }
  else { text = new TextDecoder('utf-8', { fatal: false }).decode(data); if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) notes.push('an invisible mark at the start was left out'); }
  if (text.includes('\uFFFD')) return { problem: 'the file has characters that cannot be read', notes };
  const ends = /(\r\n|\n|\r)+$/.exec(text)?.[0] ?? ''; if (ends) { text = text.slice(0, -ends.length); notes.push('a line end after the password was left out'); }
  if (/[\r\n]/.test(text)) return { problem: 'the file has more than one line', notes };
  if (text === '') return { problem: 'the file is empty', notes };
  if (text !== text.trim()) return { problem: 'there is a space before or after the password', notes };
  if (/[\p{Cc}\p{Cf}]/u.test(text)) return { problem: 'the password has an invisible character in it', notes };
  if (/[^\x20-\x7e]/.test(text)) notes.push('it has letters or signs that not every keyboard has');
  if (/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026]/.test(text)) notes.push('it has a curly quote or a long dash, which a text program may have put there by itself');
  return { password: text, notes };
}
/** How it stands up to somebody who has the entry and can guess for as long as they like. Says a class, never a length. */
export const strong = password => { const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(kind => kind.test(password)).length, different = new Set(password).size; return (password.length >= 16 && different >= 8) || (password.length >= 12 && kinds >= 3 && different >= 8); };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , settingsFile, file, look] = process.argv, settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
  const { password, problem, notes } = read(readFileSync(file)); for (const note of notes) console.log(`note: ${note}`);
  if (problem) { console.log(`PROBLEM: ${problem}. Nothing was saved.`); process.exit(1); }
  console.log(strong(password) ? 'strength: fine, also against slow guessing' : 'strength: SHORT OR SIMPLE. It works, but somebody with the entry could find it by guessing for a long time.');
  if (look === '--look') process.exit(0);
  const owners = new Owners(settings.data), entry = passwordEntry(password); owners.write({ ...owners.read(), rpId: settings.rpId, origins: settings.origins, password: entry, passwordSet: new Date().toISOString() });
  // Try it once the way a page does: the right one opens, one letter more does not.
  const { byPassword } = await import('./tests/pretend.mjs'), saved = owners.read(), works = certProblem(byPassword(saved, password).cert, saved) === '', refuses = certProblem(byPassword(saved, `${password}x`).cert, saved) === 'wrong password';
  console.log(works && refuses ? `saved in ${owners.file}; the right one opens it, a wrong one does not (${ITERATIONS.toLocaleString('en')} rounds)` : 'FAILED: the saved entry does not fit'); process.exit(works && refuses ? 0 : 1);
}
