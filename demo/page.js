// A page of an ordinary program. The lock in front of it adds `window.ownerLock`; the page itself was not made for it.
const list = document.querySelector('#questions'), template = document.querySelector('#card');
let cards = [];

const send = async body => {
  const answer = await fetch('/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), value = await answer.json();
  if (!answer.ok) throw new Error(value.error);
  return value.answer;
};
function show({ why, text, request }) {
  const card = template.content.firstElementChild.cloneNode(true), $ = name => card.querySelector(name), buttons = card.querySelectorAll('button');
  $('.why').textContent = why; window.ownerLock.write($('pre'), text);      // like textContent, but letters from right to left cannot swap the parts of a path
  const answer = async allow => {
    for (const button of buttons) button.disabled = true;
    $('.said').textContent = ''; $('.said').classList.remove('bad');
    try {
      // This line is all it takes. It asks for Face ID or the password, unless that was done a moment ago, and signs
      // exactly this text. `shown` is what the person saw: the lock refuses if the text is not in it.
      const proof = allow ? await window.ownerLock.approve({ request, text, shown: card.textContent }) : undefined;
      $('.said').textContent = await send({ request, allow, proof }); card.classList.add('answered');
    } catch (problem) { $('.said').textContent = problem.message; $('.said').classList.add('bad'); for (const button of buttons) button.disabled = false; }
  };
  $('.no').onclick = () => answer(false); $('.yes').onclick = () => answer(true);
  return { card, request, said: $('.said') };
}
async function load() { const questions = await (await fetch('/questions')).json(); cards = questions.map(show); list.replaceChildren(...cards.map(({ card }) => card)); }

// What any program on the PC can do: reach the page's own address and say yes.
document.querySelector('#agent').onclick = async () => {
  const next = cards.find(({ card }) => !card.classList.contains('answered')); if (!next) return;
  try { next.said.textContent = await send({ request: next.request, allow: true }); } catch (problem) { next.said.textContent = problem.message; next.said.classList.add('bad'); }
};
document.querySelector('#again').onclick = load;
load();
