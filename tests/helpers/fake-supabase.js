import { COLORS } from '../../src/engine/index.js';

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function dbError(message, code = undefined) {
  return { message, code };
}

export function createFakeSupabase() {
  const db = {
    rooms: new Map(),
    players: new Map(),
    gameState: new Map(),
    channels: [],
    rpcCalls: [],
    roomInsertFailures: 0,
    playerInsertFailures: [],
    failNext: null,
    versionCounter: 0,
  };
  const nextVersion = () => {
    db.versionCounter += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + db.versionCounter * 1000).toISOString();
  };

  function execute(query) {
    const { table, action, payload, eqs, lts, selectMode } = query;
    const rows = table === 'rooms' ? db.rooms
      : table === 'players' ? db.players : db.gameState;
    const match = (row) => eqs.every(([col, val]) => row[col] === val)
      && lts.every(([col, val]) => row[col] != null && row[col] < val);
    if (db.failNext && db.failNext.table === table) {
      const err = db.failNext.error;
      db.failNext = null;
      return { data: null, error: err };
    }
    if (table === 'rooms' && action === 'insert') {
      if (db.roomInsertFailures > 0) {
        db.roomInsertFailures -= 1;
        return { data: null, error: dbError('duplicate key value violates unique constraint "rooms_pkey"', '23505') };
      }
      if (rows.has(payload.id)) {
        return { data: null, error: dbError('duplicate key value violates unique constraint "rooms_pkey"', '23505') };
      }
      rows.set(payload.id, { created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...payload });
      return { data: selectMode ? [rows.get(payload.id)] : null, error: null };
    }
    if (table === 'players' && action === 'insert') {
      if (db.playerInsertFailures.length) {
        return { data: null, error: db.playerInsertFailures.shift() };
      }
      const room = db.rooms.get(payload.room_id);
      if (!room) return { data: null, error: dbError('room_not_found') };
      if (room.status !== 'lobby') return { data: null, error: dbError('room_not_lobby') };
      const current = [...db.players.values()].filter((p) => p.room_id === payload.room_id);
      if (current.length >= room.max_players) return { data: null, error: dbError('room_full') };
      if (current.some((p) => p.color === payload.color)) {
        return { data: null, error: dbError('duplicate key value violates unique constraint "players_room_color_key"', '23505') };
      }
      if (rows.has(payload.id)) {
        return { data: null, error: dbError('duplicate key value violates unique constraint "players_pkey"', '23505') };
      }
      rows.set(payload.id, { is_ready: false, joined_at: '2026-01-01T00:00:00.000Z', ...payload });
      room.updated_at = '2026-01-01T00:00:00.000Z';
      return { data: selectMode ? [rows.get(payload.id)] : null, error: null };
    }
    if (table === 'players' && action === 'update') {
      const updated = [];
      for (const row of rows.values()) {
        if (match(row)) {
          const wasConnected = row.is_connected !== false;
          Object.assign(row, payload);
          updated.push(row);
          const room = db.rooms.get(row.room_id);
          if (room && wasConnected && payload.is_connected === false && room.host_id === row.id) {
            const next = [...rows.values()]
              .filter((p) => p.room_id === row.room_id && p.id !== row.id && p.is_connected !== false)
              .sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at))
                || String(a.id).localeCompare(String(b.id)))[0];
            if (next) {
              room.host_id = next.id;
              room.updated_at = nextVersion();
            }
          }
        }
      }
      const single = selectMode === 'single' || selectMode === 'maybeSingle';
      return { data: single ? (updated[0] || null) : updated, error: null };
    }
    if (table === 'players' && action === 'delete') {
      const removed = [];
      for (const [id, row] of [...rows.entries()]) {
        if (!match(row)) continue;
        rows.delete(id);
        removed.push(row);
        const room = db.rooms.get(row.room_id);
        if (room) {
          const remaining = [...rows.values()].filter((p) => p.room_id === room.id);
          if (remaining.length === 0) db.rooms.delete(room.id);
          else if (room.host_id === id) {
            remaining.sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at)));
            room.host_id = remaining[0].id;
          }
        }
      }
      return { data: removed, error: null };
    }
    if (table === 'rooms' && action === 'delete') {
      for (const [id, row] of [...rows.entries()]) if (match(row)) rows.delete(id);
      return { data: null, error: null };
    }
    if (table === 'game_state' && action === 'update') {
      const updated = [];
      for (const row of rows.values()) {
        if (!match(row)) continue;
        const next = { ...row, ...payload, updated_at: nextVersion() };
        rows.set(row.room_id, next);
        updated.push({ ...next });
      }
      const single = selectMode === 'single' || selectMode === 'maybeSingle';
      return { data: single ? (updated[0] || null) : updated, error: null };
    }
    if (typeof selectMode === 'string') {
      const found = [...rows.values()].filter(match);
      if (selectMode === 'single' || selectMode === 'maybeSingle') {
        return { data: found[0] || null, error: null };
      }
    }
    return { data: [...rows.values()].filter(match), error: null };
  }

  function from(table) {
    const query = {
      table, action: 'select', payload: null, eqs: [], lts: [], selectMode: 'many',
    };
    const builder = {
      select() { return builder; },
      insert(payload) { query.action = 'insert'; query.payload = payload; return builder; },
      update(payload) { query.action = 'update'; query.payload = payload; return builder; },
      delete() { query.action = 'delete'; return builder; },
      eq(col, val) { query.eqs.push([col, val]); return builder; },
      lt(col, val) { query.lts.push([col, val]); return builder; },
      maybeSingle() { query.selectMode = 'maybeSingle'; return builder; },
      single() { query.selectMode = 'single'; return builder; },
      then(resolve, reject) {
        try { resolve(execute(query)); } catch (err) { reject(err); }
      },
    };
    return builder;
  }

  async function rpc(name, args) {
    db.rpcCalls.push({ name, args });
    if (name === 'restart_room') {
      const room = db.rooms.get(args.p_room_id);
      if (!room) return { data: null, error: dbError('room_not_found') };
      if (room.host_id !== args.p_host_id) return { data: null, error: dbError('not_host') };
      if (room.status !== 'playing') return { data: null, error: dbError('room_not_playing') };
      const row = db.gameState.get(room.id);
      if (!row || !row.winner) return { data: null, error: dbError('game_not_over') };
      const nowMs = db.nowMs ?? (Date.parse('2026-01-01T00:00:00.000Z') + 30_000);
      const cutoff = new Date(nowMs - 60_000).toISOString();
      const all = [...db.players.values()].filter((p) => p.room_id === room.id);
      const kept = all.filter((p) => p.is_connected === true
        && p.last_seen && p.last_seen > cutoff);
      if (kept.length < 2) return { data: null, error: dbError('not_enough_connected') };
      for (const p of all) if (!kept.includes(p)) db.players.delete(p.id);
      kept.sort((a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color));
      kept.forEach((p, i) => { p.turn_order = i; });
      const tokens = Object.fromEntries(kept.map((p) => [p.id, [-1, -1, -1, -1]]));
      const next = {
        ...row,
        current_turn: kept[0].id,
        phase: 'roll',
        dice: { rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null, turnSnapshot: { tokens } },
        tokens,
        winner: null,
        turn_deadline: new Date(nowMs + 15_000).toISOString(),
        updated_at: nextVersion(),
      };
      db.gameState.set(room.id, next);
      room.status = 'playing';
      return { data: { ...next, players: kept.map((p) => ({ ...p })) }, error: null };
    }
    if (name !== 'start_room') return { data: null, error: dbError('unknown_rpc') };
    const room = db.rooms.get(args.p_room_id);
    if (!room) return { data: null, error: dbError('room_not_found') };
    if (room.status !== 'lobby') return { data: null, error: dbError('room_not_lobby') };
    if (room.host_id !== args.p_host_id) return { data: null, error: dbError('not_host') };
    const all = [...db.players.values()].filter((p) => p.room_id === room.id);
    const me = all.find((p) => p.id === args.p_host_id);
    if (!me?.is_ready) return { data: null, error: dbError('host_not_ready') };
    const ready = all.filter((p) => p.is_ready).sort((a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color));
    if (ready.length < 2) return { data: null, error: dbError('not_enough_players') };
    for (const p of all) if (!p.is_ready) db.players.delete(p.id);
    ready.forEach((p, i) => { p.turn_order = i; });
    const tokens = Object.fromEntries(ready.map((p) => [p.id, [-1, -1, -1, -1]]));
    const updatedAt = nextVersion();
    const row = {
      room_id: room.id, current_turn: ready[0].id, phase: 'roll',
      dice: { rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null, turnSnapshot: { tokens } },
      tokens, winner: null, turn_deadline: '2026-01-01T00:00:15.000Z',
      updated_at: updatedAt,
    };
    db.gameState.set(room.id, row);
    room.status = 'playing';
    return { data: { ...row, players: ready }, error: null };
  }

  function channel(name) {
    const ch = { name, handlers: [], statusCb: null, removed: false };
    const builder = {
      on(kind, filter, cb) { ch.handlers.push({ kind, filter, cb }); return builder; },
      subscribe(cb) { ch.statusCb = cb; cb?.('SUBSCRIBED'); return ch; },
    };
    ch.builder = builder;
    db.channels.push(ch);
    return builder;
  }

  return {
    db,
    client: {
      from, rpc,
      channel,
      removeChannel(ch) { ch.removed = true; },
    },
    emitTableChange(table, code) {
      const filter = table === 'rooms' ? `id=eq.${code}` : `room_id=eq.${code}`;
      for (const ch of db.channels) {
        if (ch.removed) continue;
        for (const h of ch.handlers) {
          if (h.filter?.table === table && h.filter?.filter === filter) h.cb();
        }
      }
    },
    emitRoomChange(code) { this.emitTableChange('rooms', code); },
    emitGameChange(code) { this.emitTableChange('game_state', code); },
    emitPlayersChange(code) { this.emitTableChange('players', code); },
  };
}
