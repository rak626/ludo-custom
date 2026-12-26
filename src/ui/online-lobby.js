import { COLORS, COLOR_HEX, COLOR_DARK } from '../engine/index.js';
import { normalizeRoomCode, isValidRoomCode, friendlyError, sortPlayers } from '../online/rooms.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

function showError(el, message) {
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

function colorPickerHtml(selected, takenBy = {}) {
  return `<div class="color-picker" role="radiogroup" aria-label="Choose a color">
    ${COLORS.map((c) => {
      const takenByMe = takenBy[c];
      const taken = Boolean(takenByMe);
      return `<label class="color-choice${taken ? ' is-taken' : ''}${c === selected ? ' is-selected' : ''}"
          style="--c:${COLOR_HEX[c]};--cd:${COLOR_DARK[c]}" title="${taken ? `${esc(takenByMe)} already chose ${c}` : c}">
        <input type="radio" name="color" value="${c}" ${c === selected ? 'checked' : ''} ${taken ? 'disabled' : ''}>
        <span class="color-choice-swatch" aria-hidden="true"></span>
        <span class="color-choice-name">${c}</span>
        <span class="color-choice-note">${taken ? `Taken · ${esc(takenByMe)}` : 'Free'}</span>
      </label>`;
    }).join('')}
  </div>`;
}

function pickFirstFreeColor(takenBy, preferred) {
  if (preferred && !takenBy[preferred]) return preferred;
  return COLORS.find((c) => !takenBy[c]) || null;
}

export function renderCreateRoom(root, { service, onBack, onCreated }) {
  let color = 'Red';
  let busy = false;

  root.innerHTML = `
    <section class="screen entry-screen">
      <div class="panel entry-panel">
        <button class="link-back" id="entry-back" type="button">← Back</button>
        <p class="eyebrow">Online room</p>
        <h2>Create a room</h2>
        <p class="muted">You'll be the host. You'll get a 6-character code to share with friends.</p>
        <form id="entry-form" novalidate>
          <label class="field-label" for="entry-name">Your name</label>
          <input id="entry-name" class="text-input" type="text" maxlength="20" autocomplete="off"
            placeholder="e.g. Rakesh" aria-label="Your name" />
          <div class="field-label">Your color</div>
          <div id="entry-colors">${colorPickerHtml(color)}</div>
          <p class="form-error" id="entry-error" role="alert" hidden></p>
          <button class="btn btn-primary btn-large" id="entry-submit" type="submit">
            <span>Create room</span>
            <small>6-character room code</small>
          </button>
        </form>
      </div>
    </section>`;

  const errorEl = root.querySelector('#entry-error');
  const nameEl = root.querySelector('#entry-name');
  const submitEl = root.querySelector('#entry-submit');
  const colorsEl = root.querySelector('#entry-colors');

  colorsEl.addEventListener('change', (e) => {
    if (e.target.matches('input[name="color"]')) {
      color = e.target.value;
      for (const label of colorsEl.querySelectorAll('.color-choice')) {
        label.classList.toggle('is-selected', label.querySelector('input').value === color);
      }
      showError(errorEl, '');
    }
  });
  nameEl.addEventListener('input', () => showError(errorEl, ''));
  root.querySelector('#entry-back').addEventListener('click', onBack);

  root.querySelector('#entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const name = nameEl.value.trim();
    if (!name) {
      showError(errorEl, 'Enter your name.');
      nameEl.focus();
      return;
    }
    busy = true;
    submitEl.disabled = true;
    submitEl.querySelector('span').textContent = 'Creating room…';
    showError(errorEl, '');
    try {
      const created = await service.createRoom({ name, color });
      busy = false;
      onCreated(created);
    } catch (err) {
      busy = false;
      submitEl.disabled = false;
      submitEl.querySelector('span').textContent = 'Create room';
      showError(errorEl, friendlyError(err).message);
    }
  });
  nameEl.focus();
}

