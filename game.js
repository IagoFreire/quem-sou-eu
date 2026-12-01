// Regras do jogo "Quem sou eu?" — lógica pura, sem rede.
const TURN_MS = 60_000;
const AUTO_PASS_MS = 3_000; // tempo para ver as respostas antes de passar sozinho
const MAX_NAME = 20;
const MAX_CHARACTER = 40;
const MAX_QUESTION = 140;
const MAX_ANSWER = 60;
const MAX_PLAYERS = 12;
const MAX_HISTORY = 500;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const QUICK_ANSWERS = ['Sim', 'Não', 'Talvez', 'Não sei'];
const LIVE_QUESTION = '🎤 Pergunta ao vivo';

// Configurações que o host escolhe ao criar a sala (e pode mudar no lobby).
const DEFAULT_SETTINGS = Object.freeze({ liveMode: false, history: true, writtenAnswers: true });

function sanitizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const pick = key => (key in (input || {}) ? Boolean(input[key]) : base[key]);
  return { liveMode: pick('liveMode'), history: pick('history'), writtenAnswers: pick('writtenAnswers') };
}

// Ao vivo nunca tem resposta escrita nem histórico (as perguntas são faladas).
const allowsWrittenAnswers = room => room.settings.writtenAnswers && !room.settings.liveMode;
const showsHistory = room => room.settings.history && !room.settings.liveMode;

const clean = (value, max) =>
  String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeCode(existing) {
  let code;
  do {
    code = Array.from({ length: 4 }, () =>
      CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  } while (existing.has(code));
  return code;
}

function freshMatch() {
  return {
    assignments: {}, // quem escolhe -> para quem
    characters: {}, // dono -> personagem
    order: [],
    turnIndex: 0,
    turnEndsAt: null,
    question: null,
    answers: {},
    autoPassAt: null,
    history: [], // mais recente primeiro
    solved: [], // quem acertou, na ordem em que acertou
    lastGuess: null,
  };
}

function createRoom(code, host, settings) {
  return {
    code, hostId: host.id, phase: 'lobby', players: [host],
    settings: sanitizeSettings(settings), ...freshMatch(),
  };
}

function updateSettings(room, byId, settings) {
  if (byId !== room.hostId) throw new Error('Só o host pode mudar as configurações.');
  if (room.phase !== 'lobby') throw new Error('Só dá para mudar as configurações no lobby.');
  room.settings = sanitizeSettings(settings, room.settings);
}

function addPlayer(room, player) {
  if (room.phase !== 'lobby') throw new Error('A partida já começou.');
  if (room.players.length >= MAX_PLAYERS) throw new Error(`Sala cheia (máx. ${MAX_PLAYERS}).`);
  room.players.push(player);
}

// Ciclo aleatório: ninguém escolhe para si mesmo.
function drawAssignments(playerIds) {
  const ring = shuffle(playerIds);
  return Object.fromEntries(ring.map((id, i) => [id, ring[(i + 1) % ring.length]]));
}

function startChoosing(room, byId) {
  if (byId !== room.hostId) throw new Error('Só o host pode iniciar.');
  if (room.phase !== 'lobby') throw new Error('A partida já começou.');
  if (room.players.length < 2) throw new Error('Precisa de pelo menos 2 jogadores.');
  Object.assign(room, freshMatch(), {
    phase: 'choosing',
    assignments: drawAssignments(room.players.map(p => p.id)),
  });
}

function chooseCharacter(room, chooserId, name, now = Date.now()) {
  if (room.phase !== 'choosing') throw new Error('Não é hora de escolher.');
  const target = room.assignments[chooserId];
  if (!target) throw new Error('Você não está nesta rodada.');
  const character = clean(name, MAX_CHARACTER);
  if (!character) throw new Error('Digite um personagem.');
  room.characters = { ...room.characters, [target]: character };
  const allChosen = room.players.every(p => room.characters[p.id]);
  if (allChosen) startPlaying(room, now);
}

function startPlaying(room, now) {
  room.phase = 'playing';
  room.order = shuffle(room.players.map(p => p.id));
  room.turnIndex = 0;
  resetTurn(room, now);
}

function resetTurn(room, now) {
  room.turnEndsAt = now + TURN_MS;
  room.question = null;
  room.answers = {};
  room.autoPassAt = null;
}

const currentTurnId = room => room.order[room.turnIndex];
const isSolved = (room, id) => room.solved.includes(id);

function finish(room) {
  room.phase = 'ended';
  room.turnEndsAt = null;
  room.autoPassAt = null;
}

function recordTurn(room, extra = {}) {
  room.history = [
    {
      askerId: currentTurnId(room),
      question: room.question,
      answers: { ...room.answers },
      guess: null,
      guessCorrect: null,
      ...extra,
    },
    ...room.history,
  ].slice(0, MAX_HISTORY);
}

// Vai para o próximo que ainda não acertou; se todos acertaram, acaba.
function moveToNextPlayer(room, now) {
  const total = room.order.length;
  for (let step = 1; step <= total; step++) {
    const index = (room.turnIndex + step) % total;
    if (!isSolved(room, room.order[index])) {
      room.turnIndex = index;
      resetTurn(room, now);
      return;
    }
  }
  finish(room);
}

function askQuestion(room, playerId, text) {
  if (room.phase !== 'playing') throw new Error('O jogo não está rolando.');
  if (currentTurnId(room) !== playerId) throw new Error('Não é sua vez.');
  if (room.question) throw new Error('Você já perguntou nesta vez.');
  if (room.settings.liveMode) {
    room.question = LIVE_QUESTION; // a pergunta foi falada; só abre as respostas
    return;
  }
  const question = clean(text, MAX_QUESTION);
  if (!question) throw new Error('Digite uma pergunta.');
  room.question = question;
}

// Quem precisa responder: todos online, menos quem perguntou.
const expectedAnswerers = room => room.players
  .filter(p => p.online !== false && p.id !== currentTurnId(room))
  .map(p => p.id);

function answerQuestion(room, playerId, text, now = Date.now()) {
  if (room.phase !== 'playing' || !room.question) throw new Error('Não há pergunta aberta.');
  if (currentTurnId(room) === playerId) throw new Error('Você não responde sua própria pergunta.');
  if (!room.players.some(p => p.id === playerId)) throw new Error('Jogador desconhecido.');
  const answer = clean(text, MAX_ANSWER);
  if (!answer) throw new Error('Resposta vazia.');
  if (!allowsWrittenAnswers(room) && !QUICK_ANSWERS.includes(answer)) {
    throw new Error('Nesta sala só valem as respostas prontas.');
  }
  room.answers = { ...room.answers, [playerId]: answer };
  const expected = expectedAnswerers(room);
  const everyone = expected.length > 0 && expected.every(id => room.answers[id]);
  if (everyone && !room.autoPassAt) room.autoPassAt = now + AUTO_PASS_MS;
}

function passTurn(room, byId, now = Date.now()) {
  if (room.phase !== 'playing') throw new Error('O jogo não está rolando.');
  if (currentTurnId(room) !== byId && room.hostId !== byId) throw new Error('Não é sua vez.');
  room.lastGuess = null;
  recordTurn(room);
  moveToNextPlayer(room, now);
}

// Chamado a cada segundo pelo servidor. Retorna true se mudou algo.
function tick(room, now = Date.now()) {
  if (room.phase !== 'playing') return false;
  const timeUp = !room.question && now >= room.turnEndsAt;
  const allAnswered = room.autoPassAt !== null && now >= room.autoPassAt;
  if (!timeUp && !allAnswered) return false;
  room.lastGuess = null;
  recordTurn(room);
  moveToNextPlayer(room, now);
  return true;
}

// Artigos e preposições não contam como "primeiro nome".
const STOPWORDS = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos',
  'e', 'the', 'el', 'la', 'los', 'las', 'mr', 'mrs', 'sr', 'sra', 'dr', 'dra']);
