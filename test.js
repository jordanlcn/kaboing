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
    a.emit('player:join', { pin, name: 'Ace' }, (x) => x.error && fail(x.error));
    b.emit('player:join', { pin, name: 'Bob' }, (x) => x.error && fail(x.error));
    setTimeout(() => host.emit('host:start'), 300);
  });
  // Ace always right, Bob always picks option 0
  a.on('question', (q) => setTimeout(() => a.emit('player:answer', Q[q.index].correct), 100));
  b.on('question', (q) => setTimeout(() => b.emit('player:answer', 0), 150));
  let hostSawQ = 0;
  host.on('question', () => hostSawQ++);
  host.on('reveal', (r) => { n++; if (hostSawQ !== n) fail('host did not receive question ' + n); if (r.correct !== Q[n - 1].correct) fail('wrong key q' + n); setTimeout(() => host.emit('host:next'), 50); });
  host.on('final', (r) => {
    console.log(r.board);
    const d = r.detailed;
    if (!d || d[0].correct !== 20 || d[0].history.length !== 20 || d[1].correct >= 20) fail('bad detailed results');
    if (n !== 20 || r.board[0].name !== 'Ace') fail('bad final');
    console.log('PASS'); srv.kill(); process.exit(0);
  });
}, 800);
