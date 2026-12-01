const { test } = require('node:test');
const assert = require('node:assert/strict');
const game = require('../game');

test('isCorrectGuess accepts full name, ignoring case and accents', () => {
  assert.ok(game.isCorrectGuess('Pelé', 'pele'));
  assert.ok(game.isCorrectGuess('Pelé', 'PELÉ'));
  assert.ok(game.isCorrectGuess('Hermione Granger', 'hermione granger'));
  assert.ok(game.isCorrectGuess('São Paulo', 'sao paulo'));
  assert.ok(game.isCorrectGuess('Shrek', '  shrek!  '));
});

test('isCorrectGuess accepts the first name of a compound name', () => {
  assert.ok(game.isCorrectGuess('Harry Potter', 'harry'));
  assert.ok(game.isCorrectGuess('Hermione Granger', 'Hermione'));
  assert.ok(game.isCorrectGuess('Ângela Ró Ró', 'angela'));
  assert.ok(game.isCorrectGuess('O Pequeno Príncipe', 'pequeno'));
});

test('isCorrectGuess rejects wrong or too-vague guesses', () => {
  assert.ok(!game.isCorrectGuess('Harry Potter', 'potter'));
  assert.ok(!game.isCorrectGuess('O Pequeno Príncipe', 'o'));
  assert.ok(!game.isCorrectGuess('Shrek', 'burro'));
  assert.ok(!game.isCorrectGuess('Shrek', ''));
  assert.ok(!game.isCorrectGuess('Pelé', 'pel'));
});

function playingRoom() {
  const room = game.createRoom('TEST', { id: 'a', name: 'Ana', online: true });
  game.addPlayer(room, { id: 'b', name: 'Bia', online: true });
  game.addPlayer(room, { id: 'c', name: 'Caio', online: true });
  game.startChoosing(room, 'a');
  for (const id of ['a', 'b', 'c']) game.chooseCharacter(room, id, `X-${id}`);
  room.characters = { a: 'Harry Potter', b: 'Pelé', c: 'Shrek' };
  return room;
}

const RIGHT = { a: 'harry', b: 'PELE', c: 'shrek' };

test('wrong guess passes the turn and is recorded', () => {
  const room = playingRoom();
  const first = game.currentTurnId(room);
  const result = game.guess(room, first, 'Dumbledore');
  assert.equal(result.correct, false);
  assert.equal(room.phase, 'playing');
  assert.notEqual(game.currentTurnId(room), first);
  assert.deepEqual(room.lastGuess, { playerId: first, text: 'Dumbledore', correct: false });
  assert.equal(room.history[0].guess, 'Dumbledore');
  assert.equal(room.history[0].guessCorrect, false);
});

test('right guess keeps the game going and skips the solver afterwards', () => {
  const room = playingRoom();
  const first = game.currentTurnId(room);
  const result = game.guess(room, first, RIGHT[first]);
  assert.equal(result.correct, true);
  assert.equal(room.phase, 'playing');
  assert.deepEqual(room.solved, [first]);
  assert.equal(room.history[0].guessCorrect, true);
  for (let i = 0; i < 6; i++) {
    assert.notEqual(game.currentTurnId(room), first, 'solver never gets a turn again');
    game.passTurn(room, game.currentTurnId(room));
  }
});

test('solver sees own character; others still hidden', () => {
  const room = playingRoom();
  const first = game.currentTurnId(room);
  game.guess(room, first, RIGHT[first]);
  const next = game.currentTurnId(room);
  assert.ok(game.viewFor(room, first).characters[first]);
  assert.equal(game.viewFor(room, next).characters[next], undefined);
});

test('game ends when everyone has guessed, with ranking in order', () => {
  const room = playingRoom();
  const ranking = [];
  while (room.phase === 'playing') {
    const id = game.currentTurnId(room);
    ranking.push(id);
    game.guess(room, id, RIGHT[id]);
  }
  assert.equal(room.phase, 'ended');
  assert.deepEqual(room.solved, ranking);
});

