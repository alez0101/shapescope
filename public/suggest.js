// "Suggest an idea" dialog, shared by the home page and the builder.
// Any element with data-suggest opens it.
const html = `
<div id="sgModal" class="modal" hidden>
  <div class="card sg">
    <h2>Help make Shapescope better</h2>
    <div class="seg" id="sgKind">
      <button data-kind="idea" class="on">💡 An idea</button>
      <button data-kind="bug">🐞 Something broke</button>
    </div>
    <textarea id="sgText" maxlength="1000" rows="5" placeholder="What would make it more fun?"></textarea>
    <input id="sgName" maxlength="40" placeholder="Your name (optional)" autocomplete="name">
    <input id="sgHp" tabindex="-1" autocomplete="off" aria-hidden="true" class="hp">
    <p class="fine">Your device type is sent along to help fix problems.</p>
    <div class="seg"><button id="sgCancel" class="cancel">Cancel</button><button id="sgSend" class="big">Send</button></div>
    <p id="sgMsg" class="fine"></p>
  </div>
</div>`;
document.body.insertAdjacentHTML('beforeend', html);

const $ = (id) => document.getElementById(id);
let kind = 'idea';
const PH = { idea: 'What would make it more fun?', bug: 'What happened? What were you trying to do?' };

$('sgKind').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  kind = b.dataset.kind;
  $('sgKind').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  $('sgText').placeholder = PH[kind];
});
function open() {
  $('sgMsg').textContent = '';
  $('sgSend').disabled = false;
  $('sgModal').hidden = false;
  setTimeout(() => $('sgText').focus(), 50);
}
const close = () => ($('sgModal').hidden = true);
$('sgCancel').onclick = close;
$('sgModal').addEventListener('click', (e) => { if (e.target.id === 'sgModal') close(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-suggest]')) { e.preventDefault(); open(); } });

$('sgSend').onclick = async () => {
  const text = $('sgText').value.trim();
  if (text.length < 3) { $('sgMsg').textContent = 'Type a few words first.'; return; }
  $('sgSend').disabled = true;
  $('sgMsg').textContent = 'Sending…';
  const room = new URLSearchParams(location.search).get('room') || '';
  try {
    const r = await fetch('/api/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, text, name: $('sgName').value.trim(), room, page: location.pathname, hp: $('sgHp').value }),
    });
    if (r.status === 429) { $('sgMsg').textContent = 'Thanks! That is a lot of ideas. Try again in a little while.'; $('sgSend').disabled = false; return; }
    if (!r.ok) throw new Error();
    $('sgText').value = '';
    $('sgMsg').textContent = '✅ Sent. Thank you!';
    setTimeout(close, 1400);
  } catch {
    $('sgMsg').textContent = 'That did not send. Check your connection and try again.';
    $('sgSend').disabled = false;
  }
};