const MIN_FIRST_NAME = 2;

// Minúsculas, sem acento, só letras/números separados por espaço.
const normalize = text => String(text ?? '')
  .normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function isCorrectGuess(character, guessText) {
  const target = normalize(character);
  const attempt = normalize(guessText);
  if (!attempt || !target) return false;
  if (attempt === target) return true;
  const firstName = target.split(' ').find(w => !STOPWORDS.has(w) && w.length >= MIN_FIRST_NAME);
  return Boolean(firstName) && attempt === firstName;
}

// Quem está na vez chuta o próprio personagem, no lugar da pergunta.
// Acertou: sai da roda e o jogo segue. Errou: perde a vez. Todos acertaram: fim.
function guess(room, playerId, text, now = Date.now()) {
  if (room.phase !== 'playing') throw new Error('O jogo não está rolando.');
  if (currentTurnId(room) !== playerId) throw new Error('Não é sua vez.');
  if (room.question) throw new Error('Você já perguntou nesta vez. Chute na próxima.');
  const attempt = clean(text, MAX_CHARACTER);
  if (!attempt) throw new Error('Digite seu chute.');
  const correct = isCorrectGuess(room.characters[playerId], attempt);
  room.lastGuess = { playerId, text: attempt, correct };
  recordTurn(room, { guess: attempt, guessCorrect: correct });
  if (correct) room.solved = [...room.solved, playerId];
  moveToNextPlayer(room, now);
  return { correct };
}

const requireHost = (room, byId) => {
  if (byId !== room.hostId) throw new Error('Só o host pode fazer isso.');
};

// Host marca que alguém acertou (ex.: acertou falando, fora do app).
function markSolved(room, byId, targetId, now = Date.now()) {
  requireHost(room, byId);
  if (room.phase !== 'playing') throw new Error('O jogo não está rolando.');
  if (!room.order.includes(targetId)) throw new Error('Jogador não encontrado.');
  if (isSolved(room, targetId)) throw new Error('Esse jogador já acertou.');
  room.solved = [...room.solved, targetId];
  room.lastGuess = { playerId: targetId, text: null, correct: true, byHost: true };
  room.history = [
    { askerId: targetId, question: null, answers: {}, guess: null, guessCorrect: true, markedByHost: true },
    ...room.history,
  ].slice(0, MAX_HISTORY);
  if (currentTurnId(room) === targetId) moveToNextPlayer(room, now);
  else if (room.solved.length === room.order.length) finish(room);
}

