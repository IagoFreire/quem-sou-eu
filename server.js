// Servidor do "Quem sou eu?" — salas por código via Socket.IO.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const game = require('./game');

const PORT = Number(process.env.PORT) || 3000;
const EMPTY_ROOM_TTL_MS = 30 * 60_000;
const TICK_MS = 500;

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  next();
});
// Cada vez que o servidor sobe, ganha uma versão nova. Os arquivos são pedidos
// com ?v=<versão> e nada fica guardado no navegador nem no cache da Cloudflare.
// Ex.: 20261201-041233 (data e hora em que o servidor subiu, horário de Brasília).
const BUILD_ID = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  .replace(/[-:]/g, '').replace(' ', '-');
const PUBLIC_DIR = path.join(__dirname, 'public');
const NO_CACHE = { 'Cache-Control': 'no-store, max-age=0', 'CDN-Cache-Control': 'no-store' };

const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
  .replace('<html lang="pt-BR">', `<html lang="pt-BR" data-build="${BUILD_ID}">`)
  .replace(/(href|src)="(style\.css|app\.js)"/g, `$1="$2?v=${BUILD_ID}"`);

app.get(['/', '/index.html'], (req, res) => res.set(NO_CACHE).type('html').send(indexHtml));
app.use(express.static(PUBLIC_DIR, {
  index: false,
  etag: false,
  lastModified: false,
  setHeaders: res => res.set(NO_CACHE),
}));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 4096 });

const rooms = new Map(); // code -> room
const tokens = new Map(); // token secreto -> { code, playerId }

function broadcast(room) {
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit('state', { ...game.viewFor(room, p.id), serverNow: Date.now() });
    }
  }
}

function joinAs(socket, room, player) {
  player.socketId = socket.id;
  player.online = true;
  player.lastSeen = Date.now();
  socket.data = { code: room.code, playerId: player.id };
  socket.emit('session', { token: player.token, code: room.code });
  broadcast(room);
}

function newPlayer(name) {
  const token = crypto.randomBytes(16).toString('hex');
  return { id: crypto.randomUUID(), token, name, online: true, socketId: null };
}

function requireName(raw) {
  const name = game.clean(raw, game.MAX_NAME);
  if (!name) throw new Error('Digite seu nome.');
  return name;
}

// Executa uma ação; erros viram mensagem para o próprio jogador.
function handle(socket, fn) {
  return (payload = {}) => {
    try {
      fn(payload || {});
    } catch (err) {
      socket.emit('fail', err instanceof Error ? err.message : 'Erro inesperado.');
    }
  };
}

function current(socket) {
  const { code, playerId } = socket.data || {};
  const room = rooms.get(code);
  if (!room) throw new Error('Você não está em uma sala.');
  return { room, playerId };
}

function leaveRoom(room, playerId) {
  const player = room.players.find(p => p.id === playerId);
  if (!player) return;
  tokens.delete(player.token);
  if (room.phase === 'lobby') {
    room.players = room.players.filter(p => p !== player);
  } else {
    player.online = false;
    player.socketId = null;
  }
  if (room.hostId === playerId) {
    const next = room.players.find(p => p.online && p.id !== playerId);
    if (next) room.hostId = next.id;
  }
}

io.on('connection', socket => {
  socket.emit('build', BUILD_ID);
  socket.on('create', handle(socket, ({ name, settings }) => {
    const player = newPlayer(requireName(name));
    const room = game.createRoom(game.makeCode(new Set(rooms.keys())), player, settings);
    rooms.set(room.code, room);
    tokens.set(player.token, { code: room.code, playerId: player.id });
    joinAs(socket, room, player);
  }));

  socket.on('join', handle(socket, ({ name, code }) => {
    const room = rooms.get(String(code || '').trim().toUpperCase());
    if (!room) throw new Error('Sala não encontrada. Confira o código.');
    const player = newPlayer(requireName(name));
    game.addPlayer(room, player);
    tokens.set(player.token, { code: room.code, playerId: player.id });
    joinAs(socket, room, player);
  }));

  socket.on('resume', handle(socket, ({ token }) => {
    const session = tokens.get(String(token || ''));
    const room = session && rooms.get(session.code);
    const player = room && room.players.find(p => p.id === session.playerId);
    if (!player) return socket.emit('expired');
    joinAs(socket, room, player);
  }));

  const act = (event, fn) => socket.on(event, handle(socket, payload => {
    const { room, playerId } = current(socket);
    fn(room, playerId, payload);
    broadcast(room);
  }));

  act('start', (room, me) => game.startChoosing(room, me));
  act('choose', (room, me, { character }) => game.chooseCharacter(room, me, character));
  act('ask', (room, me, { question }) => game.askQuestion(room, me, question));
  act('answer', (room, me, { answer }) => game.answerQuestion(room, me, answer));
  act('pass', (room, me) => game.passTurn(room, me));
  act('guess', (room, me, { guess }) => game.guess(room, me, guess));
  act('end', (room, me) => game.endGame(room, me));
  act('lobby', (room, me) => game.backToLobby(room, me));
  act('settings', (room, me, { settings }) => game.updateSettings(room, me, settings));
  // Host remove alguém em qualquer fase (lobby, escolha ou jogo).
  act('kick', (room, me, { playerId }) => {
    const target = room.players.find(p => p.id === playerId);
    game.removePlayer(room, me, playerId);
    if (!target) return;
    tokens.delete(target.token);
    if (target.socketId) {
      io.to(target.socketId).emit('kicked');
      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) targetSocket.data = {};
    }
  });
  act('markSolved', (room, me, { playerId }) => game.markSolved(room, me, playerId));
  act('leave', (room, me) => {
    leaveRoom(room, me);
    socket.data = {};
  });

  socket.on('disconnect', () => {
    const { code, playerId } = socket.data || {};
    const room = rooms.get(code);
    const player = room && room.players.find(p => p.id === playerId);
    if (!player || player.socketId !== socket.id) return;
    player.online = false;
    player.socketId = null;
    player.lastSeen = Date.now();
    broadcast(room);
  });
});

// Relógio: passa a vez (tempo esgotado ou todos responderam); limpa salas vazias.
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const anyoneOnline = room.players.some(p => p.online);
    const lastSeen = Math.max(0, ...room.players.map(p => p.lastSeen || 0));
    if (!anyoneOnline && now - lastSeen > EMPTY_ROOM_TTL_MS) {
      room.players.forEach(p => tokens.delete(p.token));
      rooms.delete(room.code);
      continue;
    }
    if (game.tick(room, now)) broadcast(room);
  }
}, TICK_MS);

server.listen(PORT, () => {
  process.stdout.write(`Quem sou eu? rodando em http://localhost:${PORT}\n`);
});
