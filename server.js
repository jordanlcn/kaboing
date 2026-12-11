const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const ALL_QUESTIONS = require('./questions.json');
// QUESTION_LIMIT=4 plays only the first 4 questions (for testing). Unset or 0 = all.
const LIMIT = Number(process.env.QUESTION_LIMIT) || ALL_QUESTIONS.length;
const QUESTIONS = ALL_QUESTIONS.slice(0, Math.min(LIMIT, ALL_QUESTIONS.length));
const TEAMS = require('./teams.json');
const teamById = new Map(TEAMS.map(t => [t.id, t]));

const PORT = process.env.PORT || 3000;
const HOST_KEY = process.env.HOST_KEY || ''; // optional: require a key to host
const DEFAULT_SECONDS = Number(process.env.QUESTION_SECONDS || 30); // host can change per game
const MIN_SECONDS = 5, MAX_SECONDS = 120;
const MAX_POINTS = 1000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/host', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/healthz', (_req, res) => res.send('ok'));
app.get('/config', (_req, res) => res.json({ hostKeyRequired: !!HOST_KEY, seconds: DEFAULT_SECONDS, minSeconds: MIN_SECONDS, maxSeconds: MAX_SECONDS, total: QUESTIONS.length, teams: TEAMS }));

const games = new Map(); // pin -> game

function newPin() {
  let pin;
  do pin = String(Math.floor(100000 + Math.random() * 900000)); while (games.has(pin));
  return pin;
}

const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);

function leaderboard(game) {
  return [...game.players.values()]
    .sort((a, b) => b.score - a.score)
    .map((p, i) => ({ name: p.name, score: p.score, rank: i + 1, streak: p.streak, team: teamById.get(p.team).name }));
}

// Team score = average score of every player on the team.
function teamBoard(game) {
  const agg = new Map();
  for (const p of game.players.values()) {
    const a = agg.get(p.team) || { total: 0, count: 0 };
    a.total += p.score; a.count++;
    agg.set(p.team, a);
  }
  return [...agg.entries()]
    .map(([id, a]) => ({ id, name: teamById.get(id).name, lead: teamById.get(id).lead, players: a.count, score: Math.round(a.total / a.count) }))
    .sort((a, b) => b.score - a.score || b.players - a.players)
    .map((t, i) => ({ ...t, rank: i + 1 }));
}

const lobbyList = (g) => [...g.players.values()].map(p => ({ name: p.name, team: teamById.get(p.team).name }));

function publicQuestion(game) {
  const q = QUESTIONS[game.qIndex];
  return {
    index: game.qIndex, total: QUESTIONS.length, product: q.product, topic: q.topic,
    question: q.question, options: q.options, seconds: game.seconds,
  };
}

function startQuestion(game) {
  game.state = 'question';
  game.startedAt = Date.now();
  for (const p of game.players.values()) p.answer = null;
  io.to(game.pin).to(`host:${game.pin}`).emit('question', publicQuestion(game));
  game.timer = setTimeout(() => reveal(game), game.seconds * 1000 + 500);
}

function reveal(game) {
  if (game.state !== 'question') return;
  clearTimeout(game.timer);
  game.state = 'reveal';
  const q = QUESTIONS[game.qIndex];
  const counts = [0, 0, 0, 0];
  for (const p of game.players.values()) {
    let gained = 0;
    if (p.answer) {
      counts[p.answer.choice]++;
      if (p.answer.choice === q.correct) {
        const frac = Math.min(1, p.answer.ms / (game.seconds * 1000));
        gained = Math.round(MAX_POINTS * (1 - frac / 2));
        p.streak++;
        if (p.streak >= 3) gained += 100 * Math.min(p.streak - 2, 5); // streak bonus
      } else p.streak = 0;
    } else p.streak = 0;
    p.gained = gained;
    p.score += gained;
    p.history.push({ answered: !!p.answer, correct: !!p.answer && p.answer.choice === q.correct, choice: p.answer ? p.answer.choice : null, gained });
  }
  const board = leaderboard(game);
  const rankOf = new Map(board.map(b => [b.name, b]));
  const teams = teamBoard(game);
  io.to(`host:${game.pin}`).emit('reveal', { correct: q.correct, counts, board: board.slice(0, 3), teams: teams.slice(0, 3), last: game.qIndex === QUESTIONS.length - 1 });
  for (const p of game.players.values()) {
    if (!p.socketId) continue;
    const me = rankOf.get(p.name);
    io.to(p.socketId).emit('result', {
      answered: !!p.answer, correct: !!p.answer && p.answer.choice === q.correct,
      gained: p.gained, score: p.score, rank: me.rank, streak: p.streak, of: board.length,
      correctText: q.options[q.correct],
      team: teamById.get(p.team).name, teamRank: teams.find(t => t.id === p.team).rank, teamCount: teams.length,
    });
  }
}