function withoutKey(obj, key) {
  const { [key]: _removed, ...rest } = obj;
  return rest;
}

// Na escolha: quem ia escolher para o removido passa a escolher para quem o removido escolheria.
function removeWhileChoosing(room, targetId, now) {
  const chooser = Object.keys(room.assignments).find(id => room.assignments[id] === targetId);
  const orphan = room.assignments[targetId];
  room.assignments = withoutKey(room.assignments, targetId);
  if (chooser && orphan && chooser !== orphan) room.assignments = { ...room.assignments, [chooser]: orphan };
  if (room.players.every(p => room.characters[p.id])) startPlaying(room, now);
}

// No jogo: tira da ordem sem mudar de quem é a vez (a não ser que fosse a vez dele).
function removeWhilePlaying(room, targetId, now) {
  const index = room.order.indexOf(targetId);
  const wasTurn = index === room.turnIndex;
  room.order = room.order.filter(id => id !== targetId);
  room.solved = room.solved.filter(id => id !== targetId);
  room.answers = withoutKey(room.answers, targetId);
  if (index >= 0 && index < room.turnIndex) room.turnIndex -= 1;
  if (wasTurn) {
    room.turnIndex = (index - 1 + room.order.length) % room.order.length;
    moveToNextPlayer(room, now);
    return;
  }
  const expected = expectedAnswerers(room);
  const everyone = room.question && expected.length > 0 && expected.every(id => room.answers[id]);
  if (everyone && !room.autoPassAt) room.autoPassAt = now + AUTO_PASS_MS;
}

function removePlayer(room, byId, targetId, now = Date.now()) {
  requireHost(room, byId);
  if (targetId === byId) throw new Error('Você não pode remover você mesmo.');
  if (!room.players.some(p => p.id === targetId)) throw new Error('Jogador não encontrado.');
  room.players = room.players.filter(p => p.id !== targetId);
  room.characters = withoutKey(room.characters, targetId);
  if (room.phase === 'lobby' || room.phase === 'ended') return;
  if (room.players.length < 2) {
    if (room.phase === 'choosing') Object.assign(room, freshMatch(), { phase: 'lobby' });
    else finish(room);
    return;
  }
  if (room.phase === 'choosing') removeWhileChoosing(room, targetId, now);
  else removeWhilePlaying(room, targetId, now);
}

function endGame(room, byId) {
  if (byId !== room.hostId) throw new Error('Só o host pode encerrar.');
  if (room.phase !== 'playing' && room.phase !== 'choosing') throw new Error('Nada para encerrar.');
  finish(room);
}

function backToLobby(room, byId) {
  if (byId !== room.hostId) throw new Error('Só o host pode fazer isso.');
  Object.assign(room, freshMatch(), { phase: 'lobby' });
}

// O que cada jogador pode ver: nunca o próprio personagem, a menos que já tenha acertado.
function viewFor(room, viewerId) {
  const revealAll = room.phase === 'ended';
  const characters = {};
  for (const p of room.players) {
    const visible = revealAll || p.id !== viewerId || isSolved(room, p.id);
    if (room.characters[p.id] && visible) characters[p.id] = room.characters[p.id];
  }
  const choosing = room.phase === 'choosing';
  return {
    code: room.code,
    me: viewerId,
    hostId: room.hostId,
    phase: room.phase,
    players: room.players.map(p => ({ id: p.id, name: p.name, online: p.online })),
    myTarget: choosing ? room.assignments[viewerId] ?? null : null,
    myChoice: choosing ? room.characters[room.assignments[viewerId]] ?? null : null,
    chosenBy: choosing
      ? room.players.filter(p => room.characters[room.assignments[p.id]]).map(p => p.id)
      : [],
    characters,
    order: room.order,
    turnId: room.phase === 'playing' ? currentTurnId(room) : null,
    turnEndsAt: room.turnEndsAt,
    question: room.question,
    answers: room.answers,
    autoPassAt: room.autoPassAt,
    settings: room.settings,
    quickAnswers: QUICK_ANSWERS,
    writtenAnswers: allowsWrittenAnswers(room),
    showHistory: showsHistory(room),
    history: showsHistory(room) ? room.history : [],
    solved: room.solved,
    lastGuess: room.lastGuess,
  };
}

module.exports = {
  TURN_MS, AUTO_PASS_MS, MAX_NAME, clean, makeCode, createRoom, addPlayer, drawAssignments,
  startChoosing, chooseCharacter, askQuestion, answerQuestion, passTurn, tick,
  endGame, backToLobby, viewFor, currentTurnId, isCorrectGuess, guess,
  markSolved, removePlayer, updateSettings, LIVE_QUESTION, QUICK_ANSWERS,
};