test('auto-pass once every other player answered', () => {
  const room = playingRoom();
  const asker = game.currentTurnId(room);
  const others = ['a', 'b', 'c'].filter(id => id !== asker);
  game.askQuestion(room, asker, 'Sou real?');
  game.answerQuestion(room, others[0], 'Sim', 1000);
  assert.equal(room.autoPassAt, null);
  game.answerQuestion(room, others[1], 'Não', 1000);
  assert.equal(room.autoPassAt, 1000 + game.AUTO_PASS_MS);
  assert.equal(game.tick(room, 1000 + game.AUTO_PASS_MS - 1), false);
  assert.equal(game.tick(room, 1000 + game.AUTO_PASS_MS), true);
  assert.notEqual(game.currentTurnId(room), asker);
  assert.equal(room.history[0].question, 'Sou real?');
});

test('tick passes the turn when time runs out without a question', () => {
  const room = playingRoom();
  const asker = game.currentTurnId(room);
  assert.equal(game.tick(room, room.turnEndsAt), true);
  assert.notEqual(game.currentTurnId(room), asker);
});

test('history keeps every question of the match', () => {
  const room = playingRoom();
  for (let i = 0; i < 60; i++) {
    const id = game.currentTurnId(room);
    game.askQuestion(room, id, `Pergunta ${i}`);
    game.passTurn(room, id);
  }
  assert.equal(room.history.length, 60);
});

test('cannot guess after already asking a question this turn', () => {
  const room = playingRoom();
  const asker = game.currentTurnId(room);
  game.askQuestion(room, asker, 'Sou real?');
  assert.throws(() => game.guess(room, asker, RIGHT[asker]), /pergunt/);
  assert.equal(room.phase, 'playing');
  assert.equal(game.currentTurnId(room), asker);
});

test('host marks a player as winner; they leave the turn order', () => {
  const room = playingRoom();
  const current = game.currentTurnId(room);
  assert.throws(() => game.markSolved(room, current === 'a' ? 'b' : 'c', current), /host/);
  game.markSolved(room, 'a', current);
  assert.deepEqual(room.solved, [current]);
  assert.notEqual(game.currentTurnId(room), current, 'turn moves on if it was theirs');
  assert.equal(room.history[0].markedByHost, true);
  assert.throws(() => game.markSolved(room, 'a', current), /já/);
});

test('host marking everyone as winner ends the game', () => {
  const room = playingRoom();
  for (const id of ['b', 'c', 'a']) game.markSolved(room, 'a', id);
  assert.equal(room.phase, 'ended');
  assert.deepEqual(room.solved, ['b', 'c', 'a']);
});

test('host removes the player whose turn it is', () => {
  const room = playingRoom();
  room.order = ['b', 'c', 'a'];
  room.turnIndex = 0; // vez de b
  game.removePlayer(room, 'a', 'b');
  assert.ok(!room.players.some(p => p.id === 'b'));
  assert.deepEqual(room.order, ['c', 'a']);
  assert.equal(room.characters.b, undefined);
  assert.equal(game.currentTurnId(room), 'c');
  assert.equal(room.phase, 'playing');
});

test('removing someone earlier in the order keeps the turn on the same person', () => {
  const room = playingRoom();
  room.order = ['b', 'c', 'a'];
  room.turnIndex = 1; // vez de c
  game.removePlayer(room, 'a', 'b');
  assert.equal(game.currentTurnId(room), 'c');
});

test('removing down to one player ends the game; host cannot remove self', () => {
  const room = playingRoom();
  assert.throws(() => game.removePlayer(room, 'a', 'a'), /você mesmo/);
  assert.throws(() => game.removePlayer(room, 'b', 'c'), /host/);
  game.removePlayer(room, 'a', 'b');
  game.removePlayer(room, 'a', 'c');
  assert.equal(room.phase, 'ended');
});