export function renderJoinRoom(root, { service, onBack, onJoined }) {
  let code = '';
  let room = null;
  let players = [];
  let takenBy = {};
  let selectedColor = null;
  let name = '';
  let busy = false;

  root.innerHTML = `
    <section class="screen entry-screen">
      <div class="panel entry-panel">
        <button class="link-back" id="join-back" type="button">← Back</button>
        <div id="join-body"></div>
      </div>
    </section>`;
  const body = root.querySelector('#join-body');
  root.querySelector('#join-back').addEventListener('click', () => { if (!busy) onBack(); });

  function computeTaken() {
    takenBy = {};
    for (const p of players) if (p.color) takenBy[p.color] = p.name || 'Player';
  }

  function renderCode(error = '') {
    body.innerHTML = `
      <p class="eyebrow">Online room</p>
      <h2>Join a room</h2>
      <p class="muted">Enter the 6-character code from your host.</p>
      <form id="join-code-form" novalidate>
        <label class="field-label" for="join-code">Room code</label>
        <input id="join-code" class="text-input code-input" type="text" inputmode="text" maxlength="6"
          autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123" value="${esc(code)}" />
        <p class="form-error" id="join-error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
        <button class="btn btn-primary btn-large" id="join-find" type="submit">
          <span>Find room</span>
          <small>Look up the lobby</small>
        </button>
      </form>`;
    const input = body.querySelector('#join-code');
    const errorEl = body.querySelector('#join-error');
    const btn = body.querySelector('#join-find');
    input.addEventListener('input', () => {
      input.value = normalizeRoomCode(input.value);
      code = input.value;
      showError(errorEl, '');
    });
    body.querySelector('#join-code-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      code = normalizeRoomCode(input.value);
      input.value = code;
      if (!isValidRoomCode(code)) {
        showError(errorEl, 'Enter the 6-character room code.');
        input.focus();
        return;
      }
      busy = true;
      btn.disabled = true;
      btn.querySelector('span').textContent = 'Looking…';
      showError(errorEl, '');
      try {
        const result = await service.fetchRoom(code);
        busy = false;
        btn.disabled = false;
        btn.querySelector('span').textContent = 'Find room';
        if (!result.room) {
          showError(errorEl, friendlyError({ message: 'room_not_found' }).message);
        } else if (result.room.status !== 'lobby') {
          showError(errorEl, 'That game has already started.');
        } else if (result.players.length >= (result.room.max_players || 4)) {
          showError(errorEl, friendlyError({ message: 'room_full' }).message);
        } else {
          room = result.room;
          players = result.players;
          selectedColor = null;
          name = '';
          renderDetails();
        }
      } catch (err) {
        busy = false;
        btn.disabled = false;
        btn.querySelector('span').textContent = 'Find room';
        showError(errorEl, friendlyError(err).message);
      }
    });
    input.focus();
  }

  function renderDetails(message = '') {
    computeTaken();
    if (!selectedColor || takenBy[selectedColor]) selectedColor = pickFirstFreeColor(takenBy);
    const full = players.length >= (room.max_players || 4) || !COLORS.some((c) => !takenBy[c]);
    const started = room.status !== 'lobby';
    const blocked = full || started;
    const host = players.find((p) => p.id === room.host_id);
    const hostLine = `Host ${host ? host.name : '—'} · ${players.length}/${room.max_players || 4} players in lobby`;
    body.innerHTML = `
      <p class="eyebrow">Room <span class="room-code-inline">${esc(code)}</span></p>
      <h2>Join the lobby</h2>
      <p class="muted" id="join-meta">${esc(hostLine)}</p>
      <form id="join-form" novalidate>
        <label class="field-label" for="join-name">Your name</label>
        <input id="join-name" class="text-input" type="text" maxlength="20" autocomplete="off"
          placeholder="e.g. Priya" value="${esc(name)}" />
        <div class="field-row">
          <div class="field-label">Your color</div>
          <button type="button" class="link-inline" id="join-refresh">Refresh colors</button>
        </div>
        <div id="join-colors">${colorPickerHtml(selectedColor, takenBy)}</div>
        <p class="form-error" id="join-error" role="alert" ${message ? '' : 'hidden'}>${esc(message)}</p>
        <button class="btn btn-primary btn-large" id="join-submit" type="submit" ${blocked || busy ? 'disabled' : ''}>
          <span>${started ? 'Game already started' : full ? 'Room is full' : 'Join room'}</span>
          <small>${started ? 'Ask your host for a new room' : full ? 'No colors left in this lobby' : 'Take a free color and join'}</small>
        </button>
      </form>
      <button class="link-inline join-change-code" id="join-change-code" type="button">Use a different code</button>`;

    const nameEl = body.querySelector('#join-name');
    const errorEl = body.querySelector('#join-error');
    const submitEl = body.querySelector('#join-submit');
    const colorsEl = body.querySelector('#join-colors');
    const refreshEl = body.querySelector('#join-refresh');

    nameEl.addEventListener('input', () => { name = nameEl.value; showError(errorEl, ''); });
    colorsEl.addEventListener('change', (e) => {
      if (!e.target.matches('input[name="color"]')) return;
      selectedColor = e.target.value;
      for (const label of colorsEl.querySelectorAll('.color-choice')) {
        label.classList.toggle('is-selected', label.querySelector('input').value === selectedColor);
      }
      showError(errorEl, '');
    });

    async function syncAvailable(errorMessage = '') {
      name = nameEl.value;
      try {
        const result = await service.fetchRoom(code);
        busy = false;
        if (!result.room) { code = ''; renderCode('Room not found. Check the code and try again.'); return; }
        room = result.room;
        players = result.players;
        if (room.status !== 'lobby') { renderDetails('That game has already started.'); return; }
        renderDetails(errorMessage);
      } catch (err) {
        busy = false;
        renderDetails(errorMessage || friendlyError(err).message);
      }
    }

    refreshEl.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      refreshEl.textContent = 'Refreshing…';
      name = nameEl.value;
      await syncAvailable('');
    });

    body.querySelector('#join-change-code').addEventListener('click', () => {
      if (busy) return;
      code = '';
      name = '';
      selectedColor = null;
      renderCode();
    });

    body.querySelector('#join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy || blocked) return;
      name = nameEl.value.trim();
      if (!name) { showError(errorEl, 'Enter your name.'); nameEl.focus(); return; }
      if (!selectedColor || takenBy[selectedColor]) { showError(errorEl, 'Pick an available color.'); return; }
      busy = true;
      submitEl.disabled = true;
      submitEl.querySelector('span').textContent = 'Joining…';
      showError(errorEl, '');
      try {
        const joined = await service.joinRoom({ code, name, color: selectedColor });
        busy = false;
        onJoined(joined);
      } catch (err) {
        bulkSyncAfterError(err);
      }
    });

    async function bulkSyncAfterError(err) {
      const fe = friendlyError(err);
      const refreshable = ['COLOR_TAKEN', 'ROOM_STARTED', 'ROOM_FULL', 'ROOM_NOT_FOUND'].includes(fe.code);
      if (!refreshable) {
        busy = false;
        submitEl.disabled = false;
        submitEl.querySelector('span').textContent = 'Join room';
        showError(errorEl, fe.message);
        return;
      }
      name = nameEl.value;
      await syncAvailable(fe.message);
    }

    if (message && full) nameEl.focus();
    else if (!name) nameEl.focus();
  }

  renderCode();
}

