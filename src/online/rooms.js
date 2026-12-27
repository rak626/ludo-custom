import { COLORS } from '../engine/index.js';
import { loadSession, saveSession, clearSession, makeId } from './session.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

const MESSAGES = {
  ROOM_NOT_FOUND: 'Room not found. Check the code and try again.',
  ROOM_FULL: 'This room is full (4 players max).',
  ROOM_STARTED: 'That game has already started.',
  NOT_HOST: 'Only the host can start or restart the game.',
  HOST_NOT_READY: 'Ready up before starting the game.',
  NOT_ENOUGH_PLAYERS: 'At least 2 ready players are needed to start.',
  NOT_ENOUGH_CONNECTED: 'At least 2 connected players are needed for a new game.',
  GAME_NOT_OVER: 'The current game is still in progress.',
  ROOM_NOT_PLAYING: 'This room is not in an active game.',
  COLOR_TAKEN: 'That color was just taken. Pick another.',
  CODE_TAKEN: 'Could not allocate a room code. Please try again.',
  SESSION_INVALID: 'You are no longer in this room.',
  NETWORK: 'Network error. Check your connection and try again.',
};

function makeError(code, message) {
  const err = new Error(message || MESSAGES[code] || code);
  err.code = code;
  return err;
}

export function friendlyError(error) {
  const raw = String(error?.message || error || '');
  if (error?.code === '23505' || /duplicate key/i.test(raw)) {
    if (/players_room_color|\(room_id,\s*color\)/i.test(raw)) return makeError('COLOR_TAKEN');
    if (/rooms_pkey|rooms.*pkey/i.test(raw)) return makeError('CODE_TAKEN');
    return makeError('CONFLICT', 'That just changed. Please try again.');
  }
  const known = {
    room_not_found: 'ROOM_NOT_FOUND',
    room_full: 'ROOM_FULL',
    room_not_lobby: 'ROOM_STARTED',
    not_host: 'NOT_HOST',
    host_not_ready: 'HOST_NOT_READY',
    not_enough_players: 'NOT_ENOUGH_PLAYERS',
    not_enough_connected: 'NOT_ENOUGH_CONNECTED',
    game_not_over: 'GAME_NOT_OVER',
    room_not_playing: 'ROOM_NOT_PLAYING',
  };
  if (known[raw]) return makeError(known[raw]);
  if (/failed to fetch|networkerror|load failed|fetch failed|timed? ?out|websocket/i.test(raw)) {
    return makeError('NETWORK');
  }
  return error instanceof Error ? error : new Error(raw || 'Something went wrong.');
}

export function normalizeRoomCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}

export function isValidRoomCode(code) {
  return /^[A-Z0-9]{6}$/.test(code);
}

