import { describe, it, expect } from 'vitest';
import {
  createRoomsService, friendlyError, normalizeRoomCode, isValidRoomCode,
  generateRoomCode, sortPlayers,
} from '../src/online/rooms.js';
import { loadSession, saveSession, clearSession, makeId } from '../src/online/session.js';
import { createFakeSupabase, memoryStorage } from './helpers/fake-supabase.js';

function setup() {
  const fake = createFakeSupabase();
  const storage = memoryStorage();
  let now = new Date('2026-01-01T00:00:00.000Z');
  let seq = 0;
  const service = createRoomsService(fake.client, {
    storage, now: () => now, idFactory: () => `p${++seq}`,
  });
  return { fake, storage, service };
}

describe('online helpers', () => {
  it('normalizes and validates room codes', () => {
    expect(normalizeRoomCode(' ab-c12!3 ')).toBe('ABC123');
    expect(isValidRoomCode('ABC123')).toBe(true);
    expect(isValidRoomCode('ABC12')).toBe(false);
    expect(isValidRoomCode('abc123')).toBe(false);
  });

  it('generates 6-character unambiguous room codes', () => {
    for (let i = 0; i < 30; i++) {
      const code = generateRoomCode();
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    }
  });

  it('sorts players in Red, Green, Yellow, Blue order', () => {
    const sorted = sortPlayers([
      { name: 'b', color: 'Blue' }, { name: 'y', color: 'Yellow' },
      { name: 'r', color: 'Red' }, { name: 'g', color: 'Green' },
    ]);
    expect(sorted.map((p) => p.color)).toEqual(['Red', 'Green', 'Yellow', 'Blue']);
  });

  it('maps backend and network errors to friendly messages', () => {
    expect(friendlyError({ message: 'room_full' }).code).toBe('ROOM_FULL');
    expect(friendlyError({ code: '23505', message: 'duplicate key ... "players_room_color_key"' }).code).toBe('COLOR_TAKEN');
    expect(friendlyError({ code: '23505', message: 'duplicate key ... "rooms_pkey"' }).code).toBe('CODE_TAKEN');
    expect(friendlyError(new TypeError('Failed to fetch')).code).toBe('NETWORK');
    expect(friendlyError({ message: 'not_enough_players' }).message).toMatch(/2 ready/);
    expect(friendlyError({ message: 'not_enough_connected' }).code).toBe('NOT_ENOUGH_CONNECTED');
    expect(friendlyError({ message: 'game_not_over' }).code).toBe('GAME_NOT_OVER');
    expect(friendlyError({ message: 'room_not_playing' }).code).toBe('ROOM_NOT_PLAYING');
    expect(friendlyError({ message: 'not_host' }).message).toMatch(/restart/);
  });
});