export function mountRoomLobby(root, { service, code, playerId, onLeft, onInvalid, onPlaying }) {
  const roomCode = normalizeRoomCode(code);
  let data = null;
  let stopped = false;
  let cleaned = false;
  let readyBusy = false;
  let starting = false;
  let leaving = false;
  let refreshSeq = 0;
  let refreshTimer = null;
  let copyTimer = null;
  let errorMsg = '';
  let errorKind = '';
  let unsubscribe = null;

  root.innerHTML = `
    <section class="screen lobby-screen">
      <div class="panel lobby-panel">
        <div class="lobby-topbar">
          <button class="link-back" id="lobby-leave" type="button">← Leave room</button>
          <div class="conn-pill" id="conn-pill" data-state="connecting" role="status">
            <span class="conn-dot" aria-hidden="true"></span>
            <span id="conn-text">Connecting to live updates…</span>
          </div>
        </div>
        <p class="eyebrow">Online lobby</p>
        <div class="lobby-header">
          <div>
            <h2>Room <span class="room-code" id="room-code">${esc(roomCode)}</span></h2>
            <p class="muted">Share this code with friends. They join from “Join with code”.</p>
          </div>
          <button class="btn btn-secondary" id="copy-code" type="button">Copy code</button>
        </div>
        <div class="lobby-slots" id="lobby-slots" aria-live="polite"></div>
        <div class="lobby-error-wrap"><p class="form-error" id="lobby-error" role="alert" hidden></p></div>
        <div class="lobby-load" id="lobby-load">
          <p class="muted" id="lobby-load-text">Loading room…</p>
          <button class="btn btn-secondary" id="lobby-retry" type="button" hidden>Retry</button>
        </div>
        <div class="lobby-controls" id="lobby-controls" hidden>
          <div class="lobby-ready-row">
            <button class="btn btn-secondary" id="ready-btn" type="button">Ready up</button>
            <button class="btn btn-primary" id="start-btn" type="button" hidden disabled>Start game</button>
          </div>
          <p class="hint" id="lobby-hint"></p>
        </div>
      </div>
    </section>`;

  const els = {
    leave: root.querySelector('#lobby-leave'),
    pill: root.querySelector('#conn-pill'),
    connText: root.querySelector('#conn-text'),
    code: root.querySelector('#room-code'),
    copy: root.querySelector('#copy-code'),
    slots: root.querySelector('#lobby-slots'),
    error: root.querySelector('#lobby-error'),
    load: root.querySelector('#lobby-load'),
    loadText: root.querySelector('#lobby-load-text'),
    retry: root.querySelector('#lobby-retry'),
    controls: root.querySelector('#lobby-controls'),
    readyBtn: root.querySelector('#ready-btn'),
    startBtn: root.querySelector('#start-btn'),
    hint: root.querySelector('#lobby-hint'),
  };

  const CONN_LABEL = {
    connecting: 'Connecting to live updates…',
    live: 'Live updates on',
    reconnecting: 'Reconnecting…',
  };

  function setConn(state) {
    els.pill.dataset.state = state;
    els.connText.textContent = CONN_LABEL[state] || CONN_LABEL.connecting;
  }

  function setError(message, kind = '') {
    errorMsg = message || '';
    errorKind = errorMsg ? kind : '';
    showError(els.error, errorMsg);
  }

  function slotHtml(color) {
    const p = data.players.find((x) => x.color === color);
    const style = `--pcolor:${COLOR_HEX[color]};--pdark:${COLOR_DARK[color]}`;
    if (!p) {
      return `<div class="slot-card is-empty" style="${style}">
        <span class="slot-color-dot" aria-hidden="true"></span>
        <div class="slot-info">
          <div class="slot-name">Waiting for player…</div>
          <div class="slot-meta">${color}</div>
        </div>
        <span class="slot-status">Empty</span>
      </div>`;
    }
    const isMe = p.id === playerId;
    const isHost = p.id === data.room.host_id;
    const badges = [
      isMe ? '<span class="badge badge-you">You</span>' : '',
      isHost ? '<span class="badge badge-host">Host</span>' : '',
      p.is_connected === false ? '<span class="badge badge-offline">Offline</span>' : '',
    ].join('');
    return `<div class="slot-card${p.is_ready ? ' is-ready' : ''}" style="${style}">
      <span class="slot-color-dot" aria-hidden="true"></span>
      <div class="slot-info">
        <div class="slot-name">${esc(p.name)} ${badges}</div>
        <div class="slot-meta">${color}${isHost ? ' · room host' : ''}</div>
      </div>
      <span class="slot-status${p.is_ready ? ' is-ready' : ''}">${p.is_ready ? 'Ready' : 'Not ready'}</span>
    </div>`;
  }

  function render() {
    if (!data) return;
    const { room, players, me } = data;
    const isHost = room.host_id === me.id;
    const readyCount = players.filter((p) => p.is_ready).length;
    const unready = players.length - readyCount;
    els.load.hidden = true;
    els.controls.hidden = false;
    els.leave.disabled = leaving;
    els.slots.innerHTML = COLORS.map(slotHtml).join('');
    showError(els.error, errorMsg);

    els.readyBtn.disabled = readyBusy || leaving || starting;
    els.readyBtn.textContent = readyBusy ? 'Saving…' : me.is_ready ? 'Cancel ready' : 'Ready up';
    els.readyBtn.className = `btn ${me.is_ready ? 'btn-secondary' : 'btn-primary'}`;

    const canStart = me.is_ready && readyCount >= 2;
    els.startBtn.hidden = !isHost;
    els.startBtn.disabled = !canStart || starting || readyBusy || leaving;
    els.startBtn.textContent = starting ? 'Starting…' : 'Start game';

    let hint;
    if (!me.is_ready) {
      hint = isHost
        ? 'Ready up before starting. At least 2 ready players are needed.'
        : 'Ready up so the host can start. At least 2 ready players are needed.';
    } else if (readyCount < 2) {
      hint = `Waiting for at least 2 ready players (${readyCount}/2).`;
    } else if (isHost) {
      hint = unready > 0
        ? `${unready} unready ${unready === 1 ? 'player' : 'players'} will be removed when you start.`
        : 'Everyone is ready — start when you like.';
    } else {
      hint = 'All set — waiting for the host to start.';
    }
    els.hint.textContent = hint;
  }

  function showInitialError(message) {
    els.slots.innerHTML = '';
    els.controls.hidden = true;
    els.load.hidden = false;
    els.loadText.textContent = message;
    els.retry.hidden = false;
  }

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    stopped = true;
    clearTimeout(refreshTimer);
    clearTimeout(copyTimer);
    if (unsubscribe) {
      try { unsubscribe(); } catch { /* ignore */ }
      unsubscribe = null;
    }
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  function transitionInvalid(reason) {
    if (stopped) return;
    cleanup();
    onInvalid?.(reason);
  }

  function transitionPlaying(info) {
    if (stopped) return;
    cleanup();
    onPlaying?.(info);
  }

  function scheduleRefresh() {
    if (stopped) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 40);
  }

  async function refresh() {
    const seq = ++refreshSeq;
    try {
      const res = await service.fetchRoom(roomCode);
      if (stopped || seq !== refreshSeq) return;
      if (!res.room) { transitionInvalid('room_closed'); return; }
      const me = res.players.find((p) => p.id === playerId);
      if (!me) { transitionInvalid('removed'); return; }
      if (res.room.status === 'playing') {
        transitionPlaying({ room: res.room, players: res.players, playerId });
        return;
      }
      if (res.room.status !== 'lobby') { transitionInvalid('room_closed'); return; }
      if (errorKind === 'network') setError('');
      data = { room: res.room, players: res.players, me };
      render();
    } catch (err) {
      if (stopped || seq !== refreshSeq) return;
      const fe = friendlyError(err);
      if (!data) {
        setConn('reconnecting');
        showInitialError(fe.message);
      } else {
        setError(fe.message, 'network');
      }
    }
  }

  function onOnline() {
    if (stopped) return;
    setConn('reconnecting');
    scheduleRefresh();
  }

  function onVisibility() {
    if (!stopped && document.visibilityState === 'visible') scheduleRefresh();
  }

  els.leave.addEventListener('click', async () => {
    if (leaving) return;
    leaving = true;
    setError('');
    render();
    try {
      await service.leaveRoom(roomCode, playerId);
      if (stopped) return;
      cleanup();
      onLeft?.();
    } catch (err) {
      leaving = false;
      setError(friendlyError(err).message);
      render();
    }
  });

  els.copy.addEventListener('click', async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(roomCode);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = roomCode;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch { ok = false; }
    }
    els.copy.textContent = ok ? 'Copied!' : 'Copy failed';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { els.copy.textContent = 'Copy code'; }, 1600);
  });

  els.readyBtn.addEventListener('click', async () => {
    if (readyBusy || starting || leaving || !data) return;
    const next = !data.me.is_ready;
    readyBusy = true;
    setError('');
    render();
    try {
      await service.setReady(roomCode, playerId, next);
      readyBusy = false;
      if (!stopped) await refresh();
    } catch (err) {
      readyBusy = false;
      const fe = friendlyError(err);
      if (fe.code === 'SESSION_INVALID') scheduleRefresh();
      else { setError(fe.message); render(); }
    }
  });

  els.startBtn.addEventListener('click', async () => {
    if (starting || leaving || !data) return;
    starting = true;
    setError('');
    render();
    try {
      const started = await service.startRoom(roomCode, playerId);
      if (stopped) return;
      const players = Array.isArray(started?.players) ? started.players : data.players;
      transitionPlaying({
        room: { ...data.room, status: 'playing' },
        players,
        playerId,
        state: started,
      });
    } catch (err) {
      starting = false;
      setError(friendlyError(err).message);
      render();
      scheduleRefresh();
    }
  });

  els.retry.addEventListener('click', () => {
    els.retry.hidden = true;
    els.loadText.textContent = 'Loading room…';
    setConn('connecting');
    refresh();
  });

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);
  unsubscribe = service.subscribeRoom(roomCode, {
    onChange: scheduleRefresh,
    onStatus: (status) => {
      if (stopped) return;
      if (status === 'SUBSCRIBED') {
        setConn('live');
        refresh();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setConn('reconnecting');
        scheduleRefresh();
      } else {
        setConn('connecting');
      }
    },
  });
  refresh();

  return { cleanup };
}

