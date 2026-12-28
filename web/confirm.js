// The lock's own page for open questions. It works for every guard, whatever page asked first.
(() => {
  'use strict';
  const main = document.querySelector('main'), cards = new Map();
  let empty = null;

  const card = question => {
    const box = document.createElement('section'), $ = name => box.querySelector(name);
    box.className = 'ol-card';
    box.innerHTML = `<p class="ol-about"></p><p class="ol-careful" role="note" hidden>Careful: this contains hidden characters. They are shown as <b>⟨ ⟩</b>. Deny it if you did not expect them.</p>
      <div class="ol-text"><pre tabindex="0" aria-label="What would run"></pre></div><p class="ol-code"></p><p class="ol-say" role="status"></p>
      <div class="ol-yesno"><button type="button">Deny</button><button type="button" class="yes">Allow</button></div>`;
    $('.ol-about').textContent = question.about;
    $('.ol-careful').hidden = !question.text.includes('⟨');
    $('.ol-code').textContent = question.code;
    window.ownerLock.write($('pre'), question.text);
    // While there is more to read than fits, the lower edge fades out.
    const text = $('pre'), measure = () => $('.ol-text').classList.toggle('more', text.scrollHeight - text.scrollTop - text.clientHeight > 4);
    text.addEventListener('scroll', measure, { passive: true });
    new ResizeObserver(measure).observe(text);
    const buttons = box.querySelectorAll('button');
    buttons.forEach((button, i) => {
      button.onclick = async () => {
        for (const b of buttons) b.disabled = true;
        $('.ol-say').textContent = '';
        try { await window.ownerLock.answer(question, i === 1); } catch (problem) {
          $('.ol-say').textContent = problem.message;
          for (const b of buttons) b.disabled = false;
        }
      };
    });
    return box;
  };
  const show = open => {
    for (const [id, box] of cards) if (!open.some(q => q.request === id)) { box.remove(); cards.delete(id); }
    for (const q of open) if (!cards.has(q.request)) { cards.set(q.request, card(q)); main.append(cards.get(q.request)); }
    if (!open.length && !empty) {
      empty = document.createElement('p');
      empty.className = 'ol-none';
      empty.textContent = 'No open questions';
      main.append(empty);
    } else if (open.length && empty) { empty.remove(); empty = null; }
  };
  const follow = async () => { try { show(await window.ownerLock.questions()); } catch {} setTimeout(follow, 1000); };
  window.ownerLock.ready.then(follow);
})();
