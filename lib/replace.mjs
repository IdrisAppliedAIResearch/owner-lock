// Replacing a file in one step, so that nobody ever reads half of it. Windows refuses that while somebody has the old one
// open, and refuses to open it while it is being replaced. Both last for a moment only, so both sides try again.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const BUSY = ['EPERM', 'EACCES', 'EBUSY'], wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Does something, again and again for as long as somebody else is in the way. */
export function patiently(act, ms = 2000) {
  for (const end = Date.now() + ms; ;) {
    try { return act(); } catch (error) {
      if (!BUSY.includes(error.code) || Date.now() > end) throw error;
      wait(15);
    }
  }
}
export const rename = (from, to, ms) => patiently(() => renameSync(from, to), ms);
export function replace(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  patiently(() => writeFileSync(`${file}.new`, text));
  try { rename(`${file}.new`, file, 1000); } catch (error) {
    // Somebody reads it without a pause. Everybody allows writing it in place, and whoever meets half of it looks again.
    if (!BUSY.includes(error.code)) throw error;
    patiently(() => writeFileSync(file, text));
    rmSync(`${file}.new`, { force: true });
  }
}
