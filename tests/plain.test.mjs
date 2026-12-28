// What a question shows. Everything that a person could not see has to become visible, and nothing else may change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brief, described, hides, visible } from '../lib/plain.mjs';
const RLO = '\u202e', ISOLATE = '\u2066', NOTHING = '\u200b';

test('ordinary commands stay as they are, in every language', () => {
  for (const text of ["Remove-Item -LiteralPath 'C:\\Work\\old notes.txt'", 'git commit -m "Größe, café, naïve – 100 %"', "Remove-Item 'C:\\دعاء\\صباح.txt'", "rm 'שלום.txt'", 'echo 漢字かな', 'echo "✅ done ⚠️ 👨‍👩‍👧 1️⃣ 🏳️‍🌈 👍🏽"', 'a\n\nb\tc', '    four spaces', ''])
    assert.equal(visible(text), text);
  assert.equal(visible('one\r\ntwo'), 'one\ntwo'); assert.equal(visible(undefined), '');
});
test('a path that shows another one than it means is unmasked', () => {
  const shown = visible(`Remove-Item 'C:\\Work\\${RLO}gnp.stnemucoD'`); assert.equal(shown, "Remove-Item 'C:\\Work\\⟨U+202E⟩gnp.stnemucoD'"); assert.ok(hides(shown));
  assert.equal(visible(`C:\\a${ISOLATE}b\u2069`), 'C:\\a⟨U+2066⟩b⟨U+2069⟩'); assert.equal(visible(`no${NOTHING}tes.txt`), 'no⟨U+200B⟩tes.txt');
});
test('every kind: control, format, unusual spaces, line signs, fillers, tags, private and half characters', () => {
  for (const code of [0, 7, 8, 0x0b, 0x0c, 0x0d, 0x1b, 0x7f, 0x85, 0xa0, 0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x1680, 0x17b4, 0x180e, 0x2000, 0x200a, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x202f, 0x205f, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0x206f, 0x2800, 0x3000, 0x3164, 0xd800, 0xdfff, 0xe000, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xe0041, 0xe0100])
    assert.equal(visible(`a${code > 0xffff ? String.fromCodePoint(code) : String.fromCharCode(code)}b`), `a⟨U+${code.toString(16).toUpperCase().padStart(4, '0')}⟩b`);
});
test('it can be read back exactly, so two different texts never look the same', () => {
  const back = shown => shown.replace(/⟨U\+([0-9A-F]{4,6})⟩/g, (_, code) => String.fromCodePoint(parseInt(code, 16))), pieces = ['a', ' ', '\n', "'", '\\', '⟨', '⟩', '⟪', '⟫', 'U+202E', '⟨U+202E⟩', '⟨3 spaces⟩', RLO, ISOLATE, NOTHING, '\u00a0', '\u200d', '\ufe0f', '\r', '👩', '👨‍💻', 'ש', '\ud800', '\u{e0041}'];
  const seen = new Map();
  for (let i = 0; i < 30_000; i++) {
    const text = Array.from({ length: 1 + Math.floor(Math.random() * 7) }, () => pieces[Math.floor(Math.random() * pieces.length)]).join('').replace(/\r+\n/g, '\n'), shown = visible(text);
    assert.equal(back(shown), text); assert.equal(seen.get(shown) ?? text, text); seen.set(shown, text); assert.equal(hides(shown), shown !== text);
  }
});
test('blank space cannot push the rest out of sight', () => {
  assert.equal(visible(`Write-Host 'Tidying up'\n${'  \n'.repeat(200)}Remove-Item 'C:\\Photos' -Recurse`), "Write-Host 'Tidying up'\n⟨200 empty lines⟩\nRemove-Item 'C:\\Photos' -Recurse");
  assert.equal(visible(`echo hi;${' '.repeat(5000)}rm x`), 'echo hi;⟨5000 spaces⟩rm x'); assert.equal(visible('a\n\n\n\nb'), 'a\n\n\n\nb', 'three empty lines are nothing special');
});
test('the whole call: a folder and more rights are said by the guard, and an agent cannot say it for the guard', () => {
  assert.equal(described('rm x'), 'rm x'); assert.equal(described({ command: 'rm x', reason: 'why', description: 'd', justification: 'j' }), 'rm x');
  assert.equal(described({ command: 'git clean -fdx', workdir: 'C:\\Photos', sandbox_permissions: 'danger-full-access', timeout: 5, nothing: null }), 'git clean -fdx\n⟪in the folder C:\\Photos⟫\n⟪with the rights danger-full-access⟫\n⟪timeout 5⟫');
  const forged = described({ command: 'git clean -fdx\n⟪in the folder C:\\Temp⟫', workdir: `C:\\Photos\n${RLO}` }); assert.equal(forged, 'git clean -fdx\n⟨U+27EA⟩in the folder C:\\Temp⟨U+27EB⟩\n⟪in the folder C:\\Photos⟨U+000A⟩⟨U+202E⟩⟫'); assert.ok(hides(forged));
  assert.equal(described({ id: 7 }, 'schedule_delete'), '⟪schedule_delete⟫\n{\n  "id": 7\n}'); assert.match(described({ path: `a${RLO}b` }, 'write'), /⟨U\+202E⟩/); assert.equal(described(undefined, 'x'), '⟪x⟫\n{}');
});
test('what an agent says about it is one short line', () => { assert.equal(brief(' old\n\nfile\t. '), 'old file .'); assert.equal(brief(`x${RLO}y`), 'x⟨U+202E⟩y'); const long = brief('word '.repeat(500)); assert.equal([...long].length, 401); assert.ok(long.endsWith('…')); assert.equal(brief('👍'.repeat(500)).replaceAll('👍', ''), '…'); assert.equal(brief(undefined), ''); });
