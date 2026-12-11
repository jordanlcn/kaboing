// End-to-end smoke test: host + 2 players play the full 20-question game.
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const Q = require('./questions.json');
const PORT = 3999, URL = `http://localhost:${PORT}`;
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, QUESTION_SECONDS: '5' }, stdio: 'inherit' });
const fail = (m) => { console.error('FAIL:', m); srv.kill(); process.exit(1); };
setTimeout(() => fail('timeout'), 60000);

setTimeout(() => {
  const host = io(URL), a = io(URL), b = io(URL);
  let pin, n = 0;
  host.emit('host:create', '', (r) => {
    pin = r.pin;
    a.emit('player:join', { pin, name: 'Ace', team: 'techie-titans' }, (x) => x.error && fail(x.error));
    b.emit('player:join', { pin, name: 'Bob', team: 'techie-titans' }, (x) => x.error && fail(x.error));
    const c = io(URL);
    c.emit('player:join', { pin, name: 'Cy', team: 'nope' }, (x) => !x.error && fail('bad team accepted'));
    c.emit('player:join', { pin, name: 'Cy', team: 'tamtastic' }, (x) => x.error && fail(x.error));
    c.on('question', (q) => c.emit('player:answer', Q[q.index].correct));
    setTimeout(() => host.emit('host:start', { seconds: 7 }), 300);
  });
  // Ace always right, Bob always picks option 0
  a.on('question', (q) => setTimeout(() => a.emit('player:answer', Q[q.index].correct), 100));
  b.on('question', (q) => setTimeout(() => b.emit('player:answer', 0), 150));
  let hostSawQ = 0;
  host.on('question', (q) => { hostSawQ++; if (q.seconds !== 7) fail('host-chosen seconds not applied: ' + q.seconds); });
  host.on('reveal', (r) => { n++; if (hostSawQ !== n) fail('host did not receive question ' + n); if (r.correct !== Q[n - 1].correct) fail('wrong key q' + n); setTimeout(() => host.emit('host:next'), 50); });
  host.on('final', (r) => {
    console.log(r.board);
    const t = r.teams;
    // Ace+Bob on Titans average (27780+4920)/2 = 16350; Cy (perfect-ish) alone on TAMtastic should lead
    if (t.length !== 2 || t[0].name !== 'TAMtastic' || t[1].players !== 2 || t[1].score !== Math.round((r.board.find(x => x.name === 'Ace').score + r.board.find(x => x.name === 'Bob').score) / 2)) fail('bad team ranking ' + JSON.stringify(t));
    const d = r.detailed;
    const ace = d.find(x => x.name === 'Ace'), bob = d.find(x => x.name === 'Bob');
    if (ace.correct !== r.total || ace.history.length !== r.total || bob.correct >= 20 || ace.team !== 'Techie Titans') fail('bad detailed results');
    const expected = Number(process.env.QUESTION_LIMIT) || 20;
    if (n !== expected || r.total !== expected) fail(`bad final: played ${n}, expected ${expected}`);
    console.log('PASS'); srv.kill(); process.exit(0);
  });
}, 800);