describe('session persistence', () => {
  it('saves, loads and clears the player session', () => {
    const storage = memoryStorage();
    expect(loadSession(storage)).toBeNull();
    saveSession({ playerId: 'p1', roomCode: 'ABC123' }, storage);
    expect(loadSession(storage)).toEqual({ playerId: 'p1', roomCode: 'ABC123' });
    clearSession(storage);
    expect(loadSession(storage)).toBeNull();
    storage.setItem('ludo.session', '{bad json');
    expect(loadSession(storage)).toBeNull();
    expect(makeId()).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

describe('creating and joining rooms', () => {
  it('creates a room as host, saves session, and retries code collisions', async () => {
    const { fake, storage, service } = setup();
    fake.db.roomInsertFailures = 2;
    const created = await service.createRoom({ name: '  Rakesh  ', color: 'Red' });
    expect(created.code).toHaveLength(6);
    expect(created.roomCode).toBe(created.code);
    expect(loadSession(storage)).toEqual({ playerId: created.playerId, roomCode: created.code });
    const room = fake.db.rooms.get(created.code);
    expect(room.host_id).toBe(created.playerId);
    expect(room.status).toBe('lobby');
    expect(fake.db.players.get(created.playerId).name).toBe('Rakesh');
  });

  it('cleans up the room if the host player insert fails', async () => {
    const { fake, storage, service } = setup();
    fake.db.playerInsertFailures.push({ message: 'boom' });
    await expect(service.createRoom({ name: 'A', color: 'Red' })).rejects.toThrow('boom');
    expect(fake.db.rooms.size).toBe(0);
    expect(loadSession(storage)).toBeNull();
  });

  it('joins with a free color and rejects duplicate or invalid choices', async () => {
    const { service, storage } = setup();
    const host = await service.createRoom({ name: 'Host', color: 'Red' });
    const guest = await service.joinRoom({ code: host.code, name: 'Guest', color: 'Green' });
    expect(loadSession(storage)).toEqual({ playerId: guest.playerId, roomCode: host.code });
    await expect(service.joinRoom({ code: host.code, name: 'Late', color: 'Green' })).rejects.toMatchObject({ code: 'COLOR_TAKEN' });
    await expect(service.joinRoom({ code: host.code, name: 'X', color: 'Purple' })).rejects.toMatchObject({ code: 'INVALID_COLOR' });
    await expect(service.joinRoom({ code: host.code, name: '   ', color: 'Blue' })).rejects.toMatchObject({ code: 'INVALID_NAME' });
    await expect(service.joinRoom({ code: 'ZZZZZZ', name: 'X', color: 'Blue' })).rejects.toMatchObject({ code: 'ROOM_NOT_FOUND' });
  });

  it('enforces the 4-player cap', async () => {
    const { service } = setup();
    const host = await service.createRoom({ name: 'P1', color: 'Red' });
    await service.joinRoom({ code: host.code, name: 'P2', color: 'Green' });
    await service.joinRoom({ code: host.code, name: 'P3', color: 'Yellow' });
    await service.joinRoom({ code: host.code, name: 'P4', color: 'Blue' });
    await expect(service.joinRoom({ code: host.code, name: 'P5', color: 'Red' })).rejects.toMatchObject({ code: 'ROOM_FULL' });
  });
});

describe('lobby actions', () => {
  it('toggles ready, touches presence, and rejects stale players', async () => {
    const { service } = setup();
    const host = await service.createRoom({ name: 'Host', color: 'Red' });
    const row = await service.setReady(host.code, host.playerId, true);
    expect(row.is_ready).toBe(true);
    const off = await service.setReady(host.code, host.playerId, false);
    expect(off.is_ready).toBe(false);
    expect(await service.touchPlayer(host.code, host.playerId)).toBe(true);
    await expect(service.setReady(host.code, 'missing', true)).rejects.toMatchObject({ code: 'SESSION_INVALID' });
  });

  it('transfers host on leave and deletes the room when the last player leaves', async () => {
    const { service, storage, fake } = setup();
    const host = await service.createRoom({ name: 'Host', color: 'Red' });
    const guest = await service.joinRoom({ code: host.code, name: 'Guest', color: 'Green' });
    await service.leaveRoom(host.code, host.playerId);
    expect(loadSession(storage)).toBeNull();
    expect(fake.db.rooms.get(host.code).host_id).toBe(guest.playerId);
    await service.leaveRoom(host.code, guest.playerId);
    expect(fake.db.rooms.has(host.code)).toBe(false);
  });

  it('starts only when the host is ready with at least 2 ready players, removing unready ones', async () => {
    const { service, fake } = setup();
    const host = await service.createRoom({ name: 'Host', color: 'Blue' });
    const green = await service.joinRoom({ code: host.code, name: 'Green', color: 'Green' });
    const idle = await service.joinRoom({ code: host.code, name: 'Idle', color: 'Yellow' });
    await expect(service.startRoom(host.code, host.playerId)).rejects.toMatchObject({ code: 'HOST_NOT_READY' });
    await service.setReady(host.code, host.playerId, true);
    await expect(service.startRoom(host.code, host.playerId)).rejects.toMatchObject({ code: 'NOT_ENOUGH_PLAYERS' });
    await service.setReady(host.code, green.playerId, true);
    await expect(service.startRoom(host.code, green.playerId)).rejects.toMatchObject({ code: 'NOT_HOST' });

    const started = await service.startRoom(host.code, host.playerId);
    expect(started.phase).toBe('roll');
    expect(started.players.map((p) => p.color)).toEqual(['Green', 'Blue']);
    expect(started.players.map((p) => p.turn_order)).toEqual([0, 1]);
    expect(started.current_turn).toBe(green.playerId);
    expect(started.tokens).toEqual({ [green.playerId]: [-1, -1, -1, -1], [host.playerId]: [-1, -1, -1, -1] });
    expect(started.dice.turnSnapshot.tokens).toEqual(started.tokens);
    expect(fake.db.players.has(idle.playerId)).toBe(false);
    expect(fake.db.rooms.get(host.code).status).toBe('playing');

    const fetched = await service.fetchRoom(host.code);
    expect(fetched.room.status).toBe('playing');
    expect(fetched.players).toHaveLength(2);
    await expect(service.joinRoom({ code: host.code, name: 'Late', color: 'Red' })).rejects.toMatchObject({ code: 'ROOM_STARTED' });
  });
});

describe('room subscription and fetch', () => {
  it('fetches a room with sorted players and subscribes to its row', async () => {
    const { service, fake } = setup();
    const host = await service.createRoom({ name: 'Host', color: 'Red' });
    await service.joinRoom({ code: host.code, name: 'Guest', color: 'Blue' });
    const { room, players } = await service.fetchRoom(host.code.toLowerCase());
    expect(room.id).toBe(host.code);
    expect(players.map((p) => p.color)).toEqual(['Red', 'Blue']);
    expect(await service.fetchRoom('bad')).toEqual({ room: null, players: [] });

    let changes = 0;
    let status = null;
    const unsub = service.subscribeRoom(host.code, { onChange: () => { changes += 1; }, onStatus: (s) => { status = s; } });
    const ch = fake.db.channels[0];
    expect(ch.name).toBe(`room:${host.code}`);
    expect(ch.handlers[0].filter.filter).toBe(`id=eq.${host.code}`);
    expect(status).toBe('SUBSCRIBED');
    fake.emitRoomChange(host.code);
    expect(changes).toBe(1);
    unsub();
    expect(ch.removed).toBe(true);
  });
});

describe('restart room service', () => {
  it('restarts a finished game for the host and maps failure codes', async () => {
    const fake = createFakeSupabase();
    let seq = 0;
    const service = createRoomsService(fake.client, { storage: memoryStorage(), idFactory: () => `rp${++seq}` });
    const host = await service.createRoom({ name: 'Host', color: 'Red' });
    const guest = await service.joinRoom({ code: host.code, name: 'Guest', color: 'Green' });
    await service.setReady(host.code, host.playerId, true);
    await service.setReady(host.code, guest.playerId, true);
    await service.startRoom(host.code, host.playerId);
    await expect(service.restartRoom(host.code, host.playerId)).rejects.toMatchObject({ code: 'GAME_NOT_OVER' });
    const state = fake.db.gameState.get(host.code);
    state.phase = 'gameover';
    state.winner = host.playerId;
    await expect(service.restartRoom(host.code, guest.playerId)).rejects.toMatchObject({ code: 'NOT_HOST' });
    const restarted = await service.restartRoom(host.code, host.playerId);
    expect(restarted.phase).toBe('roll');
    expect(restarted.winner).toBeNull();
    expect(restarted.players.map((p) => p.color)).toEqual(['Red', 'Green']);
    expect(restarted.tokens[host.playerId]).toEqual([-1, -1, -1, -1]);
  });
});