export function generateRoomCode() {
  const bytes = new Uint8Array(CODE_LENGTH);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function sortPlayers(players) {
  return [...(players || [])].sort((a, b) => {
    const diff = COLORS.indexOf(a.color) - COLORS.indexOf(b.color);
    if (diff !== 0) return diff;
    return String(a.joined_at || '').localeCompare(String(b.joined_at || ''));
  });
}

function cleanName(name) {
  const cleaned = String(name || '').trim().slice(0, 20);
  if (!cleaned) throw makeError('INVALID_NAME', 'Enter your name.');
  return cleaned;
}

function assertColor(color) {
  if (!COLORS.includes(color)) throw makeError('INVALID_COLOR', 'Pick a valid color.');
}

export function createRoomsService(client, { now = () => new Date(), storage, idFactory = makeId } = {}) {
  if (!client) throw new Error('createRoomsService requires a Supabase client');
  const nowIso = () => {
    const value = now();
    return (value instanceof Date ? value : new Date(value)).toISOString();
  };

  async function fetchRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) return { room: null, players: [] };
    const { data: room, error } = await client.from('rooms').select('*').eq('id', code).maybeSingle();
    if (error) throw friendlyError(error);
    if (!room) return { room: null, players: [] };
    const { data: players, error: pErr } = await client.from('players').select('*').eq('room_id', code);
    if (pErr) throw friendlyError(pErr);
    return { room, players: sortPlayers(players) };
  }

  async function createRoom({ name, color }) {
    const clean = cleanName(name);
    assertColor(color);
    const playerId = idFactory();
    let lastError = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateRoomCode();
      const { error } = await client.from('rooms').insert({
        id: code, status: 'lobby', max_players: 4, host_id: playerId,
      });
      if (error) {
        if (error.code === '23505') { lastError = error; continue; }
        throw friendlyError(error);
      }
      const { error: pErr } = await client.from('players').insert({
        id: playerId, room_id: code, name: clean, color,
        is_ready: false, is_connected: true, last_seen: nowIso(),
      });
      if (pErr) {
        try { await client.from('rooms').delete().eq('id', code); } catch { /* best-effort cleanup */ }
        throw friendlyError(pErr);
      }
      saveSession({ playerId, roomCode: code }, storage);
      return { code, roomCode: code, playerId };
    }
    throw friendlyError(lastError);
  }

  async function joinRoom({ code: rawCode, name, color }) {
    const code = normalizeRoomCode(rawCode);
    const clean = cleanName(name);
    assertColor(color);
    if (!isValidRoomCode(code)) throw makeError('ROOM_NOT_FOUND');
    const playerId = idFactory();
    const { error } = await client.from('players').insert({
      id: playerId, room_id: code, name: clean, color,
      is_ready: false, is_connected: true, last_seen: nowIso(),
    });
    if (error) throw friendlyError(error);
    saveSession({ playerId, roomCode: code }, storage);
    return { code, roomCode: code, playerId };
  }

  async function setReady(code, playerId, ready) {
    const normalized = normalizeRoomCode(code);
    const { data, error } = await client.from('players')
      .update({ is_ready: Boolean(ready), last_seen: nowIso() })
      .eq('id', playerId).eq('room_id', normalized).select('*').maybeSingle();
    if (error) throw friendlyError(error);
    if (!data) throw makeError('SESSION_INVALID');
    return data;
  }

  async function touchPlayer(code, playerId) {
    const normalized = normalizeRoomCode(code);
    const { data, error } = await client.from('players')
      .update({ last_seen: nowIso(), is_connected: true })
      .eq('id', playerId).eq('room_id', normalized).select('id').maybeSingle();
    if (error) throw friendlyError(error);
    return Boolean(data);
  }

  async function leaveRoom(code, playerId) {
    const normalized = normalizeRoomCode(code);
    const { data, error } = await client.from('players')
      .delete().eq('id', playerId).eq('room_id', normalized).select('id');
    if (error) throw friendlyError(error);
    clearSession(storage);
    return { removed: Array.isArray(data) ? data.length : 0 };
  }

  async function startRoom(code, playerId) {
    const normalized = normalizeRoomCode(code);
    const { data, error } = await client.rpc('start_room', {
      p_room_id: normalized, p_host_id: playerId,
    });
    if (error) throw friendlyError(error);
    return data;
  }

  async function restartRoom(code, playerId) {
    const normalized = normalizeRoomCode(code);
    const { data, error } = await client.rpc('restart_room', {
      p_room_id: normalized, p_host_id: playerId,
    });
    if (error) throw friendlyError(error);
    return data;
  }

  function subscribeRoom(code, { onChange, onStatus } = {}) {
    const normalized = normalizeRoomCode(code);
    const channel = client.channel(`room:${normalized}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${normalized}`,
      }, () => onChange?.())
      .subscribe((status) => onStatus?.(status));
    return () => {
      try { client.removeChannel(channel); } catch { /* ignore */ }
    };
  }

  return {
    fetchRoom, createRoom, joinRoom, setReady, touchPlayer, leaveRoom, startRoom, restartRoom, subscribeRoom,
    loadSession: () => loadSession(storage),
    clearSession: () => clearSession(storage),
  };
}
