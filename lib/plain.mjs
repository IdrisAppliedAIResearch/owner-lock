// What a question shows, and exactly this is signed: the whole call, with everything visible that a person could not see.
// So nobody can say yes to something that was hidden from them.
//
//   ⟨U+202E⟩                  a character without a picture of its own, such as one that turns the reading direction around
//   ⟨40 empty lines⟩          more blank space than a text needs. It could push the rest out of sight
//   ⟪in the folder C:\work⟫   said by the guard, not by the agent
//
// These four signs always get a name when an agent writes them. So a ⟨ stands only where something was hidden, and an agent
// cannot imitate the guard.
const HIDDEN = /[[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800⟨⟩⟪⟫]--[ \t\n]]/v;
// An emoji may be made of several parts that nobody sees one by one. Whole ones stay.
const EVERY = /\p{RGI_Emoji}|[[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800⟨⟩⟪⟫]--[ \t\n]]/gv;
const named = character => `⟨U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

export function visible(text) {
  return String(text ?? '').replaceAll('\r\n', '\n')
    .replace(EVERY, part => [...part].length === 1 && HIDDEN.test(part) ? named(part) : part)
    .replace(/\n([ \t]*\n){4,}/g, run => `\n⟨${run.split('\n').length - 2} empty lines⟩\n`)
    .replace(/[ \t]{60,}/g, run => `⟨${run.length} spaces⟩`);
}
/** Whether something was hidden in a text of this form. */
export const hides = shown => shown.includes('⟨');
/** What an agent says about its question, in one short line: a longer one could push the question itself out of sight. */
export function brief(text, most = 400) {
  const characters = [...visible(text).replace(/\s+/g, ' ').trim()];
  return characters.length > most ? `${characters.slice(0, most).join('')}…` : characters.join('');
}

const OPTIONS = { workdir: 'in the folder', sandbox_permissions: 'with the rights' };
const WORDS = new Set(['command', 'description', 'justification', 'reason']);      // the agent's own words stand elsewhere
/**
 * All that decides what happens: the command with its options, or the tool with everything it gets.
 * @param call a command, or the arguments of a tool
 */
export function described(call, tool = '') {
  if (typeof call === 'string') return visible(call);
  if (typeof call?.command !== 'string') return `${tool ? `⟪${visible(tool)}⟫\n` : ''}${visible(JSON.stringify(call ?? {}, null, 2))}`;
  const options = Object.entries(call).filter(([name, value]) => !WORDS.has(name) && value !== undefined && value !== null);
  return [visible(call.command), ...options.map(([name, value]) => `⟪${OPTIONS[name] ?? visible(name)} ${visible(typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('\n', named('\n'))}⟫`)].join('\n');
}
