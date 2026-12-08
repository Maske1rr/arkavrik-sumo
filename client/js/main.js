/* Главный модуль: экраны, лобби, игровой цикл, предсказание и интерполяция. */
(function () {
  'use strict';
  const G = GameShared, { C, ST } = G;
  const $ = (id) => document.getElementById(id);
  const DT = 1 / C.TICK;
  const INTERP = 0.1; // сек задержки интерполяции соперников

  const net = new Net();
  const rnd = new Renderer($('game'));

  const S = {
    screen: 'menu',
    me: null,           // { id, slot }
    code: null,
    room: null,
    snaps: [],
    clockOff: null,
    pred: null,         // предсказанное состояние своего Аркаврика
    predOn: false,
    hist: [],
    seq: 0,
    acc: 0,
    lastCd: -1,
    lastPhase: null,
    lastMatchNo: -1,
    resultsShownFor: -1,
    lostAt: 0,
    view: null,
    spectator: false,
  };

  // ================================================== экраны
  const SCREENS = ['menu', 'howto', 'lobby', 'results'];
  function show(name) {
    S.screen = name;
    for (const s of SCREENS) $('scr-' + s).classList.toggle('hidden', s !== name);
    const inGame = name === 'game';
    $('hud').classList.toggle('hidden', !inGame);
    $('touch').classList.toggle('hidden', !(inGame && Input.state.touch && !S.spectator));
    if (Input.state.touch) $('hud-hint').classList.add('hidden');
  }

  function overlay(text, sub, withBtn) {
    if (!text) { $('overlay').classList.add('hidden'); return; }
    $('overlay').classList.remove('hidden');
    $('ov-text').textContent = text;
    $('ov-sub').textContent = sub || '';
    $('ov-btn').classList.toggle('hidden', !withBtn);
  }

  function toast(text, slot) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    if (slot >= 0) { el.style.borderColor = C.COLORS[slot]; el.style.color = C.COLORS[slot]; }
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 3200);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }

  let announceTimer = 0;
  function announce(text, color, ms) {
    const el = $('announce');
    el.textContent = text;
    el.style.color = color || '';
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    clearTimeout(announceTimer);
    if (ms !== 0) announceTimer = setTimeout(() => { el.textContent = ''; }, ms || 1200);
  }

  // ================================================== меню
  const nameInp = $('inp-name'), codeInp = $('inp-code');
  nameInp.value = localStorage.getItem('ark_name') || '';
  nameInp.addEventListener('input', () => localStorage.setItem('ark_name', nameInp.value.trim()));
  codeInp.addEventListener('input', () => { codeInp.value = codeInp.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  codeInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });

  const params = new URLSearchParams(location.search);
  const inviteCode = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (inviteCode) {
    codeInp.value = inviteCode;
    $('btn-join').textContent = 'ВОЙТИ В ' + inviteCode;
    $('btn-join').classList.add('primary');
    $('btn-create').classList.remove('primary');
  }

  function playerName() { return (nameInp.value.trim() || 'АРКАВРИК').toUpperCase().slice(0, 12); }

  async function connectThen(fn) {
    Sound.init(); Sound.startMusic();
    overlay('ПОДКЛЮЧЕНИЕ…', '');
    net.handlers.slow = () => overlay('СЕРВЕР ПРОСЫПАЕТСЯ…', 'Бесплатный сервер засыпает без игроков. Первое подключение может занять до минуты — Аркаврик уже бежит его будить!');
    try {
      await net.open();
      fn();
    } catch (e) {
      overlay('НЕТ СВЯЗИ С СЕРВЕРОМ', 'Проверь интернет и попробуй ещё раз. Адрес: ' + serverUrl(), true);
    }
  }

  $('btn-create').onclick = () => { Sound.play('click'); connectThen(() => net.send({ t: 'create', name: playerName() })); };
  $('btn-join').onclick = () => {
    Sound.play('click');
    const code = codeInp.value.trim();
    if (code.length !== 4) { codeInp.focus(); toast('Введи код из 4 символов'); return; }
    connectThen(() => net.send({ t: 'join', code, name: playerName() }));
  };
  $('btn-howto').onclick = () => { Sound.play('click'); show('howto'); };
  $('btn-howto-back').onclick = () => { Sound.play('click'); show('menu'); };
  $('ov-btn').onclick = () => { overlay(null); goMenu(); };

  function goMenu() {
    net.close();
    S.me = null; S.code = null; S.room = null; S.snaps = []; S.view = null; S.predOn = false;
    S.lastPhase = null;
    show('menu');
    if (inviteCode) history.replaceState(null, '', location.pathname);
  }

  function leave() {
    Sound.play('leave');
    net.send({ t: 'leave' });
    setTimeout(goMenu, 50);
  }
  $('btn-leave').onclick = leave;
  $('btn-res-leave').onclick = leave;
  $('btn-quit').onclick = () => { if (confirm('Выйти из матча?')) leave(); };

  function toggleMute() {
    Sound.init();
    Sound.setMuted(!Sound.muted);
    if (!Sound.muted) Sound.startMusic();
    $('btn-mute').classList.toggle('off', Sound.muted);
    $('btn-mute-hud').classList.toggle('off', Sound.muted);
  }
  $('btn-mute').onclick = toggleMute;
  $('btn-mute-hud').onclick = toggleMute;
  $('btn-mute').classList.toggle('off', Sound.muted);
  $('btn-mute-hud').classList.toggle('off', Sound.muted);
  addEventListener('keydown', (e) => { if (e.code === 'KeyM' && e.target.tagName !== 'INPUT') toggleMute(); });
  document.addEventListener('pointerdown', () => { Sound.init(); Sound.startMusic(); }, { once: true });
  document.querySelectorAll('.btn').forEach((b) => b.addEventListener('mouseenter', () => Sound.play('hover')));

  // пасхалка: код Konami — режим «зелёного монитора»
  addEventListener('konami', () => {
    document.body.classList.toggle('mono');
    Sound.init(); Sound.play('oneup');
    toast(document.body.classList.contains('mono') ? '↑↑↓↓←→←→BA — РЕЖИМ ЗЕЛЁНОГО МОНИТОРА!' : 'ЦВЕТ ВОЗВРАЩЁН', 0);
  });

  // ================================================== лобби
  $('btn-copy-code').onclick = () => copy(S.code, 'Код скопирован!');
  $('btn-copy-link').onclick = () => copy(inviteLink(), 'Ссылка скопирована!');
  function inviteLink() { return location.origin + location.pathname + '?room=' + S.code; }
  function copy(text, msg) {
    Sound.play('click');
    const done = () => toast(msg, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand('copy'); done(); } catch { prompt('Скопируй:', text); } ta.remove();
  }

  $('btn-ready').onclick = () => {
    Sound.play('click');
    const mine = myRoomPlayer();
    net.send({ t: 'ready', v: !(mine && mine.ready) });
  };
  $('btn-rematch').onclick = $('btn-ready').onclick;

  const TIPS = [
    'СОВЕТ: рывок (ПРОБЕЛ) в соперника отбрасывает его втрое дальше обычного толчка.',
    'СОВЕТ: промахнулся рывком у края — улетишь сам. Рывок перезаряжается ~1 секунду.',
    'СОВЕТ: бамперы-пинболы вращаются и отшвыривают всех. Загони соперника прямо в них!',
    'СОВЕТ: МЕГА-ЗАВР тяжёлый — его почти не сдвинуть. Используй момент и толкай!',
    'СОВЕТ: РЁВ раскидывает всех вокруг. Подбери его, когда соперники рядом с краем.',
    'СОВЕТ: после 0:20 арена начинает сжиматься. Розовый пунктир — её будущая граница.',
  ];
  let tipI = Math.floor(Math.random() * TIPS.length);
  setInterval(() => { tipI = (tipI + 1) % TIPS.length; $('lobby-tip').textContent = TIPS[tipI]; }, 5000);
  $('lobby-tip').textContent = TIPS[tipI];

  const slotCanvases = [];
  function renderLobby() {
    const r = S.room; if (!r) return;
    $('room-code').textContent = r.code;
    const box = $('slots');
    if (!box.children.length) {
      for (let i = 0; i < C.MAX_PLAYERS; i++) {
        const d = document.createElement('div');
        d.className = 'slot empty';
        const cv = document.createElement('canvas'); cv.width = 72; cv.height = 72;
        slotCanvases.push(cv);
        d.innerHTML = '<div class="you"></div>';
        d.appendChild(cv);
        d.insertAdjacentHTML('beforeend', '<div class="nm"></div><div class="st"></div>');
        box.appendChild(d);
      }
    }
    for (let i = 0; i < C.MAX_PLAYERS; i++) {
      const el = box.children[i];
      const p = r.players.find((q) => q.slot === i);
      const cv = slotCanvases[i];
      el.className = 'slot';
      el.style.borderColor = '';
      el.style.boxShadow = '';
      if (!p) {
        el.classList.add('empty');
        el.querySelector('.nm').textContent = 'СВОБОДНО';
        el.querySelector('.st').textContent = '';
        el.querySelector('.you').textContent = '';
        cv.getContext('2d').clearRect(0, 0, 72, 72);
        cv.style.opacity = 0;
        continue;
      }
      cv.style.opacity = 1;
      Sprites.portrait(cv, i, { crown: p.id === r.host, frame: p.ready ? Math.floor(performance.now() / 200) % 2 : 0 });
      el.style.borderColor = C.COLORS[i];
      el.style.boxShadow = `0 0 16px ${C.COLORS[i]}`;
      el.classList.add(p.ready ? 'ready' : 'wait');
      if (!p.conn) el.classList.add('off');
      el.querySelector('.nm').textContent = p.name;
      el.querySelector('.nm').style.color = C.COLORS[i];
      el.querySelector('.st').textContent = !p.conn ? 'НЕТ СВЯЗИ' : p.ready ? 'ГОТОВ!' : 'НЕ ГОТОВ';
      el.querySelector('.you').textContent = (S.me && p.id === S.me.id ? '▼ ТЫ' : '') + (p.id === r.host ? ' ХОСТ' : '');
    }
    const conn = r.players.filter((p) => p.conn);
    const ready = conn.filter((p) => p.ready).length;
    const mine = myRoomPlayer();
    $('btn-ready').textContent = mine && mine.ready ? 'НЕ ГОТОВ' : 'Я ГОТОВ!';
    $('btn-ready').classList.toggle('on', !!(mine && mine.ready));
    let st;
    if (conn.length < C.MIN_PLAYERS) st = 'Ждём соперника — отправь другу код или ссылку!';
    else if (ready < conn.length) st = `Готовы ${ready} из ${conn.length}. Матч стартует, когда готовы все.`;
    else st = 'Все готовы! Поехали!';
    $('lobby-status').textContent = st;
  }

  function myRoomPlayer() { return S.room && S.me && S.room.players.find((p) => p.id === S.me.id); }

  // ================================================== результаты
  function renderResults() {
    const r = S.room; if (!r || !r.results) return;
    const res = r.results;
    const list = res.list;
    const win = list[0];
    const wbox = $('winner');
    if (S.resultsShownFor !== r.matchNo) {
      S.resultsShownFor = r.matchNo;
      wbox.innerHTML = '';
      if (win) {
        const cv = document.createElement('canvas'); cv.width = 120; cv.height = 120;
        Sprites.portrait(cv, win.slot, { crown: true });
        wbox.appendChild(cv);
        const t = document.createElement('div');
        t.innerHTML = `ПОБЕДИЛ <span style="color:${C.COLORS[win.slot]}">${esc(win.name)}</span>!`;
        wbox.appendChild(t);
        if (win.perfect) wbox.insertAdjacentHTML('beforeend', '<div class="perfect">★ PERFECT! ★</div>');
        if (res.timeUp) wbox.insertAdjacentHTML('beforeend', '<div style="font-size:9px;color:#a58fc9">ВРЕМЯ ВЫШЛО — ПОБЕДА ПО ЖИЗНЯМ</div>');
      }
      const iWon = win && S.me && win.id === S.me.id;
      if (iWon) Sound.play('win'); else Sound.play('lose');
      rnd.confetti();
      const tb = $('res-table');
      tb.innerHTML = '<tr><th>МЕСТО</th><th>ИГРОК</th><th>K.O.</th><th>ПАДЕНИЯ</th><th>ЖИЗНИ</th></tr>' +
        list.map((p) => `<tr class="${S.me && p.id === S.me.id ? 'me' : ''}">
          <td class="place" style="color:${p.place === 1 ? '#ffd23b' : '#f2e9ff'}">${p.place}</td>
          <td style="color:${C.COLORS[p.slot]}">${esc(p.name)}${p.left ? ' <span style="color:#a58fc9">(ушёл)</span>' : ''}</td>
          <td>${p.kos}</td><td>${p.falls}</td><td>${'♥'.repeat(p.lives) || '—'}</td></tr>`).join('');
    }
    const conn = r.players.filter((p) => p.conn);
    const ready = conn.filter((p) => p.ready).length;
    const mine = myRoomPlayer();
    $('btn-rematch').textContent = mine && mine.ready ? 'ЖДУ ДРУГИХ…' : 'РЕВАНШ!';
    $('btn-rematch').classList.toggle('on', !!(mine && mine.ready));
    $('res-status').textContent = conn.length < C.MIN_PLAYERS
      ? 'Соперники ушли. Позови новых по коду ' + r.code
      : `Реванш: готовы ${ready} из ${conn.length}`;
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // ================================================== сеть
  net.on('joined', (m) => {
    S.me = { id: m.you, slot: m.slot };
    S.code = m.code;
    net.setToken(m.token);
    overlay(null);
    Sound.play('join');
    if (location.search.indexOf(m.code) < 0) history.replaceState(null, '', location.pathname + '?room=' + m.code);
  });

  net.on('err', (m) => {
    if (m.code === 'norejoin') { net.setToken(null); overlay(null); goMenu(); toast('Не удалось вернуться: ' + m.msg); return; }
    overlay(null);
    toast(m.msg || 'Ошибка');
    Sound.play('leave');
  });

  net.on('room', (m) => {
    const prev = S.room;
    S.room = m;
    if (!S.me) return;
    const mine = m.players.find((p) => p.id === S.me.id);
    if (mine) S.me.slot = mine.slot;
    if (m.phase !== S.lastPhase || m.matchNo !== S.lastMatchNo) onPhase(m.phase, prev);
    S.lastPhase = m.phase; S.lastMatchNo = m.matchNo;
    if (m.phase === 'lobby') renderLobby();
    if (m.phase === 'results') renderResults();
  });

  function onPhase(phase) {
    if (phase === 'lobby') { show('lobby'); S.view = null; }
    else if (phase === 'countdown' || phase === 'playing') {
      const mine = myRoomPlayer();
      S.spectator = !(mine && mine.inMatch);
      if (phase === 'countdown') { S.snaps = []; S.clockOff = null; S.predOn = false; S.lastCd = -1; S.hist = []; }
      show('game');
      if (S.spectator) announce('ИДЁТ МАТЧ\nТЫ ЗРИТЕЛЬ', '#3bf0ff', 2500);
    } else if (phase === 'results') {
      show('results');
    }
  }

  net.on('ev', (m) => handleEvents(m.ev));

  net.on('s', (m) => {
    const now = performance.now() / 1000;
    const st = m.tk / C.TICK;
    const sample = now - st;
    if (S.clockOff === null || sample < S.clockOff || Math.abs(sample - S.clockOff) > 1) S.clockOff = sample;
    else S.clockOff += (sample - S.clockOff) * 0.02;
    const map = new Map();
    for (const p of m.ps) map.set(p.id, p);
    S.snaps.push({ st, tm: m.tm, R: m.R, pk: m.pk, ps: map, ph: m.ph, cd: m.cd });
    if (S.snaps.length > 40) S.snaps.shift();
    if (m.ph === 'countdown') {
      const c = Math.ceil(m.cd);
      if (c !== S.lastCd && c > 0) { S.lastCd = c; announce(String(c), '#ffd23b', 900); Sound.play('beep'); }
    }
    reconcile(m);
    handleEvents(m.ev);
  });

  net.on('lost', () => {
    if (!S.me) return;
    S.lostAt = performance.now();
    overlay('СВЯЗЬ ПОТЕРЯНА', 'Переподключаемся… Матч продолжается, твой Аркаврик ждёт тебя 15 секунд.');
    tryReconnect();
  });

  async function tryReconnect() {
    if (!S.me || !net.token) return;
    if (performance.now() - S.lostAt > 30000) {
      overlay('НЕ УДАЛОСЬ ВЕРНУТЬСЯ', 'Связь с сервером не восстановилась.', true);
      return;
    }
    try {
      await net.open();
      net.send({ t: 'rejoin', token: net.token });
    } catch {
      setTimeout(tryReconnect, 1500);
    }
  }

  // при обновлении страницы — пробуем вернуться в свою комнату
  if (net.token) {
    connectThen(() => net.send({ t: 'rejoin', token: net.token }));
  }

  // ================================================== события матча
  const PK_TEXT = { mega: 'МЕГА-ЗАВР!', turbo: 'ТУРБО!', roar: 'Р-Р-РЁВ!', oneup: '1UP' };
  function playerPos(id) {
    if (!S.view) return null;
    return S.view.players.find((p) => p.id === id) || null;
  }
  function nameOf(id) {
    const p = S.room && S.room.players.find((q) => q.id === id);
    return p ? p.name : '???';
  }
  function slotOf(id) {
    const p = S.room && S.room.players.find((q) => q.id === id);
    return p ? p.slot : 0;
  }
  function isMe(id) { return S.me && id === S.me.id; }

  function handleEvents(list) {
    if (!list) return;
    for (const e of list) {
      switch (e.e) {
        case 'toast': toast(e.text, e.slot); break;
        case 'go': announce('В БОЙ!', '#b6ff3b', 900); Sound.play('go'); rnd.flash('#b6ff3b', 0.15); break;
        case 'countdown': break;
        case 'dash': {
          const p = playerPos(e.id);
          if (p) rnd.ring(p.x, p.y, C.COLORS[slotOf(e.id)], 40, 4, 0.25);
          if (isMe(e.id)) Sound.play('dash');
          break;
        }
        case 'hit': {
          const k = Math.min(1, e.p / 900);
          rnd.burst(e.x, e.y, '#ffffff', 8 + k * 20, 250 + k * 300);
          rnd.burst(e.x, e.y, C.COLORS[slotOf(e.a)], 6 + k * 10, 300);
          rnd.burst(e.x, e.y, C.COLORS[slotOf(e.b)], 6 + k * 10, 300);
          rnd.ring(e.x, e.y, '#ffffff', 40 + k * 80, 6);
          const mine = isMe(e.a) || isMe(e.b);
          rnd.shake((mine ? 14 : 6) * (0.4 + k));
          if (e.dash) { rnd.text(e.x, e.y - 30, ['БАМ!', 'БУМ!', 'ХРЯСЬ!', 'ТЫДЫЩ!'][Math.floor(Math.random() * 4)], '#ffd23b', 18); rnd.flash('#ffffff', mine ? 0.12 : 0.05); }
          Sound.play('hit', e.p);
          break;
        }
        case 'bump':
          rnd.bump(e.i);
          rnd.burst(e.x, e.y, '#3bf0ff', 12, 260);
          Sound.play('bump');
          break;
        case 'fall':
          rnd.ring(e.x, e.y, '#ff4fd8', 70, 6, 0.6);
          Sound.play('fall');
          if (isMe(e.id)) rnd.shake(18);
          break;
        case 'ko': {
          const v = playerPos(e.victim);
          const x = v ? v.x : 0, y = v ? v.y : 0;
          rnd.text(x * 0.8, y * 0.8, 'K.O.!', C.COLORS[slotOf(e.by)], 34);
          rnd.burst(x, y, C.COLORS[slotOf(e.by)], 40, 500, 6);
          rnd.flash(C.COLORS[slotOf(e.by)], 0.2);
          Sound.play('ko');
          if (isMe(e.by)) announce('ТЫ ВЫБИЛ\n' + nameOf(e.victim) + '!', C.COLORS[slotOf(e.by)], 1300);
          else if (isMe(e.victim)) announce(nameOf(e.by) + '\nВЫБИЛ ТЕБЯ!', '#ff4fd8', 1300);
          break;
        }
        case 'selfko': {
          const v = playerPos(e.victim);
          if (v) rnd.text(v.x * 0.8, v.y * 0.8, 'УПС!', '#a58fc9', 22);
          if (isMe(e.victim)) announce('САМ УПАЛ!', '#a58fc9', 1000);
          break;
        }
        case 'out':
          if (isMe(e.id)) announce('ТЫ ВЫБЫЛ\nСМОТРИ ФИНАЛ', '#ff4fd8', 2200);
          else toast(`${nameOf(e.id)} ${e.left ? 'покинул матч' : 'выбыл!'}`, slotOf(e.id));
          break;
        case 'pick': {
          const col = (PK_STYLE[e.type] || {}).color || '#fff';
          rnd.text(e.x, e.y - 40, PK_TEXT[e.type] || '!', col, 16);
          rnd.burst(e.x, e.y, col, 24, 320);
          if (e.type === 'roar') {
            rnd.ring(e.x, e.y, '#ffd23b', C.ROAR_R, 14, 0.5);
            rnd.ring(e.x, e.y, '#ff4fd8', C.ROAR_R * 0.7, 8, 0.4);
            rnd.shake(22); rnd.flash('#ffd23b', 0.2);
            Sound.play('roar');
          } else if (e.type === 'oneup') Sound.play('oneup');
          else if (e.type === 'mega') { Sound.play('mega'); rnd.ring(e.x, e.y, col, 90, 8); }
          else Sound.play('pick');
          break;
        }
        case 'pspawn': rnd.ring(e.x, e.y, '#ffffff', 50, 3, 0.4); break;
        case 'spawn': {
          const col = C.COLORS[slotOf(e.id)];
          rnd.ring(e.x, e.y, col, 70, 6, 0.5);
          rnd.burst(e.x, e.y, col, 18, 220);
          if (isMe(e.id)) Sound.play('spawn');
          break;
        }
        case 'end': rnd.flash('#ffffff', 0.4); break;
        default:
      }
    }
  }

  // ================================================== предсказание своего Аркаврика
  function myServerState(m) { return S.me && m.ps.find((p) => p.id === S.me.id); }

  function snapPred(sp) {
    S.pred = Object.assign(G.newPlayerState(), {
      x: sp.x, y: sp.y, vx: sp.vx, vy: sp.vy, face: sp.f, dashCd: sp.dc,
      mega: sp.mg, turbo: sp.tb, lastDash: Input.state.dash,
    });
    S.hist = [];
  }

  function reconcile(m) {
    const sp = myServerState(m);
    if (!sp || m.ph !== 'playing' || sp.st !== ST.ALIVE || S.spectator) { S.predOn = false; return; }
    if (!S.predOn) { snapPred(sp); S.predOn = true; return; }
    const P = S.pred;
    P.mega = sp.mg; P.turbo = sp.tb;
    const idx = S.hist.findIndex((h) => h.s === m.ack);
    if (idx < 0) {
      if (S.hist.length && m.ack > S.hist[S.hist.length - 1].s) snapPred(sp);
      return;
    }
    const h = S.hist[idx];
    S.hist = S.hist.slice(idx + 1);
    const ex = sp.x - h.x, ey = sp.y - h.y;
    const evx = sp.vx - h.vx, evy = sp.vy - h.vy;
    const big = Math.hypot(ex, ey) > 140;
    const kp = big ? 1 : 0.3;
    const kv = Math.hypot(evx, evy) > 120 ? 1 : 0.5;
    const dcErr = sp.dc - h.dc;
    const apply = (o) => {
      o.x += ex * kp; o.y += ey * kp; o.vx += evx * kv; o.vy += evy * kv;
      if (Math.abs(dcErr) > 0.15) o.dc = Math.max(0, o.dc + dcErr);
    };
    for (const hh of S.hist) apply(hh);
    P.x += ex * kp; P.y += ey * kp; P.vx += evx * kv; P.vy += evy * kv;
    if (Math.abs(dcErr) > 0.15) P.dashCd = Math.max(0, P.dashCd + dcErr);
  }

  function fixedStep() {
    const inp = Input.read();
    S.seq++;
    net.send({ t: 'in', s: S.seq, x: +inp.x.toFixed(3), y: +inp.y.toFixed(3), d: inp.dash });
    if (S.predOn && S.pred) {
      const P = S.pred;
      G.tickTimers(P, DT);
      G.applyControl(P, { x: inp.x, y: inp.y, d: inp.dash }, DT);
      G.integrate(P, DT);
      const latest = S.snaps[S.snaps.length - 1];
      if (latest) G.collideBumpers(P, G.bumpers(latest.tm + S.netAhead()));
      S.hist.push({ s: S.seq, x: P.x, y: P.y, vx: P.vx, vy: P.vy, dc: P.dashCd });
      if (S.hist.length > 120) S.hist.shift();
    }
  }
  S.netAhead = () => (net.rtt / 2000);

  // ================================================== интерполяция и вид
  function buildView() {
    if (!S.snaps.length) return null;
    const now = performance.now() / 1000;
    const rt = now - S.clockOff - INTERP;
    let a = S.snaps[0], b = null;
    for (let i = S.snaps.length - 1; i >= 0; i--) {
      if (S.snaps[i].st <= rt) { a = S.snaps[i]; b = S.snaps[i + 1] || null; break; }
    }
    let k = 0;
    if (b) k = Math.max(0, Math.min(1, (rt - a.st) / (b.st - a.st || 1)));
    const last = S.snaps[S.snaps.length - 1];
    const tm = b ? a.tm + (b.tm - a.tm) * k : a.tm;
    const R = b ? a.R + (b.R - a.R) * k : a.R;
    const players = [];
    const ref = b || a;
    for (const [id, pb] of ref.ps) {
      const pa = a.ps.get(id) || pb;
      const v = Object.assign({}, pb);
      if (b && pa.st === pb.st) {
        v.x = pa.x + (pb.x - pa.x) * k;
        v.y = pa.y + (pb.y - pa.y) * k;
      } else if (!b) {
        const ex = Math.min(0.1, Math.max(0, rt - a.st));
        if (pb.st === ST.ALIVE) { v.x += pb.vx * ex; v.y += pb.vy * ex; }
      }
      // актуальный статус «свой ли» и имя/цвет
      const rp = S.room && S.room.players.find((q) => q.id === id);
      v.slot = rp ? rp.slot : 0;
      v.name = rp ? rp.name : '';
      v.me = isMe(id);
      v.mega = v.mg;
      if (v.me) {
        const lp = last.ps.get(id) || v;
        Object.assign(v, { l: lp.l, k: lp.k, dc: lp.dc, st: lp.st, mg: lp.mg, tb: lp.tb, iv: lp.iv, ft: lp.ft });
        v.mega = v.mg;
        if (S.predOn && S.pred && lp.st === ST.ALIVE) {
          v.x = S.pred.x; v.y = S.pred.y; v.vx = S.pred.vx; v.vy = S.pred.vy; v.f = S.pred.face;
          v.dc = S.pred.dashCd; v.da = S.pred.dashT > 0 ? 1 : 0;
        }
      }
      v.face = v.f;
      players.push(v);
    }
    return { R, time: tm, bumpers: G.bumpers(tm), pickups: last.pk, players, phase: last.ph, cd: last.cd };
  }

  // ================================================== HUD
  const cardCache = new Map();
  let hudKey = '';
  function updateHud(view) {
    if (!view) return;
    const left = Math.max(0, C.MATCH_TIME - view.time);
    const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
    const tEl = $('timer');
    tEl.textContent = `${mm}:${String(ss).padStart(2, '0')}`;
    tEl.classList.toggle('hot', left < 15 && view.phase === 'playing');

    const ps = view.players.slice().sort((a, b) => a.slot - b.slot);
    const key = ps.map((p) => `${p.id}:${p.l}:${p.k}:${p.st === ST.OUT}:${p.c}:${p.name}`).join('|');
    if (key === hudKey) return;
    hudKey = key;
    const box = $('hud-cards');
    box.innerHTML = '';
    for (const p of ps) {
      const col = C.COLORS[p.slot];
      const card = document.createElement('div');
      card.className = 'card' + (p.st === ST.OUT ? ' out' : '') + (!p.c ? ' dc' : '');
      card.style.color = col;
      let cv = cardCache.get(p.slot);
      if (!cv) { cv = document.createElement('canvas'); cv.width = 32; cv.height = 32; Sprites.portrait(cv, p.slot, { glow: false }); cardCache.set(p.slot, cv); }
      card.appendChild(cv);
      const info = document.createElement('div');
      info.innerHTML = `<div class="nm">${p.me ? '▶ ' : ''}${esc(p.name)}</div><div class="lv">${'♥'.repeat(Math.max(0, p.l))}<span class="ko">K.O.×${p.k}</span></div>`;
      card.appendChild(info);
      box.appendChild(card);
    }
  }

  // ================================================== главный цикл
  let lastT = performance.now();
  const menuDino = $('menu-dino'), ovDino = $('ov-dino');
  function loop(t) {
    const dt = Math.min(0.1, (t - lastT) / 1000);
    lastT = t;
    const inMatch = S.screen === 'game' && S.room && (S.room.phase === 'playing' || S.room.phase === 'countdown');

    if (inMatch) {
      S.acc += dt;
      let n = 0;
      while (S.acc >= DT && n < 6) { fixedStep(); S.acc -= DT; n++; }
      if (n === 6) S.acc = 0;
      S.view = buildView();
      updateHud(S.view);
      const me = S.view && S.view.players.find((p) => p.me);
      const db = $('btn-dash');
      if (me) db.classList.toggle('cd', (me.dc || 0) > 0.05);
    } else {
      S.acc = 0;
    }

    rnd.frame(dt, S.screen === 'game' ? S.view : null);

    if (S.screen === 'menu') {
      const slot = Math.floor(t / 2500) % 4;
      Sprites.portrait(menuDino, slot, { frame: Math.floor(t / 180) % 2, blink: Math.floor(t / 100) % 30 === 0 });
    }
    if (!$('overlay').classList.contains('hidden')) Sprites.portrait(ovDino, 0, { frame: Math.floor(t / 120) % 2 });
    if (S.screen === 'lobby' && Math.floor(t / 200) !== Math.floor((t - dt * 1000) / 200)) renderLobby();
    requestAnimationFrame(loop);
  }

  Input.setupTouch();
  show('menu');
  requestAnimationFrame(loop);
})();
