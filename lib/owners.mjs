// owners.json: the public keys of the owner. Lives outside every repository and outside OneDrive.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { patiently, replace } from './replace.mjs';

export class Owners {
  #seen = ''; #value = {};
  constructor(folder) { this.file = path.join(folder, 'owners.json'); }
  /** Read again only when the file has changed. A file that is missing or damaged lets nobody in. */
  read = () => {
    try {
      patiently(() => {
        const { mtimeMs, size } = statSync(this.file), now = `${mtimeMs} ${size}`;
        if (now === this.#seen) return;
        this.#value = JSON.parse(readFileSync(this.file, 'utf8'));
        this.#seen = now;
      }, 200);
    } catch { this.#value = {}; this.#seen = ''; }
    return this.#value;
  };
  write(value) { replace(this.file, JSON.stringify(value, null, 2)); }
}
