import './style.css';
import { renderHome, renderLocalSetup } from './ui/lobby.js';
import {
  renderCreateRoom, renderJoinRoom, mountRoomLobby, mountStartedRoom,
} from './ui/online-lobby.js';
import { mountGame } from './ui/game-ui.js';
import { supabase, onlineEnabled } from './supabase.js';
import { createRoomsService, friendlyError } from './online/rooms.js';
import { loadSession, clearSession } from './online/session.js';

const root = document.querySelector('#app');
const service = onlineEnabled ? createRoomsService(supabase) : null;

let cleanupCurrent = null;
let bootToken = 0;

function resetScreen() {
  if (cleanupCurrent) {
    try { cleanupCurrent(); } catch { /* ignore cleanup errors */ }
    cleanupCurrent = null;
  }
}

function showHome({ notice = '', noticeTone = 'info', onRetry = null } = {}) {
  resetScreen();
  renderHome(root, {
    onlineEnabled,
    onLocal: showSetup,
    onCreate: onlineEnabled ? showCreate : null,
    onJoin: onlineEnabled ? showJoin : null,
    notice,
    noticeTone,
    onRetry,
  });
}

function showSetup() {
  resetScreen();
  renderLocalSetup(root, { onStart: startLocalGame, onBack: () => showHome() });
}

function startLocalGame(players) {
  resetScreen();
  const game = mountGame(root, { players, onHome: () => showHome() });
  cleanupCurrent = game.cleanup;
}

function showCreate() {
  if (!service) { showHome(); return; }
  resetScreen();
  renderCreateRoom(root, {
    service,
    onBack: () => showHome(),
    onCreated: (created) => enterLobby(created.code || created.roomCode, created.playerId),
  });
}

function showJoin() {
  if (!service) { showHome(); return; }
  resetScreen();
  renderJoinRoom(root, {
    service,
    onBack: () => showHome(),
    onJoined: (joined) => enterLobby(joined.code || joined.roomCode, joined.playerId),
  });
}

function enterLobby(code, playerId) {
  if (!service) { showHome(); return; }
  resetScreen();
  Promise.resolve()
    .then(() => service.touchPlayer(code, playerId))
    .catch(() => { /* lobby will surface connection problems */ });
  const lobby = mountRoomLobby(root, {
    service,
    code,
    playerId,
    onLeft: () => showHome(),
    onInvalid: (reason) => {
      clearSession();
      showHome({
        notice: reason === 'removed'
          ? 'You are no longer in that room — the host may have started without you.'
          : 'That room is no longer available.',
        noticeTone: 'error',
      });
    },
    onPlaying: (info) => showStarted({
      code,
      playerId,
      room: info.room,
      players: info.players,
      state: info.state || null,
    }),
  });
  cleanupCurrent = lobby.cleanup;
}

function showStarted({ code, playerId, room, players, state }) {
  if (!service) { showHome(); return; }
  resetScreen();
  const screen = mountStartedRoom(root, {
    service, code, playerId, room, players, state,
    onHome: () => showHome(),
  });
  cleanupCurrent = screen.cleanup;
}

async function boot() {
  const token = ++bootToken;
  const session = loadSession();
  if (!onlineEnabled || !service || !session) {
    showHome();
    return;
  }
  resetScreen();
  root.innerHTML = `
    <section class="screen boot-screen">
      <div class="panel boot-panel" role="status" aria-live="polite">
        <div class="boot-dots" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </div>
        <p class="muted">Rejoining your room…</p>
      </div>
    </section>`;
  try {
    const { room, players } = await service.fetchRoom(session.roomCode);
    if (token !== bootToken) return;
    const me = players.find((p) => p.id === session.playerId);
    if (!room || !me) {
      clearSession();
      showHome({ notice: 'Your previous room is no longer available.', noticeTone: 'error' });
      return;
    }
    if (room.status === 'lobby') {
      try { await service.touchPlayer(session.roomCode, session.playerId); } catch { /* non-fatal */ }
      if (token !== bootToken) return;
      enterLobby(session.roomCode, session.playerId);
    } else if (room.status === 'playing') {
      showStarted({ code: session.roomCode, playerId: session.playerId, room, players });
    } else {
      clearSession();
      showHome({ notice: 'Your previous game has ended.', noticeTone: 'info' });
    }
  } catch (err) {
    if (token !== bootToken) return;
    showHome({
      notice: `Couldn't reconnect to your room: ${friendlyError(err).message}`,
      noticeTone: 'error',
      onRetry: () => boot(),
    });
  }
}

boot();