test('removing a player while choosing keeps everyone with someone to choose for', () => {
  const room = game.createRoom('T', { id: 'a', name: 'Ana', online: true });
  for (const id of ['b', 'c', 'd']) game.addPlayer(room, { id, name: id, online: true });
  game.startChoosing(room, 'a');
  game.removePlayer(room, 'a', 'c');
  const ids = room.players.map(p => p.id).sort();
  assert.deepEqual(Object.keys(room.assignments).sort(), ids);
  assert.deepEqual(Object.values(room.assignments).sort(), ids);
  for (const id of ids) assert.notEqual(room.assignments[id], id);
  for (const id of ids) game.chooseCharacter(room, id, `P-${id}`);
  assert.equal(room.phase, 'playing');
});

function roomWith(settings) {
  const room = game.createRoom('S', { id: 'a', name: 'Ana', online: true }, settings);
  game.addPlayer(room, { id: 'b', name: 'Bia', online: true });
  game.addPlayer(room, { id: 'c', name: 'Caio', online: true });
  game.startChoosing(room, 'a');
  for (const id of ['a', 'b', 'c']) game.chooseCharacter(room, id, `X-${id}`);
  return room;
}

test('rooms start with default settings and sanitize input', () => {
  assert.deepEqual(game.createRoom('S', { id: 'a', name: 'A' }).settings,
    { liveMode: false, history: true, writtenAnswers: true });
  assert.deepEqual(game.createRoom('S', { id: 'a', name: 'A' }, { liveMode: 'yes', history: 0, junk: 1 }).settings,
    { liveMode: true, history: false, writtenAnswers: true });
});

test('host can change settings only in the lobby', () => {
  const room = game.createRoom('S', { id: 'a', name: 'A' });
  game.addPlayer(room, { id: 'b', name: 'B' });
  assert.throws(() => game.updateSettings(room, 'b', { liveMode: true }), /host/);
  game.updateSettings(room, 'a', { liveMode: true });
  assert.equal(room.settings.liveMode, true);
  assert.equal(room.settings.history, true, 'other settings untouched');
  game.startChoosing(room, 'a');
  assert.throws(() => game.updateSettings(room, 'a', { history: false }), /lobby/);
});

test('live mode: asker opens answers without typing a question', () => {
  const room = roomWith({ liveMode: true });
  const asker = game.currentTurnId(room);
  game.askQuestion(room, asker, '');
  assert.equal(room.question, game.LIVE_QUESTION);
  const other = ['a', 'b', 'c'].find(id => id !== asker);
  assert.throws(() => game.answerQuestion(room, other, 'acho que é animal'), /prontas/);
  game.answerQuestion(room, other, 'Sim');
  assert.equal(room.answers[other], 'Sim');
});

test('written answers can be disabled outside live mode', () => {
  const room = roomWith({ writtenAnswers: false });
  const asker = game.currentTurnId(room);
  assert.throws(() => game.askQuestion(room, asker, ''), /pergunta/);
  game.askQuestion(room, asker, 'Sou real?');
  const other = ['a', 'b', 'c'].find(id => id !== asker);
  assert.throws(() => game.answerQuestion(room, other, 'mais ou menos'), /prontas/);
  game.answerQuestion(room, other, 'Talvez');
});

test('history disabled: players receive no history', () => {
  const room = roomWith({ history: false });
  const asker = game.currentTurnId(room);
  game.askQuestion(room, asker, 'Sou real?');
  game.passTurn(room, asker);
  assert.equal(room.history.length, 1, 'still kept internally');
  assert.deepEqual(game.viewFor(room, 'a').history, []);
  assert.equal(game.viewFor(room, 'a').settings.history, false);
});

test('live mode never shows history, even if the history switch is on', () => {
  const room = roomWith({ liveMode: true, history: true });
  const asker = game.currentTurnId(room);
  game.askQuestion(room, asker, '');
  game.passTurn(room, asker);
  const view = game.viewFor(room, 'a');
  assert.deepEqual(view.history, []);
  assert.equal(view.showHistory, false);
});

test('only the player whose turn it is can guess', () => {
  const room = playingRoom();
  const other = ['a', 'b', 'c'].find(id => id !== game.currentTurnId(room));
  assert.throws(() => game.guess(room, other, 'Shrek'), /vez/);
});
