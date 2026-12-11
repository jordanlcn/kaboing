// Live smoke test against a deployed Kaboing.
//   $env:HOST_KEY = 'your-key'; node live-test.js https://kaboing.onrender.com
// Plays a full game with 3 bot players on 2 teams (7s per question) using the real questions.
const { io } = require('socket.io-client');
const Q = require('./questions.json');
const URL = process.argv[2] || 'https://kaboing.onrender.com';
const KEY = process.env.HOST_KEY || '';
const SECONDS = 7;

const fail = (m) => { console.error('FAIL:', m); process.exit(1); };
setTimeout(() => fail('timeout after 3 minutes'), 180000);
const step = (m) => console.log('ok  -', m);

(async () => {
  const cfg = await (await fetch(URL + '/config')).json();
  const total = cfg.total;
  step(`config: ${total} questions, ${cfg.teams.length} teams, hostKeyRequired=${cfg.hostKeyRequired}`);

  const opts = { transports: ['websocket'] };
  const host = io(URL, opts), a = io(URL, opts), b = io(URL, opts), c = io(URL, opts);
  const call = (s, ev, ...args) => new Promise(res => s.emit(ev, ...args, res));

  const bad = await call(host, 'host:create', 'wrong-key-xyz');
  if (cfg.hostKeyRequired && !bad.error) fail('wrong host key was accepted');
  step('wrong host key rejected');

  const g = await call(host, 'host:create', KEY);
  if (g.error) fail('host:create -> ' + g.error);
  step('game created, PIN ' + g.pin);

  const noTeam = await call(a, 'player:join', { pin: g.pin, name: 'NoTeam' });
  if (!noTeam.error) fail('join without a team was accepted');
  step('join without team rejected');

  for (const [s, name, team] of [[a, 'BotAce', 'techie-titans'], [b, 'BotBob', 'techie-titans'], [c, 'BotCy', 'tamtastic']]) {
    const r = await call(s, 'player:join', { pin: g.pin, name, team });
    if (r.error) fail(`join ${name}: ${r.error}`);
  }
  step('3 players joined (2 teams)');

  let hostQ = 0, reveals = 0, seen = null;
  a.on('question', q => setTimeout(() => a.emit('player:answer', Q[q.index].correct), 200));
  b.on('question', q => setTimeout(() => b.emit('player:answer', (Q[q.index].correct + 1) % 4), 300));
  c.on('question', q => setTimeout(() => c.emit('player:answer', Q[q.index].correct), 100));
  host.on('question', q => { hostQ++; if (q.seconds !== SECONDS) fail('timer not applied: ' + q.seconds); });
  host.on('reveal', r => {
    reveals++;
    if (hostQ !== reveals) fail('host missed a question');
    if (r.correct !== Q[reveals - 1].correct) fail('answer key mismatch on Q' + reveals);
    if (r.board.length > 3 || r.teams.length > 3) fail('reveal should show top 3 only');
    setTimeout(() => host.emit('host:next'), 300);
  });
  const done = new Promise(res => host.on('final', res));
  host.emit('host:start', { seconds: SECONDS });
  seen = await done;

  if (reveals !== total) fail(`played ${reveals} questions, expected ${total}`);
  step(`all ${total} questions reached the host and revealed`);
  const t = seen.teams;
  if (t.length !== 2) fail('expected 2 teams');
  const byName = Object.fromEntries(seen.board.map(p => [p.name, p.score]));
  const titans = t.find(x => x.name === 'Techie Titans');
  if (titans.players !== 2 || titans.score !== Math.round((byName.BotAce + byName.BotBob) / 2)) fail('team average wrong');
  if (t[0].name !== 'TAMtastic') fail('expected TAMtastic (perfect, 1 player) to lead: ' + JSON.stringify(t));
  step('team scores are player averages: ' + t.map(x => `${x.rank}. ${x.name} ${x.score}`).join(' | '));
  const ace = seen.detailed.find(p => p.name === 'BotAce');
  if (ace.correct !== total || ace.history.length !== total || ace.team !== 'Techie Titans') fail('detailed results wrong');
  step('per-player detail for CSV present');
  console.log('\nPASS - live game works end to end');
  process.exit(0);
})().catch(e => fail(e.message));