io.on('connection', (socket) => {
  // ---- host ----
  socket.on('host:create', (key, cb) => {
    if (HOST_KEY && key !== HOST_KEY) return cb({ error: 'Invalid host key' });
    const pin = newPin();
    const game = { pin, hostId: socket.id, players: new Map(), state: 'lobby', qIndex: -1, seconds: DEFAULT_SECONDS, createdAt: Date.now() };
    games.set(pin, game);
    socket.join(`host:${pin}`);
    socket.data = { role: 'host', pin };
    cb({ pin });
  });

  socket.on('host:start', (opts) => {
    const g = games.get(socket.data?.pin);
    if (!g || g.hostId !== socket.id || g.state !== 'lobby' || g.players.size === 0) return;
    const s = Math.round(Number(opts?.seconds));
    if (s >= MIN_SECONDS && s <= MAX_SECONDS) g.seconds = s;
    g.qIndex = 0;
    startQuestion(g);
  });

  socket.on('host:skip', () => {
    const g = games.get(socket.data?.pin);
    if (g && g.hostId === socket.id) reveal(g);
  });

  socket.on('host:next', () => {
    const g = games.get(socket.data?.pin);
    if (!g || g.hostId !== socket.id || g.state !== 'reveal') return;
    if (g.qIndex >= QUESTIONS.length - 1) {
      g.state = 'final';
      const board = leaderboard(g);
      const detailed = [...g.players.values()].sort((a, b) => b.score - a.score).map((p, i) => ({
        rank: i + 1, name: p.name, team: teamById.get(p.team).name, score: p.score,
        correct: p.history.filter(h => h.correct).length, history: p.history,
      }));
      io.to(`host:${g.pin}`).emit('final', { board, teams: teamBoard(g), detailed, total: QUESTIONS.length });
      for (const p of g.players.values()) {
        const me = board.find(b => b.name === p.name);
        if (p.socketId) io.to(p.socketId).emit('final', { score: p.score, rank: me.rank, of: board.length });
      }
    } else {
      g.qIndex++;
      startQuestion(g);
    }
  });

  // ---- player ----
  socket.on('player:join', ({ pin, name, team }, cb) => {
    const g = games.get(clean(pin, 6));
    name = clean(name, 16);
    if (!g) return cb({ error: 'Game not found. Check the PIN.' });
    if (!name) return cb({ error: 'Enter a nickname.' });
    if (!teamById.has(team)) return cb({ error: 'Select your team.' });
    if (g.state !== 'lobby') return cb({ error: 'That game has already started.' });
    if ([...g.players.values()].some(p => p.name.toLowerCase() === name.toLowerCase())) return cb({ error: 'Nickname already taken.' });
    const token = crypto.randomBytes(12).toString('hex');
    g.players.set(token, { name, team, score: 0, streak: 0, answer: null, gained: 0, history: [], socketId: socket.id });
    socket.join(g.pin);
    socket.data = { role: 'player', pin: g.pin, token };
    io.to(`host:${g.pin}`).emit('lobby', lobbyList(g));
    cb({ ok: true, token, pin: g.pin, name });
  });

  socket.on('player:rejoin', ({ pin, token }, cb) => {
    const g = games.get(pin);
    const p = g?.players.get(token);
    if (!p) return cb({ error: 'expired' });
    p.socketId = socket.id;
    socket.join(g.pin);
    socket.data = { role: 'player', pin: g.pin, token };
    cb({ ok: true, name: p.name, state: g.state, score: p.score,
      question: g.state === 'question' ? publicQuestion(g) : null, answered: !!p.answer,
      remaining: g.state === 'question' ? Math.max(0, g.seconds - (Date.now() - g.startedAt) / 1000) : 0 });
  });

  socket.on('player:answer', (choice) => {
    const g = games.get(socket.data?.pin);
    const p = g?.players.get(socket.data?.token);
    if (!g || !p || g.state !== 'question' || p.answer || !(choice >= 0 && choice <= 3)) return;
    p.answer = { choice: Number(choice), ms: Date.now() - g.startedAt };
    const answered = [...g.players.values()].filter(x => x.answer).length;
    io.to(`host:${g.pin}`).emit('answered', { answered, total: g.players.size });
    if (answered === g.players.size) reveal(g);
  });

  socket.on('disconnect', () => {
    const d = socket.data;
    if (!d) return;
    const g = games.get(d.pin);
    if (!g) return;
    if (d.role === 'host') {
      io.to(g.pin).emit('ended');
      clearTimeout(g.timer);
      games.delete(g.pin);
    } else {
      const p = g.players.get(d.token);
      if (!p) return;
      if (g.state === 'lobby') {
        // in lobby, a dropped player leaves unless they rejoin shortly
        p.socketId = null;
        setTimeout(() => {
          if (!p.socketId && g.state === 'lobby' && g.players.get(d.token) === p) {
            g.players.delete(d.token);
            io.to(`host:${g.pin}`).emit('lobby', lobbyList(g));
          }
        }, 15000);
      } else p.socketId = null;
    }
  });
});

// clean up abandoned games after 6 hours
setInterval(() => {
  for (const [pin, g] of games) if (Date.now() - g.createdAt > 6 * 3600 * 1000) { clearTimeout(g.timer); games.delete(pin); }
}, 10 * 60 * 1000);

server.listen(PORT, () => console.log(`Kaboing listening on :${PORT}`));
