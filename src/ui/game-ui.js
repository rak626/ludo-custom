import {
  CELL, BOARD_PX, TURN_TIME_MS, COLOR_HEX, COLOR_DARK,
  legalMoves, tokenGridPoint, absSquare, TRACK_COORDS,
} from '../engine/index.js';
import { drawBoard } from '../render/board.js';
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

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
}

export function mountGame(root, { players, onHome }) {
  const mode = createLocalMode(players);
  let anim = null;
  let selectedKey = null;
  let statusMsg = null;
  let lastShownRoll = null;
  let views = [];
  let targets = [];
  let frameId = null;
  let timerId = null;
  let destroyed = false;

  root.innerHTML = `
    <section class="screen game-screen">
      <div class="game-shell">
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
                <div class="win-actions">
                  <button class="btn btn-primary" id="play-again" type="button">Play again</button>
                  <button class="btn btn-ghost" id="win-home" type="button">Home</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <aside class="hud" aria-label="Game status">
          <div class="hud-top">
            <button class="link-back" id="leave-btn" type="button">← Home</button>
            <span class="mode-badge">Local hot-seat</span>
          </div>
          <div class="player-cards" id="player-cards"></div>
          <div class="turn-panel">
            <div class="turn-head">
              <div>
                <p class="eyebrow" id="turn-eyebrow">Turn</p>
                <h2 id="turn-title"></h2>
              </div>
              <div class="die-wrap">
                <span class="die" id="die" aria-label="Last roll">·</span>
                <span class="die-caption">last roll</span>
              </div>
            </div>
            <div class="timer-track" id="timer-track" role="progressbar"
              aria-label="Turn timer" aria-valuemin="0" aria-valuemax="15" aria-valuenow="15">
              <div class="timer-fill" id="timer-fill"></div>
            </div>
            <div class="timer-row">
              <span class="muted" id="timer-text">15.0s</span>
              <span class="muted">15s per decision</span>
            </div>
            <p class="status" id="status" aria-live="polite"></p>
            <button class="btn btn-primary btn-roll" id="roll-btn" type="button">Roll dice</button>
          </div>
          <div class="legend">
            <span><i class="legend-ring"></i>Movable token</span>
            <span><i class="legend-target"></i>Legal target</span>
          </div>
        </aside>
      </div>
    </section>`;

  const canvas = root.querySelector('#ludo-canvas');
  const boardFrame = root.querySelector('#board-frame');
  const overlay = root.querySelector('#win-overlay');
  const winBadge = root.querySelector('#win-badge');
  const winTitle = root.querySelector('#win-title');
  const winSub = root.querySelector('#win-sub');
  const playerCardsEl = root.querySelector('#player-cards');
  const turnEyebrow = root.querySelector('#turn-eyebrow');
  const turnTitle = root.querySelector('#turn-title');
  const dieEl = root.querySelector('#die');
  const timerTrack = root.querySelector('#timer-track');
  const timerFill = root.querySelector('#timer-fill');
  const timerText = root.querySelector('#timer-text');
  const statusEl = root.querySelector('#status');
  const rollBtn = root.querySelector('#roll-btn');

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
    if (state.phase === 'move') {
      return `Choose a token for ${active.name} to move (rolled ${state.dice.lastRoll}).`;
    }
    const extra = state.dice.extraRolls;
    const pending = extra > 0 ? ` ${extra} extra roll${extra > 1 ? 's' : ''} pending.` : '';
    return `${active.name}, roll the dice.${pending}`;
  }

  function updateTimer() {
    const state = mode.state;
    if (state.phase === 'gameover' || !state.deadlineAt) {
      timerFill.style.width = '0%';
      timerFill.classList.remove('is-low');
      timerText.textContent = '—';
      timerTrack.setAttribute('aria-valuenow', '0');
      return;
    }
    const remaining = Math.max(0, Date.parse(state.deadlineAt) - Date.now());
    const pct = Math.max(0, Math.min(100, (remaining / TURN_TIME_MS) * 100));
    timerFill.style.width = `${pct}%`;
    timerFill.classList.toggle('is-low', remaining <= 5000);
    timerText.textContent = `${(remaining / 1000).toFixed(1)}s`;
    timerTrack.setAttribute('aria-valuenow', String(Math.ceil(remaining / 1000)));
  }

  function updateHud() {
    const state = mode.state;
    const active = activePlayer(state);

    turnEyebrow.textContent = state.phase === 'gameover' ? 'Finished' : `Turn · ${active.color}`;
    turnTitle.textContent = state.phase === 'gameover' ? 'Game over' : active.name;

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
            <span>${p.color} · ${home}/4 home</span>
          </div>
          <div class="p-tokens" aria-hidden="true">
            ${tokens.map((pos, i) => {
              const kind = pos < 0 ? 'is-base' : pos >= 56 ? 'is-home' : 'is-track';
              return `<span class="mini-token ${kind}" title="Token ${i + 1}"></span>`;
            }).join('')}
          </div>
        </div>`;
    }).join('');

    dieEl.textContent = lastShownRoll ?? '·';
    dieEl.classList.toggle('has-value', lastShownRoll != null);
    dieEl.setAttribute('aria-label', lastShownRoll != null ? `Last roll ${lastShownRoll}` : 'No roll yet');
    statusEl.textContent = statusMsg || defaultStatus(state);

    const canRoll = state.phase === 'roll' && !anim && !destroyed;
    rollBtn.disabled = !canRoll;
    rollBtn.textContent = state.phase === 'gameover'
      ? 'Game over'
      : state.phase === 'move'
        ? 'Choose a token'
        : 'Roll dice';
    updateTimer();
  }

  function hideWinOverlay() {
    overlay.hidden = true;
  }

  function showWinOverlay(state) {
    const winner = state.players.find((p) => p.id === state.winner);
    if (!winner) return;
    winBadge.style.background = COLOR_HEX[winner.color];
    winBadge.textContent = winner.color[0];
    winTitle.textContent = `${winner.name} wins!`;
    winSub.textContent = `All four ${winner.color.toLowerCase()} tokens are home.`;
    overlay.hidden = false;
  }

  function renderCanvas(state, overrides) {
    drawBoard(ctx);
    const player = activePlayer(state);
    let movable = new Set();
    const legal = state.phase === 'move'
      ? legalMoves(state, state.current, state.dice.lastRoll)
      : [];
    targets = [];

    if (!overrides && state.phase === 'move') {
      movable = new Set(legal.map((m) => m.token));
      const seen = new Set();
      for (const m of legal) {
        const [gx, gy] = tokenGridPoint(player.color, m.to, m.token);
        const key = `${gx.toFixed(2)},${gy.toFixed(2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const px = gx * CELL, py = gy * CELL;
        ctx.beginPath();
        ctx.arc(px, py, CELL * 0.46, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.2)';
        ctx.fill();
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
        targets.push({ x: gx, y: gy, move: m });
      }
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
      frameId = requestAnimationFrame(drawScene);
      return;
    }

    renderCanvas(state, null);
  }

  function handleRoll() {
    if (destroyed || anim) return;
    const state = mode.state;
    if (state.phase !== 'roll') return;
    const rolledPid = state.current;
    const rolledPlayer = state.players.find((p) => p.id === rolledPid);

    let res;
    try {
      res = mode.roll();
    } catch (err) {
      console.error(err);
      return;
    }
    const ev = res.event;
    lastShownRoll = ev.value;
    selectedKey = null;

    if (ev.type === 'voided') {
      statusMsg = `Three 6s in a row — turn voided! Everything is restored; ${rolledPlayer?.name || 'the player'} rolls again.`;
      boardFrame.animate?.(
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-6px)' },
          { transform: 'translateX(6px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 260, easing: 'ease-out' },
      );
    } else if (ev.type === 'move') {
      statusMsg = null;
    } else if (ev.type === 'no-move') {
      statusMsg = ev.extraRoll
        ? `${rolledPlayer?.name || 'Player'} rolled ${ev.value}, no legal move — extra roll!`
        : `${rolledPlayer?.name || 'Player'} rolled ${ev.value}, no legal move — turn passes.`;
    } else {
      statusMsg = null;
    }

    dieEl.animate?.(
      [
        { transform: 'rotate(-14deg) scale(1.08)' },
        { transform: 'rotate(12deg) scale(1.18)' },
        { transform: 'rotate(0) scale(1)' },
      ],
      { duration: 280, easing: 'ease-out' },
    );

    drawScene(performance.now());
    updateHud();
  }

  function executeMove(moveData) {
    if (destroyed || anim) return;
    const before = mode.state;
    if (before.phase !== 'move') return;
    const pid = before.current;
    const player = activePlayer(before);

    let res;
    try {
      res = mode.move(moveData.token);
    } catch (err) {
      console.error(err);
      return;
    }
    const ev = res.event;
    selectedKey = null;

    const move = { from: ev.from, to: ev.to };
    const moverPoints = buildMovePath(before, pid, moveData.token, move);
    const captures = [];

    if (ev.capturedTokens?.length) {
      const destAbs = absSquare(player.color, ev.to);
      const [cx, cy] = TRACK_COORDS[destAbs];
      const destPoint = [cx + 0.5, cy + 0.5];
      for (const hit of ev.capturedTokens) {
        captures.push({
          key: tokenKey(hit.pid, hit.tokenIndex),
          points: buildCapturePath(hit.color, hit.tokenIndex, destPoint),
        });
      }
    }

    stopAnimationFrame();
    anim = {
      start: performance.now(),
      duration: Math.max(340, Math.min(760, moverPoints.length * 70)),
      mover: { key: tokenKey(pid, moveData.token), points: moverPoints },
      captures,
    };

    if (ev.type === 'win') {
      statusMsg = null;
    } else if (ev.captured) {
      statusMsg = `${player.name} captured a token — extra roll earned!`;
    } else if (ev.home) {
      statusMsg = `${player.name} reached home — extra roll earned!`;
    } else {
      statusMsg = null;
    }

    updateHud();
    drawScene(performance.now());
  }

  function handleCanvasClick(e) {
    if (destroyed || anim) return;
    const state = mode.state;
    if (state.phase !== 'move') return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((e.clientX - rect.left) / rect.width) * BOARD_PX;
    const y = ((e.clientY - rect.top) / rect.height) * BOARD_PX;
    const legal = legalMoves(state, state.current, state.dice.lastRoll);

    const hit = hitTestToken(views, x, y);
    if (hit && hit.pid === state.current) {
      const move = legal.find((m) => m.token === hit.index);
      if (move) {
        executeMove(move);
        return;
      }
    }
    const target = targets.find(
      (t) => Math.hypot(x - t.x * CELL, y - t.y * CELL) <= CELL * 0.48,
    );
    if (target) executeMove(target.move);
  }

  function handleTick() {
    if (destroyed) return;
    const state = mode.state;
    if (!anim && state.phase !== 'gameover') {
      const res = mode.tick();
      if (res) {
        const skipped = mode.players.find((p) => p.id === res.event.skipped);
        statusMsg = `${skipped?.name || 'Player'} ran out of time — turn skipped.`;
        lastShownRoll = null;
        selectedKey = null;
        anim = null;
        stopAnimationFrame();
        drawScene(performance.now());
        updateHud();
        return;
      }
    }
    updateTimer();
  }

  function handlePlayAgain() {
    hideWinOverlay();
    stopAnimationFrame();
    anim = null;
    selectedKey = null;
    statusMsg = null;
    lastShownRoll = null;
    mode.reset();
    drawScene(performance.now());
    updateHud();
    rollBtn.focus();
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    stopAnimationFrame();
    clearInterval(timerId);
    canvas.removeEventListener('click', handleCanvasClick);
    rollBtn.removeEventListener('click', handleRoll);
    root.querySelector('#leave-btn').removeEventListener('click', leave);
    root.querySelector('#win-home').removeEventListener('click', leave);
    root.querySelector('#play-again').removeEventListener('click', handlePlayAgain);
  }

  function leave() {
    cleanup();
    onHome();
  }

  rollBtn.addEventListener('click', handleRoll);
  canvas.addEventListener('click', handleCanvasClick);
  root.querySelector('#leave-btn').addEventListener('click', leave);
  root.querySelector('#win-home').addEventListener('click', leave);
  root.querySelector('#play-again').addEventListener('click', handlePlayAgain);

  drawScene(performance.now());
  updateHud();
  timerId = setInterval(handleTick, 100);

  return { cleanup };
}
