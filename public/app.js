// Cliente do "Quem sou eu?" — renderiza o estado vindo do servidor.
(() => {
  const TOKEN_KEY = 'qse_token';
  const NAME_KEY = 'qse_name';
  const TURN_SECONDS = 60;
  const QUICK_ANSWERS = [
    { text: 'Sim', cls: 'yes' },
    { text: 'Não', cls: 'no' },
    { text: 'Talvez', cls: 'maybe' },
    { text: 'Não sei', cls: '' },
  ];

  const socket = io();
  const $ = id => document.getElementById(id);
  let state = null;
  let clockOffset = 0;

  // ---------- utilidades ----------
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) if (child) node.append(child);
    return node;
  }

  let toastTimer;
  function toast(message) {
    const box = $('toast');
    box.textContent = message;
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), 2800);
  }

  const send = (event, payload) => socket.emit(event, payload);
  const playerById = id => state.players.find(p => p.id === id);
  const nameOf = id => playerById(id)?.name ?? '???';
  const isHost = () => state.hostId === state.me;
  const noteColor = id => `var(--note-${(state.players.findIndex(p => p.id === id) % 6) + 1})`;
  const tilt = id => {
    const i = state.players.findIndex(p => p.id === id);
    return `rotate(${[-2.5, 1.8, -1.2, 2.6, -1.8, 1.1][i % 6]}deg)`;
  };
  const roomLink = () => `${location.origin}${location.pathname}?sala=${state.code}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(roomLink());
      toast('Link da sala copiado!');
    } catch {
      toast(`Código da sala: ${state.code}`);
    }
  }

  function showScreen(name) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `screen-${name}`;
    $('roomBadge').hidden = name === 'home';
  }

  // ---------- telas ----------
  const codeFromUrl = () =>
    (new URLSearchParams(location.search).get('sala') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

  // Com ?sala=CODE no link, a tela pede só o nome.
  function renderHome() {
    showScreen('home');
    $('nameInput').value ||= localStorage.getItem(NAME_KEY) || '';
    const code = codeFromUrl();
    const viaLink = code.length === 4;
    $('linkJoin').hidden = !viaLink;
    $('homeFull').hidden = viaLink;
    $('linkJoinTitle').hidden = !viaLink;
    if (viaLink) {
      $('codeInput').value = code;
      $('linkJoinTitle').textContent = `Entrando na sala ${code}`;
      $('linkJoinBtn').textContent = `Entrar na sala ${code}`;
      if (!$('nameInput').value) $('nameInput').focus();
    }
    syncLiveToggle($('createSettings'));
  }

  // Ao vivo desliga resposta escrita e histórico.
  const LIVE_DISABLES = ['writtenAnswers', 'history'];

  function syncLiveToggle(form) {
    const live = form.querySelector('[name=liveMode]');
    for (const name of LIVE_DISABLES) {
      const input = form.querySelector(`[name=${name}]`);
      if (live && input) input.disabled = live.checked;
    }
  }

  const readSettings = form => Object.fromEntries(
    [...form.querySelectorAll('input[type=checkbox]')].map(i => [i.name, i.checked]));

  const SETTING_LABELS = {
    liveMode: ['Modo ao vivo', 'Perguntas faladas; só respostas prontas, sem histórico'],
    history: ['Histórico', 'Mostra perguntas e respostas anteriores'],
    writtenAnswers: ['Respostas escritas', 'Permite digitar uma resposta'],
  };

  function renderLobbySettings() {
    const s = state.settings;
    if (!isHost()) {
      const on = Object.keys(SETTING_LABELS)
        .filter(k => (k === 'writtenAnswers' ? state.writtenAnswers : k === 'history' ? state.showHistory : s[k]))
        .map(k => SETTING_LABELS[k][0]);
      $('lobbySettings').replaceChildren(el('p', { class: 'muted settings-summary',
        text: on.length ? `Nesta sala: ${on.join(' · ')}` : 'Nesta sala: só perguntas digitadas, sem histórico' }));
      return;
    }
    const fieldset = el('fieldset', { class: 'settings' }, [
      el('legend', { text: 'Opções da sala' }),
      ...Object.entries(SETTING_LABELS).map(([key, [title, hint]]) => el('label', { class: 'switch' }, [
        el('input', { type: 'checkbox', name: key, checked: s[key],
          disabled: LIVE_DISABLES.includes(key) && s.liveMode,
          onchange: e => send('settings', { settings: { [key]: e.target.checked } }) }),
        el('span', {}, [el('b', { text: title }), el('small', { text: hint })]),
      ])),
    ]);
    $('lobbySettings').replaceChildren(fieldset);
  }

  function renderLobby() {
    showScreen('lobby');
    $('giantCode').textContent = state.code;
    $('lobbyPlayers').replaceChildren(...state.players.map(p => el('li', {
      class: `player-tag${p.online ? '' : ' offline'}`,
      style: `background:${noteColor(p.id)};transform:${tilt(p.id)}`,
    }, [
      el('small', { text: [p.id === state.hostId && 'host', p.id === state.me && 'você'].filter(Boolean).join(' · ') || ' ' }),
      p.name,
      isHost() && p.id !== state.me
        ? el('button', { class: 'kick', title: `Remover ${p.name}`, 'aria-label': `Remover ${p.name}`, text: '✕',
          onclick: () => send('kick', { playerId: p.id }) })
        : null,
    ])));

    renderLobbySettings();
    const enough = state.players.length >= 2;
    $('lobbyActions').replaceChildren(isHost()
      ? el('button', { class: 'primary', text: enough ? 'Iniciar e sortear' : 'Esperando mais gente…',
        disabled: !enough, onclick: () => send('start') })
      : el('p', { class: 'muted', text: `Aguardando ${nameOf(state.hostId)} iniciar a partida…` }));
  }

  function renderChoosing() {
    showScreen('choosing');
    $('targetName').textContent = nameOf(state.myTarget);
    const saved = $('chooseSaved');
    saved.hidden = !state.myChoice;
    saved.textContent = state.myChoice ? `Salvo: “${state.myChoice}”. Pode trocar até todos escolherem.` : '';
    $('chooseBtn').textContent = state.myChoice ? 'Trocar' : 'Confirmar';
    $('chosenList').replaceChildren(...state.players.map(p => el('li', {
      class: `chip${state.chosenBy.includes(p.id) ? ' done' : ''}`,
    }, [
      p.name,
      isHost() && p.id !== state.me
        ? el('button', { class: 'chip-kick', type: 'button', text: '✕', title: `Remover ${p.name}`,
          'aria-label': `Remover ${p.name}`,
          onclick: () => { if (confirm(`Remover ${p.name} da sala?`)) send('kick', { playerId: p.id }); } })
        : null,
    ])));
    $('chooseActions').replaceChildren(isHost()
      ? el('button', { class: 'ghost small', text: 'Cancelar partida', onclick: () => send('lobby') })
      : '');
  }

  const rankOf = id => state.solved.indexOf(id) + 1; // 0 = ainda não acertou
  const isSolvedMe = () => state.solved.includes(state.me);

  function seat(p, { reveal }) {
    const rank = rankOf(p.id);
    const mine = p.id === state.me && !reveal && !rank;
    const order = state.order.indexOf(p.id);
    return el('div', {
      class: ['seat', mine && 'mine', !reveal && state.turnId === p.id && 'turn',
        rank && 'winner', !p.online && 'offline'].filter(Boolean).join(' '),
      'data-rank': rank ? `${rank}º ACERTOU` : null,
    }, [
      el('div', { class: 'note', style: `background:${noteColor(p.id)};transform:${tilt(p.id)}` }, [
        el('div', { class: 'who' }, [
          el('span', { text: p.id === state.me ? `${p.name} (você)` : p.name }),
          order >= 0 ? el('span', { class: 'order', text: `#${order + 1}` }) : null,
        ]),
        el('div', { class: 'character', text: mine ? '???' : state.characters[p.id] ?? '—' }),
      ]),
      !reveal ? hostSeatActions(p, rank) : null,
    ]);
  }

  // Botões do host em cada post-it durante o jogo.
  function hostSeatActions(p, rank) {
    if (!isHost() || state.phase !== 'playing') return null;
    const buttons = [
      !rank ? el('button', { class: 'seat-btn ok', type: 'button',
        title: `Marcar que ${p.name} acertou`, 'aria-label': `Marcar que ${p.name} acertou`,
        onclick: () => { if (confirm(`Marcar que ${p.name} acertou?`)) send('markSolved', { playerId: p.id }); } },
      ['✓', el('span', { class: 'lbl', text: ' Acertou' })]) : null,
      p.id !== state.me ? kickButton(p, 'seat-btn') : null,
    ].filter(Boolean);
    return buttons.length ? el('div', { class: 'seat-actions' }, buttons) : null;
  }

  // No celular só o ícone aparece (o texto fica no title/aria-label).
  function kickButton(p, cls) {
    return el('button', { class: cls, type: 'button', title: `Remover ${p.name}`, 'aria-label': `Remover ${p.name}`,
      onclick: () => { if (confirm(`Remover ${p.name} da sala?`)) send('kick', { playerId: p.id }); } },
    ['✕', el('span', { class: 'lbl', text: ' Remover' })]);
  }

  function orderedPlayers() {
    const ids = state.order.length ? state.order : state.players.map(p => p.id);
    return ids.map(playerById).filter(Boolean);
  }

  function answerList() {
    const others = state.order.filter(id => id !== state.turnId).map(playerById).filter(Boolean);
    return el('ul', { class: 'answers' }, others.map(p => {
      const answer = state.answers[p.id];
      return el('li', { class: answer ? '' : 'waiting' }, [
        el('b', { text: p.name }), el('span', { text: answer ?? 'pensando…' }),
      ]);
    }));
  }

  // Chute do próprio personagem: acertou sai da roda, errou perde a vez.
  function guessForm() {
    return el('form', { class: 'guess-box', autocomplete: 'off', onsubmit: e => {
      e.preventDefault();
      const text = $('guessInput').value.trim();
      if (!text) return toast('Digite seu chute.');
      if (!confirm(`Chutar “${text}”? Se errar, perde a vez.`)) return;
      send('guess', { guess: text });
      $('guessInput').value = '';
    } }, [
      el('label', { for: 'guessInput', text: 'Já sabe quem você é? Chute em vez de perguntar:' }),
      el('div', { class: 'ask-row' }, [
        el('input', { id: 'guessInput', maxlength: 40, placeholder: 'Seu chute…' }),
        el('button', { class: 'secondary', type: 'submit', text: 'Chutar' }),
      ]),
    ]);
  }

  const isLive = () => state.settings.liveMode;

  function myTurnBody() {
    if (!state.question && isLive()) {
      return [
        el('p', { class: 'muted', text: 'Faça sua pergunta em voz alta e libere as respostas:' }),
        el('button', { class: 'primary live-btn', type: 'button', text: '🎤 Fiz minha pergunta — liberar respostas',
          onclick: () => send('ask', {}) }),
        guessForm(),
        el('button', { class: 'ghost small', text: 'Pular minha vez', onclick: () => send('pass') }),
      ];
    }
    if (!state.question) {
      const form = el('form', { class: 'ask-row', autocomplete: 'off', onsubmit: e => {
        e.preventDefault();
        send('ask', { question: $('questionInput').value });
      } }, [
        el('input', { id: 'questionInput', maxlength: 140, placeholder: 'Ex.: Eu sou uma pessoa real?', required: true }),
        el('button', { class: 'primary', type: 'submit', text: 'Perguntar' }),
      ]);
      return [form, guessForm(), el('button', { class: 'ghost small', text: 'Pular minha vez', onclick: () => send('pass') })];
    }
    const total = state.order.length - 1;
    const got = Object.keys(state.answers).length;
    const passLabel = state.autoPassAt
      ? 'Todos responderam — passando a vez…'
      : `Passar a vez (${got}/${total} responderam)`;
    return [
      el('p', { class: 'question-bubble', text: state.question }),
      answerList(),
      el('button', { class: 'ghost small', text: passLabel, onclick: () => send('pass') }),
    ];
  }

  // Para quem responde: o personagem de quem está perguntando, bem visível.
  function secretWord() {
    return el('div', { class: 'secret-word', style: `background:${noteColor(state.turnId)}` }, [
      el('small', { text: `${nameOf(state.turnId)} é…` }),
      el('strong', { text: state.characters[state.turnId] ?? '???' }),
    ]);
  }

  function otherTurnBody() {
    if (!state.question) {
      const waiting = isLive()
        ? `${nameOf(state.turnId)} vai perguntar ao vivo — escute e aguarde as respostas liberarem…`
        : `${nameOf(state.turnId)} está pensando na pergunta…`;
      return [secretWord(), el('p', { class: 'muted', text: waiting })];
    }
    const mine = state.answers[state.me];
    const quick = el('div', { class: 'answer-row' }, QUICK_ANSWERS.map(a => el('button', {
      class: `answer-btn ${a.cls}${mine === a.text ? ' picked' : ''}`, text: a.text,
      onclick: () => send('answer', { answer: a.text }),
    })));
    const custom = state.writtenAnswers ? el('form', { class: 'ask-row', autocomplete: 'off', onsubmit: e => {
      e.preventDefault();
      send('answer', { answer: $('answerInput').value });
      $('answerInput').value = '';
    } }, [
      el('input', { id: 'answerInput', maxlength: 60, placeholder: 'Ou escreva uma resposta…' }),
      el('button', { class: 'secondary', type: 'submit', text: 'Responder' }),
    ]) : null;
    const status = state.autoPassAt
      ? el('p', { class: 'saved', text: 'Todos responderam! Passando a vez…' }) : null;
    return [secretWord(), el('p', { class: 'question-bubble', text: state.question }), quick, custom, answerList(), status];
  }

  function solvedBanner() {
    if (!isSolvedMe()) return null;
    return el('p', { class: 'solved-banner', text:
      `Você acertou (${rankOf(state.me)}º): era “${state.characters[state.me]}”. Agora é só responder.` });
  }

  function renderTurnPanel() {
    const myTurn = state.turnId === state.me;
    // Guarda o que está sendo digitado para não perder ao redesenhar.
    const kept = ['questionInput', 'answerInput', 'guessInput']
      .map(id => ({ id, value: $(id)?.value ?? '', focused: document.activeElement === $(id) }));

    const timer = state.question ? null
      : el('div', { class: 'timer', id: 'timer' }, el('span', { id: 'timerText' }));
    $('turnPanel').replaceChildren(
      ...[solvedBanner()].filter(Boolean),
      el('div', { class: 'turn-top' }, [
        el('div', {}, [
          el('p', { class: 'eyebrow', text: myTurn ? 'Sua vez!' : 'Vez de' }),
          el('h3', { class: 'turn-title', text: myTurn
            ? (state.question ? 'Veja as respostas e passe a vez'
              : isLive() ? 'Pergunte em voz alta' : 'Faça uma pergunta para todos')
            : nameOf(state.turnId) }),
        ]),
        timer,
      ]),
      ...(myTurn ? myTurnBody() : otherTurnBody()).filter(Boolean),
    );

    for (const k of kept) {
      const input = $(k.id);
      if (!input) continue;
      input.value = k.value;
      if (k.focused) input.focus();
    }
    tickTimer();
  }

  function renderHostTools() {
    $('hostTools').replaceChildren(...(isHost() ? [
      state.turnId !== state.me
        ? el('button', { class: 'ghost small', text: 'Pular vez', onclick: () => send('pass') }) : null,
      el('button', { class: 'danger small', text: 'Encerrar partida', onclick: () => {
        if (confirm('Encerrar a partida agora?')) send('end');
      } }),
    ].filter(Boolean) : []));
  }

  // ---------- histórico ----------
  let onlyMine = false; // filtro "Só as minhas", vale para o jogo e para o fim

  // Porcentagem de cada resposta. Respostas escritas iguais (sem acento/caixa) contam juntas.
  function answerStats(answers) {
    const values = Object.values(answers);
    const groups = new Map();
    for (const v of values) {
      const key = v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
      const g = groups.get(key) || { text: v, count: 0 };
      groups.set(key, { ...g, count: g.count + 1 });
    }
    return [...groups.values()]
      .map(g => ({ ...g, pct: Math.round((g.count / values.length) * 100) }))
      .sort((x, y) => y.count - x.count);
  }

  const STAT_CLASS = { 'Sim': 'yes', 'Não': 'no', 'Talvez': 'maybe' };

  function statsBar(answers) {
    const stats = answerStats(answers);
    if (!stats.length) return null;
    return el('div', { class: 'h-stats' }, stats.map(s => el('span', {
      class: `stat ${STAT_CLASS[s.text] ?? ''}`, style: `--pct:${s.pct}%`,
      title: `${s.count} de ${Object.keys(answers).length}`,
    }, [el('b', { text: s.text }), ` ${s.pct}%`])));
  }

  function historyEntry(h, number) {
    const who = h.askerId === state.me ? 'Você' : nameOf(h.askerId);
    const answers = Object.entries(h.answers).map(([id, a]) => `${nameOf(id)}: ${a}`).join(' · ');
    const guessText = h.markedByHost
      ? `O host marcou que ${who === 'Você' ? 'você' : who} acertou`
      : h.guessCorrect
        ? `${who} chutou “${h.guess}” e ACERTOU!`
        : `${who} chutou “${h.guess}” e errou`;
    return el('li', { class: h.askerId === state.me ? 'h-mine' : '' }, [
      el('span', { class: 'h-num', text: `#${number}` }),
      h.question ? el('div', { class: 'h-q', text: `${who}: ${h.question}` }) : null,
      h.question ? statsBar(h.answers) : null,
      h.question ? el('div', { class: 'h-a', text: answers || 'Sem respostas' }) : null,
      h.guess || h.markedByHost
        ? el('div', { class: h.guessCorrect ? 'h-guess right' : 'h-guess', text: guessText }) : null,
    ]);
  }

  // newestFirst: durante o jogo; no fim, em ordem cronológica.
  function renderHistoryInto(list, toggles, { newestFirst }) {
    const all = state.history.filter(h => h.question || h.guess || h.markedByHost);
    const numbered = all.map((h, i) => ({ h, n: all.length - i }));
    const shown = numbered.filter(({ h }) => !onlyMine || h.askerId === state.me);
    const ordered = newestFirst ? shown : [...shown].reverse();
    list.replaceChildren(...(ordered.length
      ? ordered.map(({ h, n }) => historyEntry(h, n))
      : [el('li', { class: 'muted', text: onlyMine ? 'Você ainda não perguntou nada.' : 'Nada por aqui ainda.' })]));
    const mineCount = all.filter(h => h.askerId === state.me).length;
    toggles.replaceChildren(
      el('button', { class: `tab${onlyMine ? '' : ' active'}`, type: 'button', text: `Todas (${all.length})`,
        'aria-pressed': String(!onlyMine), onclick: () => { onlyMine = false; render(); } }),
      el('button', { class: `tab${onlyMine ? ' active' : ''}`, type: 'button', text: `Só as minhas (${mineCount})`,
        'aria-pressed': String(onlyMine), onclick: () => { onlyMine = true; render(); } }),
    );
    return all.length;
  }

  function renderHistory() {
    const count = renderHistoryInto($('historyList'), $('historyTabs'), { newestFirst: true });
    $('historyBox').hidden = !count;
  }

  function renderPlaying() {
    showScreen('playing');
    $('board').replaceChildren(...orderedPlayers().map(p => seat(p, { reveal: false })));
    renderTurnPanel();
    renderHostTools();
    renderHistory();
  }

  function renderRanking() {
    const medals = ['🥇', '🥈', '🥉'];
    $('ranking').replaceChildren(...state.solved.map((id, i) => el('li', {}, [
      el('span', { class: 'medal', text: medals[i] ?? `${i + 1}º` }),
      el('b', { text: nameOf(id) }),
      el('span', { class: 'was', text: `era “${state.characters[id]}”` }),
    ])));
    $('ranking').hidden = !state.solved.length;
  }

  function renderEnded() {
    showScreen('ended');
    const everyone = state.solved.length === state.players.length;
    $('winnerTitle').textContent = everyone ? 'Todo mundo acertou!'
      : state.solved.length ? `${nameOf(state.solved[0])} acertou primeiro!` : 'Partida encerrada';
    renderRanking();
    $('revealBoard').replaceChildren(...orderedPlayers().map(p => seat(p, { reveal: true })));
    $('endHistoryList').closest('section').hidden = !state.showHistory;
    if (state.showHistory) renderHistoryInto($('endHistoryList'), $('endHistoryTabs'), { newestFirst: false });
    $('endedActions').replaceChildren(isHost()
      ? el('button', { class: 'primary', text: 'Nova partida', onclick: () => send('lobby') })
      : el('p', { class: 'muted', text: 'Aguardando o host começar outra…' }));
  }

  function render() {
    if (!state) return renderHome();
    $('codeChip').textContent = state.code;
    ({ lobby: renderLobby, choosing: renderChoosing, playing: renderPlaying, ended: renderEnded })[state.phase]();
  }

  function tickTimer() {
    const ring = $('timer');
    if (!ring || !state?.turnEndsAt) return;
    const left = Math.max(0, Math.ceil((state.turnEndsAt - (Date.now() + clockOffset)) / 1000));
    $('timerText').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    ring.style.setProperty('--p', left / TURN_SECONDS);
    ring.classList.toggle('low', left <= 10);
  }
  setInterval(tickTimer, 250);

  // ---------- eventos da página ----------
  $('homeForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('nameInput').value.trim();
    if (!name) return toast('Digite seu nome primeiro.');
    localStorage.setItem(NAME_KEY, name);
    // Enter no campo de nome: entra na sala do link, ou cria sala na tela normal.
    const viaLink = !$('linkJoin').hidden;
    const visibleSubmitter = e.submitter && e.submitter.offsetParent !== null ? e.submitter : null;
    const intent = visibleSubmitter?.dataset.intent ?? (viaLink ? 'join' : 'create');
    if (intent === 'join') {
      const code = $('codeInput').value.trim().toUpperCase();
      if (code.length !== 4) return toast('O código tem 4 letras.');
      send('join', { name, code });
    } else {
      send('create', { name, settings: readSettings($('createSettings')) });
    }
  });
  $('codeInput').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase(); });
  $('createSettings').addEventListener('change', () => syncLiveToggle($('createSettings')));
  $('notThisRoom').addEventListener('click', () => {
    history.replaceState(null, '', location.pathname);
    $('codeInput').value = '';
    renderHome();
  });
  $('chooseForm').addEventListener('submit', e => {
    e.preventDefault();
    send('choose', { character: $('characterInput').value });
    $('characterInput').value = '';
  });
  $('giantCode').addEventListener('click', copyLink);
  $('codeChip').addEventListener('click', copyLink);
  $('leaveBtn').addEventListener('click', () => {
    if (!confirm('Sair da sala?')) return;
    send('leave');
    resetToHome();
  });
  // Logo: volta para a tela inicial (se estiver numa sala, pergunta antes de sair).
  $('homeLink').addEventListener('click', e => {
    e.preventDefault();
    if (state) {
      if (!confirm('Sair da sala e voltar ao início?')) return;
      send('leave');
    }
    $('codeInput').value = '';
    resetToHome();
  });

  function resetToHome() {
    sessionStorage.removeItem(TOKEN_KEY);
    state = null;
    history.replaceState(null, '', location.pathname);
    render();
  }

  function guessMessage(g, next) {
    const mine = g.playerId === next.me;
    const who = nameOf(g.playerId);
    if (g.byHost) return mine ? `O host marcou que você acertou! Era “${next.characters[next.me]}”.` : `O host marcou que ${who} acertou!`;
    if (g.correct) return mine ? `Você acertou! Era “${next.characters[next.me]}”.` : `${who} acertou! Era “${next.characters[g.playerId]}”.`;
    return mine ? `Errou! “${g.text}” não é você. Perdeu a vez.` : `${who} chutou “${g.text}” e errou!`;
  }

  // ---------- eventos do servidor ----------
  socket.on('connect', () => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (token) send('resume', { token });
  });
  socket.on('session', ({ token, code }) => {
    sessionStorage.setItem(TOKEN_KEY, token);
    history.replaceState(null, '', `?sala=${code}`);
  });
  socket.on('state', next => {
    const prevPhase = state?.phase;
    const prevGuess = JSON.stringify(state?.lastGuess ?? null);
    clockOffset = next.serverNow - Date.now();
    state = next;
    render();
    const g = next.lastGuess;
    // Só avisa de chutes ao vivo, não ao reabrir a página.
    if (prevPhase && g && JSON.stringify(g) !== prevGuess) toast(guessMessage(g, next));
    if (prevPhase === 'choosing' && next.phase === 'playing') toast(`Começou! Primeiro: ${nameOf(next.turnId)}`);
    if (prevPhase === 'lobby' && next.phase === 'choosing') toast('Sorteio feito! Escolha o personagem.');
  });
  // Servidor subiu com versão nova: recarrega para pegar os arquivos novos.
  // A sessão (sessionStorage) sobrevive ao reload, então o jogador volta à sala.
  socket.on('build', serverBuild => {
    const pageBuild = document.documentElement.dataset.build;
    if (pageBuild && serverBuild !== pageBuild) location.reload();
  });
  socket.on('fail', message => toast(message));

  // Versão no canto: "v 01/12 04:12" a partir de "20261201-041233".
  (function showVersion() {
    const build = document.documentElement.dataset.build;
    const m = build && build.match(/^\d{4}(\d{2})(\d{2})-(\d{2})(\d{2})/);
    $('version').textContent = m ? `v ${m[2]}/${m[1]} ${m[3]}:${m[4]}` : 'v dev';
    $('version').title = build ? `Versão ${build}` : 'Versão de desenvolvimento';
  })();
  socket.on('expired', resetToHome);
  socket.on('kicked', () => { toast('Você foi removido da sala.'); resetToHome(); });
  socket.on('disconnect', () => toast('Conexão perdida… tentando voltar.'));

  render();
})();