export function mountStartedRoom(root, { service, code, playerId, players = [], state = null, onHome }) {
  const roomCode = normalizeRoomCode(code);
  let leaving = false;
  let cleaned = false;
  const sorted = sortPlayers(players);
  const starterId = state?.current_turn || sorted[0]?.id || null;

  root.innerHTML = `
    <section class="screen started-screen">
      <div class="panel started-panel">
        <div class="lobby-topbar">
          <button class="link-back" id="started-leave" type="button">← Leave room</button>
        </div>
        <p class="eyebrow">Online room · ${esc(roomCode)}</p>
        <h2>Game started</h2>
        <p class="muted">Seats are locked in. The live online board opens here in the next build step.</p>
        <ol class="turn-order" id="turn-order">
          ${sorted.map((p, index) => `
            <li class="turn-order-item" style="--pcolor:${COLOR_HEX[p.color] || '#888'}">
              <span class="turn-index">${index + 1}</span>
              <span class="turn-dot" aria-hidden="true"></span>
              <span class="turn-name">${esc(p.name)}${p.id === playerId ? ' <span class="badge badge-you">You</span>' : ''}</span>
              <span class="turn-color">${esc(p.color)}</span>
              ${p.id === starterId ? '<span class="badge badge-ready">Starts</span>' : ''}
            </li>`).join('')}
        </ol>
        <p class="form-error" id="started-error" role="alert" hidden></p>
      </div>
    </section>`;

  const leaveEl = root.querySelector('#started-leave');
  const errorEl = root.querySelector('#started-error');

  leaveEl.addEventListener('click', async () => {
    if (leaving) return;
    leaving = true;
    leaveEl.disabled = true;
    showError(errorEl, '');
    try {
      await service.leaveRoom(roomCode, playerId);
      if (cleaned) return;
      cleaned = true;
      onHome?.();
    } catch (err) {
      leaving = false;
      leaveEl.disabled = false;
      showError(errorEl, friendlyError(err).message);
    }
  });

  return { cleanup() { cleaned = true; } };
}
