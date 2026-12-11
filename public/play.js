const socket = io();
const $ = (id) => document.getElementById(id);
const SHAPES = ['▲', '◆', '●', '■'];
let tick = null, session = JSON.parse(sessionStorage.getItem('kh') || 'null');

function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }

function renderQuestion(q, remaining, answered) {
  $('qmeta').textContent = `Question ${q.index + 1} of ${q.total}`;
  $('qtext').textContent = q.question;
  $('opts').innerHTML = '';
  q.options.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = `opt c${i}`;
    b.innerHTML = `<span class="shape">${SHAPES[i]}</span><span></span>`;
    b.lastChild.textContent = t;
    b.onclick = () => { socket.emit('player:answer', i); show('sent'); };
    $('opts').appendChild(b);
  });
  clearInterval(tick);
  const end = Date.now() + remaining * 1000;
  const upd = () => { $('timer').textContent = Math.max(0, Math.ceil((end - Date.now()) / 1000)); };
  upd(); tick = setInterval(upd, 250);
  show(answered ? 'sent' : 'q');
}

fetch('/config').then(r => r.json()).then(c => {
  c.teams.forEach(t => {
    const o = document.createElement('option');
    o.value = t.id; o.textContent = `${t.name} – ${t.lead}`;
    $('team').appendChild(o);
  });
});

$('joinBtn').onclick = () => {
  $('err').textContent = '';
  socket.emit('player:join', { pin: $('pin').value, name: $('name').value, team: $('team').value }, (r) => {
    if (r.error) return ($('err').textContent = r.error);
    session = { pin: r.pin, token: r.token };
    sessionStorage.setItem('kh', JSON.stringify(session));
    $('hello').textContent = r.name;
    show('wait');
  });
};
['pin', 'name'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') $('joinBtn').click(); }));

function tryRejoin() {
  if (!session) return;
  socket.emit('player:rejoin', session, (r) => {
    if (r.error) { sessionStorage.removeItem('kh'); session = null; return show('join'); }
    $('hello').textContent = r.name;
    if (r.state === 'question' && r.question) renderQuestion(r.question, r.remaining, r.answered);
    else if (r.state === 'lobby') show('wait');
  });
}
socket.on('connect', tryRejoin);

socket.on('question', (q) => renderQuestion(q, q.seconds, false));

socket.on('result', (r) => {
  clearInterval(tick);
  const s = $('res');
  s.className = 'screen active ' + (!r.answered ? 'neutral' : r.correct ? 'good' : 'bad');
  $('resTitle').textContent = !r.answered ? "Time's up!" : r.correct ? 'Correct!' : 'Incorrect';
  $('resSub').textContent = r.correct ? `+${r.gained} points${r.streak >= 3 ? ` · 🔥 ${r.streak} streak` : ''}` : `Answer: ${r.correctText}`;
  $('resRank').textContent = `You're #${r.rank} of ${r.of} with ${r.score} points · ${r.team} is #${r.teamRank} of ${r.teamCount} teams`;
  document.querySelectorAll('.screen').forEach(x => { if (x !== s) x.classList.remove('active'); });
});

socket.on('final', (r) => {
  $('finRank').textContent = `You finished #${r.rank} of ${r.of}`;
  $('finScore').textContent = `${r.score} points`;
  show('fin');
});
socket.on('ended', () => { sessionStorage.removeItem('kh'); show('gone'); });
