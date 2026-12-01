const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { io } = require('socket.io-client');
const game = require('../game');

const PORT = 3999;
const URL = `http://localhost:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT) },
  });
  await new Promise(resolve => server.stdout.once('data', resolve));
});
after(() => server.kill());

function client() {
  const socket = io(URL, { transports: ['websocket'], forceNew: true });
  socket.last = null;
  socket.on('state', s => { socket.last = s; });
  return socket;
}
const nextState = (socket, pred = () => true) => new Promise(resolve => {
  const fn = s => { if (pred(s)) { socket.off('state', fn); resolve(s); } };
  socket.on('state', fn);
});
const nextFail = socket => new Promise(resolve => socket.once('fail', resolve));

test('drawAssignments never assigns someone to themselves', () => {
  for (let n = 2; n <= 8; n++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const map = game.drawAssignments(ids);
    assert.equal(new Set(Object.values(map)).size, n);
    for (const id of ids) assert.notEqual(map[id], id);
  }
});

test('full game flow over sockets', async () => {
  const [a, b, c] = [client(), client(), client()];

  const lobbyP = nextState(a);
  a.emit('create', { name: 'Ana' });
  const lobby = await lobbyP;
  assert.equal(lobby.phase, 'lobby');
  const code = lobby.code;

  const badJoin = nextFail(b);
  b.emit('join', { name: 'Bia', code: 'ZZZZ' });
  assert.match(await badJoin, /não encontrada/);

  const three = nextState(a, s => s.players.length === 3);
  b.emit('join', { name: 'Bia', code: code.toLowerCase() });
  c.emit('join', { name: 'Caio', code });
  await three;

  const notHost = nextFail(b);
  b.emit('start');
  assert.match(await notHost, /host/);

  const choosing = Promise.all([a, b, c].map(s => nextState(s, x => x.phase === 'choosing')));
  a.emit('start');
  for (const s of await choosing) {
    assert.ok(s.myTarget);
    assert.notEqual(s.myTarget, s.me);
  }

  const done = Promise.all([a, b, c].map(s => nextState(s, x => x.phase === 'playing')));
  a.emit('choose', { character: 'Shrek' });
  b.emit('choose', { character: 'Pelé' });
  c.emit('choose', { character: 'Hermione' });
  const playing = await done;

  for (const s of playing) {
    assert.equal(s.characters[s.me], undefined, 'nobody sees their own character');
    assert.equal(Object.keys(s.characters).length, 2);
    assert.equal(s.order.length, 3);
    assert.ok(s.turnEndsAt - s.serverNow > 55_000);
  }

  const byId = Object.fromEntries([a, b, c].map(s => [s.last.me, s]));
  const turnSocket = byId[playing[0].turnId];
  const others = [a, b, c].filter(s => s !== turnSocket);

  const wrongTurn = nextFail(others[0]);
  others[0].emit('ask', { question: 'Sou real?' });
  assert.match(await wrongTurn, /vez/);

  const asked = nextState(others[0], s => s.question === 'Eu sou real?');
  turnSocket.emit('ask', { question: 'Eu sou real?' });
  await asked;
  const answeredP = nextState(turnSocket, s => Object.keys(s.answers).length === 2);
  others[0].emit('answer', { answer: 'Sim' });
  others[1].emit('answer', { answer: 'Não' });
  const answered = await answeredP;
  assert.deepEqual(Object.values(answered.answers).sort(), ['Não', 'Sim']);

  const passedP = nextState(a, s => s.turnId === playing[0].order[1]);
  turnSocket.emit('pass');
  const passed = await passedP;
  assert.equal(passed.question, null);
  assert.equal(passed.history[0].question, 'Eu sou real?');

  const endedP = nextState(c, s => s.phase === 'ended');
  a.emit('end');
  const ended = await endedP;
  assert.equal(Object.keys(ended.characters).length, 3, 'all revealed at the end');
  assert.deepEqual(ended.solved, []);
  assert.equal(ended.history[0].question, 'Eu sou real?', 'full history available at the end');

  const backP = nextState(b, s => s.phase === 'lobby');
  a.emit('lobby');
  assert.deepEqual((await backP).characters, {});

  [a, b, c].forEach(s => s.close());
});

test('resume with token restores the player', async () => {
  const a = client();
  const session = new Promise(r => a.once('session', r));
  const firstP = nextState(a);
  a.emit('create', { name: 'Rui' });
  const [{ token }, first] = await Promise.all([session, firstP]);
  a.close();

  const again = client();
  const restoredP = nextState(again);
  again.emit('resume', { token });
  assert.equal((await restoredP).me, first.me);
  again.close();
});
