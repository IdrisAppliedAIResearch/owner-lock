// The guards of this PC as the tests need them, whatever version of the lock's change is installed at the moment.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PARTS, patched, unpatched } from '../install/guards.mjs';
const list = path.join(process.env.LOCALAPPDATA ?? '', 'owner-lock/originals/list.json');
const kept = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : {};
export const part = id => PARTS.find(p => p.id === id);
export const there = (...ids) => ids.every(id => existsSync(part(id).file));

/** Without the lock's change. */
export function plain(id) {
  const { file, changes } = part(id), now = readFileSync(file, 'utf8'), state = patched(now, changes);
  return state.done ? unpatched(now, changes).text : state.older ? readFileSync(kept[id].original, 'utf8') : now;
}
/** With the change as it is in this folder. */
export function current(id) {
  const { text, problem } = patched(plain(id), part(id).changes);
  if (!text) throw new Error(`${part(id).name}: ${problem}`);
  return text;
}
