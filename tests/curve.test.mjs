// The page works out a point on the curve by itself. It has to agree with Node, for ordinary and for awkward numbers.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { createECDH, randomBytes } from 'node:crypto'; import { readFileSync } from 'node:fs'; import path from 'node:path';
const source = readFileSync(path.join(import.meta.dirname, '../web/lock.js'), 'utf8'), from = source.indexOf('  const P = 0x'), to = source.indexOf('  const number = data'); assert.ok(from > 0 && to > from);
const point = new Function(`${source.slice(from, to)}; return point;`)(), N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n, hex = n => n.toString(16).padStart(64, '0');
const check = d => { const pair = createECDH('prime256v1'); pair.setPrivateKey(Buffer.from(hex(d), 'hex')); assert.equal(`04${point(d).map(hex).join('')}`, pair.getPublicKey('hex'), hex(d)); };
test('awkward numbers', () => { for (const d of [1n, 2n, 3n, 4n, 5n, 15n, 16n, 1n << 128n, (1n << 128n) - 1n, 1n << 255n, N / 2n, N / 2n + 1n, N - 3n, N - 2n, N - 1n]) check(d); });
test('300 random numbers', () => { for (let i = 0; i < 300; i++) check(BigInt(`0x${randomBytes(32).toString('hex')}`) % (N - 1n) + 1n); });
