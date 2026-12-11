const socket = io();
const $ = (id) => document.getElementById(id);
const SHAPES = ['▲', '◆', '●', '■'];
let tick = null, total = 0, gamePin = '';

function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

fetch('/config').then(r => r.json()).then(c => {
  if (c.hostKeyRequired) $('key').style.display = '';
  $('secs').value = c.seconds; $('secs').min = c.minSeconds; $('secs').max = c.maxSeconds;
});

$('create').onclick = () => {
  socket.emit('host:create', $('key').value, (r) => {
    if (r.error) return ($('err').textContent = r.error);
    gamePin = r.pin;
    $('pinBig').textContent = r.pin;
    $('joinUrl').textContent = location.host;
    show('lobby');
  });
};
socket.on('lobby', (names) => {
  $('pcount').textContent = names.length;
  $('names').innerHTML = names.map(n => `<span>${esc(n.name)}<span class="tag">${esc(n.team)}</span></span>`).join('');
  $('start').disabled = names.length === 0;
});
$('start').onclick = () => {
  const min = Number($('secs').min), max = Number($('secs').max);
  const s = Math.min(max, Math.max(min, Math.round(Number($('secs').value)) || 30));
  $('secs').value = s;
  socket.emit('host:start', { seconds: s });
};
$('skip').onclick = () => socket.emit('host:skip');
$('next').onclick = () => socket.emit('host:next');

socket.on('question', (q) => {
  total = 0;
  $('qmeta').textContent = `${q.product} · ${q.topic} — Question ${q.index + 1} of ${q.total}`;
  $('qtext').textContent = q.question;
  $('ans').textContent = '0';
  $('opts').innerHTML = q.options.map((t, i) =>
    `<div class="opt c${i}"><span class="shape">${SHAPES[i]}</span><span>${esc(t)}</span><span class="count"></span></div>`).join('');
  $('board').innerHTML = '';
  $('next').style.display = 'none';
  $('skip').style.display = '';
  clearInterval(tick);
  const end = Date.now() + q.seconds * 1000;
  const upd = () => { $('timer').textContent = Math.max(0, Math.ceil((end - Date.now()) / 1000)); };
  upd(); tick = setInterval(upd, 250);
  show('question');
});
socket.on('answered', (a) => { $('ans').textContent = `${a.answered}/${a.total}`; });

socket.on('reveal', (r) => {
  clearInterval(tick);
  document.querySelectorAll('#opts .opt').forEach((el, i) => {
    el.classList.toggle('dim', i !== r.correct);
    el.classList.toggle('right', i === r.correct);
    el.querySelector('.count').textContent = r.counts[i];
  });
  $('board').innerHTML = '<div class="cols"><div class="board"><h2>Top 3 Players</h2>' + r.board.map(b =>
    `<div class="row r${b.rank}"><span>${b.rank}. ${esc(b.name)}${b.streak >= 3 ? ' 🔥' : ''}<span class="tag">${esc(b.team)}</span></span><span>${b.score}</span></div>`).join('') +
    '</div><div class="board"><h2>Top 3 Teams <span class="tag">(average score)</span></h2>' + r.teams.map(t =>
    `<div class="row r${t.rank}"><span>${t.rank}. ${esc(t.name)}<span class="tag">${t.players} player${t.players === 1 ? '' : 's'}</span></span><span>${t.score}</span></div>`).join('') + '</div></div>';
  $('skip').style.display = 'none';
  $('next').textContent = r.last ? 'Final results' : 'Next question';
  $('next').style.display = '';
});

socket.on('final', (r) => {
  const top = r.board.slice(0, 3);
  const order = [1, 0, 2].filter(i => top[i]);
  $('podium').innerHTML = order.map(i => `<div class="p${i + 1}"><span class="rk">${i + 1}</span><div class="box"><span>${esc(top[i].name)}</span><span>${top[i].score}</span></div></div>`).join('');
  const tt = r.teams.slice(0, 3);
  $('tpodium').innerHTML = [1, 0, 2].filter(i => tt[i]).map(i => `<div class="p${i + 1}"><span class="rk">${i + 1}</span><div class="box"><span>${esc(tt[i].name)}</span><span>${tt[i].score} avg</span></div></div>`).join('');
  $('fboard').innerHTML = r.board.slice(3, 10).map(b =>
    `<div class="row"><span>${b.rank}. ${esc(b.name)}</span><span>${b.score}</span></div>`).join('');
  results = r;
  show('final');
});

let results = null;
// Prefix cells that spreadsheets could treat as formulas, then CSV-quote.
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};
$('download').onclick = () => {
  if (!results) return;
  const n = results.total;
  const head = ['Game PIN', 'Rank', 'Nickname', 'Team', 'Total Score', 'Correct', 'Incorrect or Unanswered', 'Accuracy %']
    .concat(Array.from({ length: n }, (_, i) => `Q${i + 1}`));
  const rows = results.detailed.map(p => [
    gamePin, p.rank, p.name, p.team, p.score, p.correct, n - p.correct, Math.round(100 * p.correct / n),
    ...Array.from({ length: n }, (_, i) => {
      const h = p.history[i];
      return !h || !h.answered ? 'No answer' : h.correct ? `Correct (+${h.gained})` : `Incorrect (${'ABCD'[h.choice]})`;
    }),
  ]);
  const teamRows = [[], [gamePin, 'Team Rankings (average player score)'], ['Game PIN', 'Rank', 'Team', 'Players', 'Average Score'],
    ...results.teams.map(t => [gamePin, t.rank, t.name, t.players, t.score])];
  const csv = '﻿' + [head, ...rows, ...teamRows].map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `kaboing-results-${new Date().toISOString().slice(0, 10)}-${gamePin}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
};
socket.on('disconnect', () => show('gone'));
