import { COLORS, COLOR_HEX } from '../engine/index.js';
import { suggestName } from './player-names.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const DEFAULTS = [
  { name: 'Blaze', color: 'Red' },
  { name: 'Jade', color: 'Green' },
  { name: 'Sunny', color: 'Yellow' },
  { name: 'Marina', color: 'Blue' },
];

export function renderHome(root, {
  onLocal, onCreate, onJoin, onlineEnabled = false, notice = '', noticeTone = 'info', onRetry = null,
}) {
  root.innerHTML = `
    <section class="screen home-screen">
      <div class="home-glow" aria-hidden="true"></div>
      <div class="home-card">
        <div class="brand">
          <div class="brand-dots" aria-hidden="true">
            ${COLORS.map((c) => `<span style="background:${COLOR_HEX[c]}"></span>`).join('')}
          </div>
          <p class="eyebrow">Classic board game · custom dice</p>
          <h1>Ludo</h1>
          <p class="lead">Roll, race, cut and stack. Pass and play with 2–4 friends on one screen, or start an online room.</p>
        </div>
        ${notice ? `
          <div class="notice-banner ${noticeTone === 'error' ? 'is-error' : ''}" id="home-notice" role="${noticeTone === 'error' ? 'alert' : 'status'}">
            <span>${esc(notice)}</span>
            ${onRetry ? '<button class="btn btn-small btn-secondary" id="retry-reconnect" type="button">Retry</button>' : ''}
          </div>` : ''}
        <div class="home-actions">
          <button class="btn btn-primary btn-large" id="play-local" type="button">
            <span>Play locally</span>
            <small>2–4 players · hot-seat</small>
          </button>
          <div class="online-row">
            <button class="btn btn-secondary" id="create-room" type="button" ${onlineEnabled ? '' : 'disabled'}>Create online room</button>
            <button class="btn btn-secondary" id="join-room" type="button" ${onlineEnabled ? '' : 'disabled'}>Join with code</button>
          </div>
          <p class="hint">${onlineEnabled
            ? 'Create a room and share the 6-character code with friends.'
            : 'Add Supabase credentials to .env to enable online rooms.'}</p>
        </div>
        <div class="rules-card">
          <span><b>6</b> leaves base &amp; grants an extra roll</span>
          <span><b>Cut</b> or reach home for extra rolls</span>
          <span><b>6·6·6</b> voids the turn</span>
        </div>
      </div>
    </section>`;
  root.querySelector('#play-local').addEventListener('click', onLocal);
  if (onlineEnabled && onCreate) root.querySelector('#create-room').addEventListener('click', onCreate);
  if (onlineEnabled && onJoin) root.querySelector('#join-room').addEventListener('click', onJoin);
  if (onRetry) root.querySelector('#retry-reconnect')?.addEventListener('click', onRetry);
}

export function renderLocalSetup(root, { onStart, onBack }) {
  let count = 2;
  let players = DEFAULTS.slice(0, count).map((p) => ({ ...p }));

  root.innerHTML = `
    <section class="screen setup-screen">
      <div class="panel setup-panel">
        <button class="link-back" id="setup-back" type="button">← Back</button>
        <p class="eyebrow">Local hot-seat</p>
        <h2>Set up players</h2>
        <p class="muted">Choose 2–4 players. Turn order follows Red → Green → Yellow → Blue.</p>

        <div class="field-label">Players</div>
        <div class="segmented" id="count-group" role="group" aria-label="Number of players">
          ${[2, 3, 4].map((n) => `<button type="button" data-count="${n}" aria-pressed="${n === count}">${n}</button>`).join('')}
        </div>

        <form id="setup-form" novalidate>
          <div id="player-rows" class="player-rows"></div>
          <p class="form-error" id="setup-error" role="alert" hidden></p>
          <button class="btn btn-primary btn-large" type="submit">
            <span>Start game</span>
            <small>15s per decision</small>
          </button>
        </form>
      </div>
    </section>`;

  const rowsEl = root.querySelector('#player-rows');
  const countGroup = root.querySelector('#count-group');
  const errorEl = root.querySelector('#setup-error');

  function renderCountButtons() {
    for (const btn of countGroup.querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.count) === count));
    }
  }

  function renderRows() {
    rowsEl.innerHTML = players.map((p, i) => `
      <div class="player-row" style="--pcolor:${COLOR_HEX[p.color]}">
        <span class="color-dot" aria-hidden="true"></span>
        <input class="name-input" data-index="${i}" type="text" maxlength="20"
          value="${esc(p.name)}" placeholder="Player ${i + 1}" aria-label="Player ${i + 1} name" />
        <select class="color-select" data-index="${i}" aria-label="Player ${i + 1} color">
          ${COLORS.map((c) => `<option value="${c}" ${c === p.color ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
      </div>`).join('');
  }

  countGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-count]');
    if (!btn) return;
    const next = Number(btn.dataset.count);
    if (next === count) return;
    count = next;
    if (players.length < count) {
      for (let i = players.length; i < count; i++) {
        const used = new Set(players.map((p) => p.color));
        const color = COLORS.find((c) => !used.has(c)) || COLORS[i];
        players.push({ name: `Player ${i + 1}`, color });
      }
    } else {
      players = players.slice(0, count);
    }
    errorEl.hidden = true;
    renderCountButtons();
    renderRows();
  });

  rowsEl.addEventListener('input', (e) => {
    if (!e.target.matches('.name-input')) return;
    players[Number(e.target.dataset.index)].name = e.target.value;
    errorEl.hidden = true;
  });

  rowsEl.addEventListener('change', (e) => {
    if (!e.target.matches('.color-select')) return;
    const idx = Number(e.target.dataset.index);
    const nextColor = e.target.value;
    if (nextColor === players[idx].color) return;
    const other = players.findIndex((p, i) => i !== idx && p.color === nextColor);
    if (other >= 0) players[other].color = players[idx].color;
    players[idx].color = nextColor;
    renderRows();
  });

  root.querySelector('#setup-back').addEventListener('click', onBack);
  root.querySelector('#setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const assigned = new Set(
      players.map((p) => p.name.trim().toLowerCase()).filter(Boolean),
    );
    const cleaned = players.map((p, i) => {
      const typed = p.name.trim();
      const name = typed || suggestName(p.color, [...assigned]);
      assigned.add(name.toLowerCase());
      return { id: `p${i + 1}`, name, color: p.color };
    });
    const colors = new Set(cleaned.map((p) => p.color));
    if (cleaned.length < 2 || cleaned.length > 4 || colors.size !== cleaned.length) {
      errorEl.textContent = 'Choose 2–4 players with different colors.';
      errorEl.hidden = false;
      return;
    }
    onStart(cleaned);
  });

  renderCountButtons();
  renderRows();
}
