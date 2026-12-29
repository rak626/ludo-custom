import {
  CELL, BOARD_PX, COLOR_HEX, COLOR_DARK,
  legalMoves, tokenGridPoint, absSquare, TRACK_COORDS,
} from '../engine/index.js';
import { drawBoard } from '../render/board.js';
import { drawDice, DICE_CENTERS } from '../render/dice.js';
import { pickBestMove } from './auto-play.js';
import {
  drawTokens, hitTestToken, buildMovePath, buildCapturePath, pointOnPath, tokenKey,
} from '../render/tokens.js';
import { createLocalMode } from '../modes/local.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const COLOR_LABEL = {
  Red: 'Red', Green: 'Green', Yellow: 'Yellow', Blue: 'Blue',
};

const AUTO_SINGLE_MOVE_MS = 800;

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
}

export function mountGame(root, {
  players,
  mode: suppliedMode,
  onHome,
  onRemoved = null,
  modeLabel = 'Local hot-seat',
  homeLabel = '← Home',
  allowPlayAgain = true,
  online = false,
}) {
  const mode = suppliedMode || createLocalMode(players);
  let anim = null;
  let selectedKey = null;
  let statusMsg = null;
  let lastShownRoll = null;
  let views = [];
  let frameId = null;
  let frameScheduled = false;
  let dieAnim = null;
  let decisionKey = null;
  let decisionSeenAt = 0;
  let timerId = null;
  let destroyed = false;
  let busy = false;
  let leaving = false;
  let unsubMode = null;
  let unsubStatus = null;
  let toastTimer = null;

  root.innerHTML = `
    <section class="screen game-screen">
      <div class="game-shell">
        <div class="hud-top">
          <button class="link-back" id="leave-btn" type="button">${homeLabel}</button>
          <div class="hud-badges">
            <span class="mode-badge" id="mode-badge">${modeLabel}</span>
            <span class="conn-pill game-conn" id="game-conn" hidden><i class="conn-dot"></i><span id="game-conn-text">Connecting…</span></span>
          </div>
        </div>

        <div class="board-column">
          <div class="board-frame" id="board-frame">
            <canvas id="ludo-canvas" width="${BOARD_PX}" height="${BOARD_PX}"
              aria-label="Ludo board"></canvas>
            <div class="win-overlay" id="win-overlay" hidden>
              <div class="win-card" role="dialog" aria-modal="true" aria-labelledby="win-title">
                <div class="win-badge" id="win-badge"></div>
                <p class="eyebrow">Game over</p>
                <h2 id="win-title"></h2>
                <p class="muted" id="win-sub">All four tokens are home.</p>
                <p class="win-note" id="win-note" hidden></p>
                <p class="win-error" id="win-error" role="alert"></p>
                <div class="win-actions">
                  <button class="btn btn-primary" id="play-again" type="button">New game</button>
                  <button class="btn btn-ghost" id="win-home" type="button">Home</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="player-cards" id="player-cards"></div>

      </div>
      <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
    </section>`;

  const canvas = root.querySelector('#ludo-canvas');
  const boardFrame = root.querySelector('#board-frame');
  const overlay = root.querySelector('#win-overlay');
  const winBadge = root.querySelector('#win-badge');
  const winTitle = root.querySelector('#win-title');
  const winSub = root.querySelector('#win-sub');
  const winNote = root.querySelector('#win-note');
  const winError = root.querySelector('#win-error');
  const toastEl = root.querySelector('#toast');
  const playerCardsEl = root.querySelector('#player-cards');
  const playAgainBtn = root.querySelector('#play-again');
  const winHomeBtn = root.querySelector('#win-home');
  const connPill = root.querySelector('#game-conn');
  const connText = root.querySelector('#game-conn-text');
  playAgainBtn.textContent = 'New game';
  winHomeBtn.textContent = allowPlayAgain ? 'Home' : 'Leave room';

  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = BOARD_PX * dpr;
  canvas.height = BOARD_PX * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const activePlayer = (state = mode.state) =>
    state.players.find((p) => p.id === state.current) || state.players[0];

  function defaultStatus(state) {
    if (state.phase === 'gameover') {
      const winner = state.players.find((p) => p.id === state.winner);
      return winner ? `${winner.name} wins the game!` : 'Game over.';
    }
    const active = activePlayer(state);
    const myTurn = mode.isMyTurn ? mode.isMyTurn() : true;
    const extra = state.dice.extraRolls;
    const pending = extra > 0 ? ` ${extra} extra roll${extra > 1 ? 's' : ''} pending.` : '';
    if (!myTurn) {
      if (state.phase === 'move') {
        return `Waiting for ${active.name} to move (rolled ${state.dice.lastRoll}).`;
      }
      return `Waiting for ${active.name} to roll.${pending}`;
    }
    if (state.phase === 'move') {
      return `Choose a token for ${active.name} to move (rolled ${state.dice.lastRoll}).`;
    }
    return `${active.name}, roll the dice.${pending}`;
  }

  function timerRemaining(state = mode.state) {
    if (state.phase === 'gameover' || !state.deadlineAt) return null;
    const ms = Date.parse(state.deadlineAt) - Date.now();
    return Number.isFinite(ms) ? Math.max(0, ms) : null;
  }

  function updateHud() {
    const state = mode.state;
    const active = activePlayer(state);

    playerCardsEl.innerHTML = state.players.map((p) => {
      const tokens = state.tokens[p.id] || [];
      const home = tokens.filter((t) => t >= 56).length;
      const isActive = p.id === state.current && state.phase !== 'gameover';
      const isWinner = state.winner === p.id;
      return `
        <div class="player-card ${isActive ? 'is-active' : ''} ${isWinner ? 'is-winner' : ''}"
          style="--pcolor:${COLOR_HEX[p.color]};--pdark:${COLOR_DARK[p.color]}">
          <span class="p-swatch" aria-hidden="true">${esc(p.color[0])}</span>
          <div class="p-main">
            <strong>${esc(p.name)}</strong>
            <span>${p.color} · ${home}/4 <span class="p-home">home</span></span>
          </div>
          <div class="p-tokens" aria-hidden="true">
            ${tokens.map((pos, i) => {
              const kind = pos < 0 ? 'is-base' : pos >= 56 ? 'is-home' : 'is-track';
              return `<span class="mini-token ${kind}" title="Token ${i + 1}"></span>`;
            }).join('')}
          </div>
        </div>`;
    }).join('');


    if (!overlay.hidden) refreshWinControls(state);
  }

  function showToast(message) {
    if (!message || !toastEl) return;
    clearTimeout(toastTimer);
    toastEl.hidden = true;
    void toastEl.offsetWidth;
    toastEl.textContent = message;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, 3200);
  }

  function hideWinOverlay() {
    overlay.hidden = true;
    winError.textContent = '';
    winNote.hidden = true;
  }

  function refreshWinControls(state = mode.state) {
    if (!online) {
      winNote.hidden = true;
      winNote.textContent = '';
      playAgainBtn.hidden = false;
      playAgainBtn.disabled = busy || leaving;
      playAgainBtn.textContent = busy ? 'Starting…' : 'New game';
      return;
    }
    const hostPlayer = state.players.find((p) => p.id === mode.hostId);
    if (!mode.isHost?.()) {
      playAgainBtn.hidden = true;
      winNote.hidden = false;
      winNote.textContent = hostPlayer
        ? `Waiting for ${hostPlayer.name} to start a new game.`
        : 'Waiting for the host to start a new game.';
      return;
    }
    playAgainBtn.hidden = false;
    const connected = mode.connectedCount ? mode.connectedCount() : state.players.length;
    const enough = connected >= 2;
    playAgainBtn.disabled = !enough || busy || leaving;
    playAgainBtn.textContent = busy ? 'Starting…' : 'New game';
    winNote.hidden = enough;
    winNote.textContent = enough ? '' : 'At least 2 connected players are needed for a new game.';
  }

  function showWinOverlay(state) {
    const winner = state.players.find((p) => p.id === state.winner);
    if (!winner) return;
    winBadge.style.background = COLOR_HEX[winner.color];
    winBadge.textContent = winner.color[0];
    winTitle.textContent = `${winner.name} wins!`;
    winSub.textContent = `All four ${winner.color.toLowerCase()} tokens are home.`;
    winError.textContent = '';
    overlay.hidden = false;
    refreshWinControls(state);
    const target = !playAgainBtn.hidden && !playAgainBtn.disabled ? playAgainBtn : winHomeBtn;
    target?.focus?.();
  }

  function renderCanvas(state, overrides) {
    drawBoard(ctx);
    drawDice(ctx, state, {
      dieAnim,
      now: performance.now(),
      remainingMs: timerRemaining(state),
    });
    const player = activePlayer(state);
    let movable = new Set();
    const legal = state.phase === 'move'
      ? legalMoves(state, state.current, state.dice.lastRoll)
      : [];
    const myTurn = mode.isMyTurn ? mode.isMyTurn() : true;

    if (!overrides && state.phase === 'move' && myTurn) {
      movable = new Set(legal.map((m) => m.token));
    }

    views = drawTokens(ctx, state, {
      activePid: state.current,
      movable,
      selectedKey,
      overrides,
    });
  }

  function stopAnimationFrame() {
    if (frameId != null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
    frameScheduled = false;
  }

  function scheduleFrame() {
    if (destroyed || frameScheduled) return;
    frameScheduled = true;
    frameId = requestAnimationFrame((now) => {
      frameScheduled = false;
      frameId = null;
      drawScene(now);
    });
  }

  function drawScene(now = performance.now()) {
    if (destroyed) return;
    const state = mode.state;

    if (anim) {
      const raw = (now - anim.start) / anim.duration;
      if (raw >= 1) {
        anim = null;
        stopAnimationFrame();
        if (state.phase === 'gameover') {
          const winner = state.players.find((p) => p.id === state.winner);
          statusMsg = winner ? `${winner.name} wins the game!` : 'Game over.';
        }
        renderCanvas(state, null);
        updateHud();
        if (state.phase === 'gameover') showWinOverlay(state);
        return;
      }
      const t = easeInOut(Math.max(0, raw));
      const overrides = new Map();
      overrides.set(anim.mover.key, pointOnPath(anim.mover.points, t));
      const capT = easeInOut(Math.max(0, Math.min(1, (raw - 0.15) / 0.85)));
      for (const c of anim.captures) {
        overrides.set(c.key, pointOnPath(c.points, capT));
      }
      renderCanvas(state, overrides);
      scheduleFrame();
      return;
    }

    if (dieAnim) {
      const raw = (now - dieAnim.start) / dieAnim.duration;
      if (raw >= 1) {
        dieAnim = null;
        renderCanvas(state, null);
        updateHud();
        return;
      }
      dieAnim.progress = Math.max(0, raw);
      renderCanvas(state, null);
      scheduleFrame();
      return;
    }

    renderCanvas(state, null);
  }

  function startDieRoll(pid, value) {
    const prevValue = lastShownRoll;
    lastShownRoll = value;
    dieAnim = {
      pid: pid || mode.state.current,
      finalValue: value,
      prevValue,
      start: performance.now(),
      duration: 560,
      progress: 0,
    };
    drawScene(performance.now());
    updateHud();
  }

  function shakeBoard() {
    boardFrame.animate?.(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-6px)' },
        { transform: 'translateX(6px)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 260, easing: 'ease-out' },
    );
  }

  function onMoveEvent(nextState, ev, prev) {
    const pid = ev.actor || prev?.current || nextState.current;
    const baseState = prev || nextState;
    const player = nextState.players.find((p) => p.id === pid)
      || baseState.players.find((p) => p.id === pid);
    const captures = [];
    if (ev.type === 'win') statusMsg = null;
    else if (ev.captured) statusMsg = `${player?.name || 'Player'} captured a token — extra roll earned!`;
    else if (ev.home) statusMsg = `${player?.name || 'Player'} reached home — extra roll earned!`;
    else statusMsg = null;
    if (ev.die != null) lastShownRoll = ev.die;

    stopAnimationFrame();
    if (prev && player && prev.phase === 'move') {
      const moverPoints = buildMovePath(prev, pid, ev.token, { from: ev.from, to: ev.to });
      if (ev.capturedTokens?.length) {
        const destAbs = absSquare(player.color, ev.to);
        const [cx, cy] = TRACK_COORDS[destAbs];
        const destPoint = [cx + 0.5, cy + 0.5];
        for (const hit of ev.capturedTokens) {
          const capColor = hit.color
            || prev.players.find((p) => p.id === hit.pid)?.color
            || 'Red';
          captures.push({
            key: tokenKey(hit.pid, hit.tokenIndex),
            points: buildCapturePath(capColor, hit.tokenIndex, destPoint),
          });
        }
      }
      anim = {
        start: performance.now(),
        duration: Math.max(340, Math.min(760, moverPoints.length * 70)),
        mover: { key: tokenKey(pid, ev.token), points: moverPoints },
        captures,
      };
      updateHud();
      drawScene(performance.now());
      return;
    }
    anim = null;
    updateHud();
    drawScene(performance.now());
    if (nextState.phase === 'gameover') showWinOverlay(nextState);
  }

  function onModeEvent(nextState, ev, prev = null) {
    if (destroyed || !ev) return;
    selectedKey = null;
    const actorId = ev.actor || prev?.current || nextState.current;
    const actor = nextState.players.find((p) => p.id === actorId);
    if (ev.type === 'removed') {
      cleanup();
      if (typeof onRemoved === 'function') onRemoved();
      else onHome?.();
      return;
    }
    if (ev.type === 'host') {
      if (mode.isHost?.()) statusMsg = 'You are now the host.';
      drawScene(performance.now());
      updateHud();
      return;
    }
    if (ev.type === 'moved' || ev.type === 'win') {
      onMoveEvent(nextState, ev, prev);
      return;
    }
    if (ev.type === 'move') {
      statusMsg = null;
      startDieRoll(actorId, ev.value);
      drawScene(performance.now());
      updateHud();
      return;
    }
    if (ev.type === 'no-move') {
      statusMsg = ev.extraRoll
        ? `${actor?.name || 'Player'} rolled ${ev.value}, no legal move — extra roll!`
        : `${actor?.name || 'Player'} rolled ${ev.value}, no legal move — turn passes.`;
      startDieRoll(actorId, ev.value);
      drawScene(performance.now());
      updateHud();
      return;
    }
    if (ev.type === 'voided') {
      statusMsg = `Three 6s in a row — turn voided! Everything is restored; ${actor?.name || 'the player'} rolls again.`;
      shakeBoard();
      startDieRoll(actorId, 6);
      drawScene(performance.now());
      updateHud();
      return;
    }
    if (ev.type === 'skipped') {
      const skipped = nextState.players.find((p) => p.id === ev.skipped)
        || prev?.players.find((p) => p.id === ev.skipped);
      const nextP = nextState.players.find((p) => p.id === nextState.current);
      if (ev.reason === 'timeout') statusMsg = `${skipped?.name || 'Player'} ran out of time — turn skipped.`;
      else if (ev.reason === 'disconnected') statusMsg = `${skipped?.name || 'Player'} is disconnected — turn skipped.`;
      else if (ev.reason === 'turn') statusMsg = nextP ? `Turn passed to ${nextP.name}.` : 'Turn passed.';
      else statusMsg = `${skipped?.name || 'Player'}'s turn was skipped.`;
      lastShownRoll = null;
      anim = null;
      stopAnimationFrame();
      drawScene(performance.now());
      updateHud();
      return;
    }
    if (ev.type === 'reset') {
      hideWinOverlay();
      stopAnimationFrame();
      anim = null;
      selectedKey = null;
      statusMsg = null;
      lastShownRoll = null;
      busy = false;
      if (ev.remote) showToast('The host started a new game.');
      drawScene(performance.now());
      updateHud();
      return;
    }
    // Full-state sync fallback (e.g. several remote updates missed at once).
    anim = null;
    stopAnimationFrame();
    statusMsg = null;
    hideWinOverlay();
    lastShownRoll = nextState.dice.lastRoll ?? null;
    drawScene(performance.now());
    updateHud();
    if (nextState.phase === 'gameover') showWinOverlay(nextState);
  }

  async function handleRoll() {
    if (destroyed || anim || busy || leaving) return;
    const state = mode.state;
    if (state.phase !== 'roll') return;
    if (mode.isMyTurn && !mode.isMyTurn()) return;
    busy = true;
    updateHud();
    try {
      const pending = mode.roll();
      if (pending && typeof pending.then === 'function') await pending;
    } catch (err) {
      statusMsg = err?.message || 'Could not roll the dice. Please try again.';
      showToast(statusMsg);
    } finally {
      busy = false;
      updateHud();
    }
  }

  async function executeMove(moveData) {
    if (destroyed || anim || busy || leaving) return;
    const state = mode.state;
    if (state.phase !== 'move') return;
    if (mode.isMyTurn && !mode.isMyTurn()) return;
    busy = true;
    updateHud();
    try {
      const pending = mode.move(moveData.token);
      if (pending && typeof pending.then === 'function') await pending;
    } catch (err) {
      statusMsg = err?.message || 'That move could not be played. Please try again.';
      showToast(statusMsg);
    } finally {
      busy = false;
      updateHud();
    }
  }
  function overActiveDie(state, x, y) {
    if (state.phase !== 'roll') return false;
    const center = DICE_CENTERS[activePlayer(state).color];
    if (!center) return false;
    return Math.abs(x - center[0]) <= 46 && Math.abs(y - center[1]) <= 46;
  }

  function canvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return [
      ((e.clientX - rect.left) / rect.width) * BOARD_PX,
      ((e.clientY - rect.top) / rect.height) * BOARD_PX,
    ];
  }

  function handleCanvasClick(e) {
    if (destroyed || anim || busy || leaving) return;
    const state = mode.state;
    const myTurn = mode.isMyTurn ? mode.isMyTurn() : true;
    if (!myTurn) return;
    const point = canvasPoint(e);
    if (!point) return;
    const [x, y] = point;

    if (state.phase === 'roll') {
      if (overActiveDie(state, x, y)) handleRoll();
      return;
    }
    if (state.phase !== 'move') return;
    const legal = legalMoves(state, state.current, state.dice.lastRoll);

    const hit = hitTestToken(views, x, y);
    if (hit && hit.pid === state.current) {
      const move = legal.find((m) => m.token === hit.index);
      if (move) {
        executeMove(move);
        return;
      }
    }
  }

  function handlePointerMove(e) {
    if (destroyed || anim || busy || leaving) {
      canvas.style.cursor = '';
      return;
    }
    const state = mode.state;
    const myTurn = mode.isMyTurn ? mode.isMyTurn() : true;
    if (!myTurn) {
      canvas.style.cursor = '';
      return;
    }
    const point = canvasPoint(e);
    if (!point) return;
    const [x, y] = point;
    if (overActiveDie(state, x, y)) {
      canvas.style.cursor = 'pointer';
      return;
    }
    if (state.phase !== 'move') {
      canvas.style.cursor = '';
      return;
    }
    const hit = hitTestToken(views, x, y);
    const legal = legalMoves(state, state.current, state.dice.lastRoll);
    const onToken = hit && hit.pid === state.current
      && legal.some((m) => m.token === hit.index);
    canvas.style.cursor = onToken ? 'pointer' : '';
  }

  // Auto-play: at timer expiry, roll the die instead of skipping, and play
  // the best move instead of skipping. A lone legal move plays itself shortly
  // after the move phase begins. Manual input before those moments still wins
  // because everything goes through handleRoll/executeMove and their guards.
  function autoPlay() {
    const state = mode.state;
    if (state.phase === 'gameover') {
      decisionKey = null;
      return;
    }
    const key = [
      state.current,
      state.phase,
      state.deadlineAt || '',
      state.phase === 'move' ? (state.dice.lastRoll ?? '') : '',
    ].join('|');
    const nowTs = performance.now();
    if (key !== decisionKey) {
      decisionKey = key;
      decisionSeenAt = nowTs;
    }
    if (destroyed || busy || leaving || anim || dieAnim) return;
    const myTurn = mode.isMyTurn ? mode.isMyTurn() : true;
    if (!myTurn) return;

    const remaining = timerRemaining(state);

    if (state.phase === 'roll') {
      if (remaining !== null && remaining <= 0) handleRoll();
      return;
    }
    if (state.phase !== 'move') return;

    const legal = legalMoves(state, state.current, state.dice.lastRoll);
    if (legal.length === 0) return;
    if (legal.length === 1) {
      if (nowTs - decisionSeenAt >= AUTO_SINGLE_MOVE_MS) executeMove(legal[0]);
      return;
    }
    if (remaining !== null && remaining <= 0) {
      const best = pickBestMove(state, legal);
      if (best) executeMove(best);
    }
  }

  function handleTick() {
    if (destroyed) return;
    autoPlay();
    // While an action (manual or auto) is in flight, defer mode.tick so its
    // timeout-skip cannot race our own CAS commit for the same decision.
    if (!busy && typeof mode.tick === 'function') {
      try {
        const res = mode.tick();
        if (res && typeof res.then === 'function') res.catch(() => {});
      } catch (err) {
        console.error(err);
      }
    }
    if (!anim && !dieAnim) renderCanvas(mode.state, null);
  }

  async function handleNewGame() {
    if (destroyed || busy || leaving) return;
    if (allowPlayAgain) {
      mode.reset();
      return;
    }
    if (!online || typeof mode.newGame !== 'function' || !mode.isHost?.()) return;
    const connected = mode.connectedCount ? mode.connectedCount() : mode.state.players.length;
    winError.textContent = '';
    if (connected < 2) {
      winError.textContent = 'At least 2 connected players are needed for a new game.';
      refreshWinControls();
      return;
    }
    busy = true;
    refreshWinControls();
    try {
      await mode.newGame();
    } catch (err) {
      winError.textContent = err?.message || 'Could not start a new game. Please try again.';
      showToast(winError.textContent);
    } finally {
      busy = false;
      if (!destroyed) {
        updateHud();
        if (!overlay.hidden) refreshWinControls();
      }
    }
  }

  function updateConnection(conn) {
    if (!connPill || connPill.hidden) return;
    connPill.dataset.state = conn;
    connText.textContent = conn === 'live' ? 'Live'
      : conn === 'reconnecting' ? 'Reconnecting…'
        : conn === 'offline' ? 'Offline' : 'Connecting…';
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    dieAnim = null;
    stopAnimationFrame();
    clearInterval(timerId);
    clearTimeout(toastTimer);
    toastTimer = null;
    try { unsubMode?.(); } catch { /* ignore */ }
    try { unsubStatus?.(); } catch { /* ignore */ }
    unsubMode = null;
    unsubStatus = null;
    try { mode.cleanup?.(); } catch { /* ignore */ }
    canvas.removeEventListener('click', handleCanvasClick);
    canvas.removeEventListener('pointermove', handlePointerMove);
    root.querySelector('#leave-btn').removeEventListener('click', leave);
    root.querySelector('#win-home').removeEventListener('click', leave);
    root.querySelector('#play-again').removeEventListener('click', handleNewGame);
  }

  async function leave() {
    if (destroyed || leaving) return;
    leaving = true;
    updateHud();
    try { await mode.leave?.(); } catch { /* ignore */ }
    cleanup();
    onHome();
  }

  canvas.addEventListener('click', handleCanvasClick);
  canvas.addEventListener('pointermove', handlePointerMove);
  root.querySelector('#leave-btn').addEventListener('click', leave);
  root.querySelector('#win-home').addEventListener('click', leave);
  root.querySelector('#play-again').addEventListener('click', handleNewGame);

  if (typeof mode.subscribe === 'function') unsubMode = mode.subscribe(onModeEvent);
  if (online && typeof mode.subscribeStatus === 'function') {
    connPill.hidden = false;
    unsubStatus = mode.subscribeStatus(updateConnection);
  }

  drawScene(performance.now());
  updateHud();
  timerId = setInterval(handleTick, 100);

  return { cleanup };
}
