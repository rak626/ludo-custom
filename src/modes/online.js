import {
  COLORS, legalMoves, roll as applyRoll, move as applyMove, skipTurn, isTimedOut, rollDie,
} from '../engine/index.js';

const cloneTokens = (tokens) =>
  Object.fromEntries(Object.entries(tokens || {}).map(([pid, list]) => [pid, [...list]]));

function normalizeDice(dice, tokens) {
  const d = dice && typeof dice === 'object' ? dice : {};
  return {
    rolls: Array.isArray(d.rolls) ? [...d.rolls] : [],
    extraRolls: Number.isFinite(d.extraRolls) ? d.extraRolls : 0,
    sixStreak: Number.isFinite(d.sixStreak) ? d.sixStreak : 0,
    lastRoll: d.lastRoll ?? null,
    turnSnapshot: { tokens: cloneTokens(d.turnSnapshot?.tokens || tokens) },
  };
}

export function sortPlayerRows(rows) {
  return [...(rows || [])].sort((a, b) => {
    const diff = COLORS.indexOf(a.color) - COLORS.indexOf(b.color);
    if (diff !== 0) return diff;
    return String(a.joined_at || '').localeCompare(String(b.joined_at || ''));
  });
}

export function stateFromRow(row, playersRows) {
  const players = sortPlayerRows(playersRows).map((p) => ({
    id: p.id, name: p.name || p.color, color: p.color,
  }));
  const tokens = cloneTokens(row.tokens || {});
  return {
    players,
    tokens,
    current: row.current_turn,
    phase: row.phase || 'roll',
    dice: normalizeDice(row.dice, tokens),
    winner: row.winner ?? null,
    deadlineAt: row.turn_deadline ?? null,
  };
}

export function toDbPatch(state) {
  return {
    current_turn: state.current,
    phase: state.phase,
    dice: state.dice,
    tokens: state.tokens,
    winner: state.winner ?? null,
    turn_deadline: state.deadlineAt ?? null,
  };
}

// Reconstruct a UI-friendly event from two consecutive snapshots. Used for
// updates that arrived through Realtime/polling instead of a local action.
export function deriveEvent(prev, next, { players = [], playersRows = [], now = Date.now(), offlineMs = 60_000 } = {}) {
  if (!prev) return null;
  // Deadline-only bumps are not gameplay changes and should not emit events.
  const sig = (s) => JSON.stringify([s.tokens, s.current, s.phase, s.dice, s.winner]);
  if (sig(prev) === sig(next)) return null;

  // Host started a new game after a win: board, dice and turn were reset.
  if (prev.phase === 'gameover' && next.phase === 'roll' && !next.winner) {
    return { type: 'reset', reason: 'new-game', actor: null };
  }

  // Third consecutive 6: turn voided, tokens restored, same player re-rolls.
  if (prev.phase === 'roll' && prev.dice.sixStreak === 2 && next.phase === 'roll'
    && next.current === prev.current && next.dice.rolls.length === 0
    && next.dice.sixStreak === 0 && next.dice.extraRolls === 0 && next.dice.lastRoll === null) {
    return { type: 'voided', value: 6, actor: prev.current };
  }

  const pid = prev.current;
  const prevToks = prev.tokens[pid] || [];
  const nextToks = next.tokens[pid] || [];
  let movedIdx = -1;
  for (let i = 0; i < Math.max(prevToks.length, nextToks.length); i++) {
    if (prevToks[i] !== nextToks[i]) {
      if (movedIdx !== -1) { movedIdx = -2; break; }
      movedIdx = i;
    }
  }
  if (movedIdx >= 0) {
    const from = prevToks[movedIdx];
    const to = nextToks[movedIdx];
    // A client can miss an intermediate roll state (coalesced realtime / poll),
    // so accept a valid single-token move from either phase.
    const sameTurn = next.current === pid && next.dice?.lastRoll != null;
    const knownDie = prev.phase === 'move' ? prev.dice.lastRoll : sameTurn ? next.dice.lastRoll : null;
    const die = knownDie ?? (from === -1 ? 6 : to - from);
    const valid = from === -1
      ? (to === 0 && die === 6)
      : (die >= 1 && die <= 6 && to - from === die);
    if (!valid || prev.phase === 'gameover') return { type: 'sync' };
    const capturedTokens = [];
    for (const [opid, list] of Object.entries(prev.tokens)) {
      if (opid === pid) continue;
      const nlist = next.tokens[opid] || [];
      list.forEach((p, idx) => {
        if (p >= 0 && p <= 50 && nlist[idx] === -1) {
          capturedTokens.push({
            pid: opid, tokenIndex: idx,
            color: players.find((x) => x.id === opid)?.color,
          });
        }
      });
    }
    const home = to === 56;
    return {
      type: next.phase === 'gameover' ? 'win' : 'moved',
      token: movedIdx, die, from, to,
      captured: capturedTokens.length > 0, capturedTokens, home, actor: pid,
      extraRoll: next.phase !== 'gameover' && next.current === pid && next.dice.extraRolls > 0,
      extraRolls: next.dice.extraRolls,
      turnEnded: next.phase !== 'gameover' && next.current !== pid,
    };
  }

  if (prev.current === next.current && prev.phase === 'roll' && next.phase === 'move') {
    const value = next.dice.lastRoll;
    return {
      type: 'move', value, moves: legalMoves(next, next.current, value), actor: prev.current,
    };
  }

  if (prev.current === next.current && prev.phase === 'roll' && next.phase === 'roll'
    && JSON.stringify(prev.dice) !== JSON.stringify(next.dice)) {
    return { type: 'no-move', value: next.dice.lastRoll, extraRoll: true, actor: prev.current };
  }

  if (prev.current !== next.current) {
    const skipped = prev.current;
    const row = playersRows.find((p) => p.id === skipped);
    const lastSeen = row?.last_seen ? Date.parse(row.last_seen) : NaN;
    const stale = Boolean(row && (row.is_connected === false
      || (Number.isFinite(lastSeen) && now - lastSeen > offlineMs)));
    const expired = prev.deadlineAt ? now >= Date.parse(prev.deadlineAt) : false;
    return {
      type: 'skipped', skipped, next: next.current,
      reason: stale ? 'disconnected' : expired ? 'timeout' : 'turn', actor: null,
    };
  }

  return { type: 'sync' };
}

export function createOnlineMode({
  sync, code, playerId, initialRow, initialPlayers = [], initialRoom = null,
  now = () => Date.now(), rng = Math.random,
  heartbeatMs = 10_000, offlineMs = 60_000, staleScanMs = 5_000, pollMs = 2_500,
  maxRetries = 4,
} = {}) {
  if (!sync) throw new Error('createOnlineMode requires a sync transport');
  if (!initialRow) throw new Error('createOnlineMode requires initialRow');

  let playersRows = Array.isArray(initialPlayers) && initialPlayers.length
    ? [...initialPlayers]
    : Array.isArray(initialRow.players) ? [...initialRow.players] : [];
  let state = stateFromRow(initialRow, playersRows);
  let version = initialRow.updated_at || new Date(now()).toISOString();
  let room = initialRoom;
  let hostId = initialRoom?.host_id || null;
  let connection = 'connecting';
  let destroyed = false;
  let leaving = false;
  const listeners = new Set();
  const statusListeners = new Set();

  let refreshInFlight = null;
  let refreshQueued = false;
  let refreshTimer = null;
  let pollTimer = null;
  let heartbeatTimer = null;
  let unsubscribe = null;
  let actionBusy = false;
  let newGameBusy = false;
  let skipInFlight = false;
  let skipCooldownUntil = 0;
  let hbInFlight = false;
  let scanInFlight = false;
  let lastScanAt = 0;

  function emit(nextState, event, prevState) {
    for (const fn of [...listeners]) {
      try { fn(nextState, event, prevState); } catch (err) { console.error(err); }
    }
  }

  function setConnection(next) {
    if (destroyed || connection === next) return;
    connection = next;
    for (const fn of [...statusListeners]) {
      try { fn(connection); } catch (err) { console.error(err); }
    }
  }

  function scheduleRefresh(delay = 30) {
    if (destroyed) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh('scheduled').catch(() => {});
    }, delay);
  }

  function refresh(reason = 'manual') {
    if (destroyed) return Promise.resolve(null);
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }
    refreshInFlight = (async () => {
      try {
        const { row, players, room: roomRow } = await sync.fetchGame(code);
        if (destroyed) return null;
        if (!row) {
          setConnection('offline');
          return null;
        }
        // A refresh that started before our own CAS commit can resolve after it.
        // Never let that stale snapshot roll state or the version backwards.
        if (version && String(row.updated_at) < String(version)) {
          return { row, players: playersRows, state };
        }
        // Seat removed (for example removed as disconnected by a host restart).
        if (!leaving && players.length && !players.some((p) => p.id === playerId)) {
          playersRows = players;
          emit(state, {
            type: 'removed', actor: null, remote: true, byMe: false,
          }, state);
          return { row, players, state };
        }
        const prevHost = hostId;
        playersRows = players;
        if (roomRow) {
          room = roomRow;
          hostId = roomRow.host_id || null;
        }
        setConnection('live');
        const prev = state;
        const next = stateFromRow(row, playersRows);
        const changed = row.updated_at !== version;
        const hostChanged = hostId !== prevHost;
        version = row.updated_at;
        if (changed) {
          const event = deriveEvent(prev, next, {
            players: next.players, playersRows, now: now(), offlineMs,
          });
          state = next;
          if (event) emit(next, { ...event, remote: true, byMe: false }, prev);
        } else if (hostChanged) {
          state = next;
          emit(next, { type: 'host', actor: null, remote: true, byMe: false }, prev);
        } else {
          state = next;
        }
        return { row, players: playersRows, room, state };
      } catch (err) {
        if (!destroyed) {
          setConnection('reconnecting');
          scheduleRefresh(800);
        }
        throw err;
      } finally {
        refreshInFlight = null;
        if (refreshQueued && !destroyed) {
          refreshQueued = false;
          scheduleRefresh(10);
        }
      }
    })();
    return refreshInFlight;
  }

  function canAct() {
    if (destroyed || leaving || !state || state.phase === 'gameover') return false;
    return state.current === playerId;
  }

  async function commitAction(kind, value, tokenIndex) {
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (destroyed || leaving) return null;
      const validPhase = kind === 'roll'
        ? state.phase === 'roll' && state.current === playerId
        : state.phase === 'move' && state.current === playerId;
      if (!validPhase) return null;
      const base = state;
      let res;
      try {
        res = kind === 'roll'
          ? applyRoll(base, value, { now: now() })
          : applyMove(base, tokenIndex, { now: now() });
      } catch (err) {
        if (kind === 'move' && attempt > 0) return null;
        throw err;
      }
      let updated;
      try {
        updated = await sync.casUpdateGame(code, {
          expectedVersion: version,
          expectedCurrent: base.current,
          patch: toDbPatch(res.state),
        });
      } catch (err) {
        setConnection('reconnecting');
        scheduleRefresh(800);
        throw err;
      }
      if (updated) {
        if (destroyed) return null;
        version = updated.updated_at;
        const nextState = stateFromRow(updated, playersRows);
        state = nextState;
        setConnection('live');
        const event = { ...res.event, actor: playerId, byMe: true, remote: false };
        emit(nextState, event, base);
        return { state: nextState, event };
      }
      // Stale write: refetch and re-apply the intent if it is still legal.
      await refresh('conflict');
    }
    return null;
  }

  async function roll() {
    if (actionBusy || !canAct() || state.phase !== 'roll') return null;
    actionBusy = true;
    try {
      const value = rollDie(rng);
      return await commitAction('roll', value, null);
    } finally {
      actionBusy = false;
    }
  }

  async function move(tokenIndex) {
    if (actionBusy || !canAct() || state.phase !== 'move') return null;
    actionBusy = true;
    try {
      return await commitAction('move', null, tokenIndex);
    } finally {
      actionBusy = false;
    }
  }

  function presenceRow(pid) {
    return playersRows.find((p) => p.id === pid) || null;
  }

  function isStale(row, t) {
    if (!row) return false;
    if (row.is_connected === false) return true;
    const last = row.last_seen ? Date.parse(row.last_seen) : NaN;
    return Number.isFinite(last) && t - last > offlineMs;
  }

  async function markStaleRow(row) {
    if (!row) return;
    try {
      await sync.markPlayerOffline(code, row.id, { offlineMs });
    } catch { /* next scan or refresh retries */ }
  }

  async function scanOffline(t) {
    if (scanInFlight || destroyed) return;
    scanInFlight = true;
    try {
      const stale = playersRows.filter((p) => p.id !== playerId && p.is_connected !== false
        && isStale(p, t));
      for (const row of stale) {
        if (destroyed || leaving) break;
        await markStaleRow(row);
      }
    } finally {
      scanInFlight = false;
    }
  }

  function attemptAutoSkip(reason) {
    if (skipInFlight || destroyed || leaving || !state || state.phase === 'gameover') return null;
    const t = now();
    if (t < skipCooldownUntil) return null;
    skipInFlight = true;
    const base = state;
    let res;
    try {
      res = skipTurn(base, { now: t, reason });
    } catch {
      skipInFlight = false;
      return null;
    }
    const promise = (async () => {
      try {
        let updated;
        try {
          updated = await sync.casUpdateGame(code, {
            expectedVersion: version,
            expectedCurrent: base.current,
            patch: toDbPatch(res.state),
          });
        } catch {
          skipCooldownUntil = now() + 1000;
          setConnection('reconnecting');
          scheduleRefresh(800);
          return null;
        }
        if (destroyed) return null;
        if (updated) {
          version = updated.updated_at;
          const nextState = stateFromRow(updated, playersRows);
          state = nextState;
          setConnection('live');
          const event = { ...res.event, actor: null, byMe: false, reason };
          emit(nextState, event, base);
          return { state: nextState, event };
        }
        skipCooldownUntil = now() + 150;
        try { await refresh('skip-conflict'); } catch { /* next tick retries */ }
        return null;
      } finally {
        skipInFlight = false;
      }
    })();
    return promise;
  }

  function tick() {
    if (destroyed || leaving || !state || state.phase === 'gameover') return null;
    const t = now();
    if (!scanInFlight && t - lastScanAt >= staleScanMs) {
      lastScanAt = t;
      scanOffline(t).catch(() => {});
    }
    const currentRow = presenceRow(state.current);
    if (state.current !== playerId && isStale(currentRow, t)) {
      if (currentRow.is_connected !== false) markStaleRow(currentRow);
      return attemptAutoSkip('disconnected');
    }
    if (isTimedOut(state, t)) return attemptAutoSkip('timeout');
    return null;
  }

  async function heartbeat() {
    if (destroyed || leaving || hbInFlight) return;
    hbInFlight = true;
    try {
      await sync.heartbeat(code, playerId);
    } catch {
      if (!destroyed) {
        setConnection('reconnecting');
        scheduleRefresh(800);
      }
    } finally {
      hbInFlight = false;
    }
  }

  function onOnline() {
    if (destroyed || leaving) return;
    setConnection('reconnecting');
    scheduleRefresh(40);
    heartbeat();
  }

  function onVisibility() {
    if (destroyed || leaving) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refresh('visible').catch(() => {});
    heartbeat();
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(refreshTimer);
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    try { unsubscribe?.(); } catch { /* ignore */ }
    unsubscribe = null;
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    listeners.clear();
    statusListeners.clear();
  }

  async function leave() {
    if (leaving) return;
    leaving = true;
    try {
      await sync.markPlayerOffline(code, playerId, { explicit: true, offlineMs });
    } catch { /* heartbeat stops; others mark stale after the offline threshold */ }
    cleanup();
  }

  function connectedCount() {
    const t = now();
    return playersRows.filter((p) => !isStale(p, t)).length;
  }

  async function newGame() {
    if (destroyed || leaving || newGameBusy || state.phase !== 'gameover') return null;
    if (!hostId || hostId !== playerId) return null;
    newGameBusy = true;
    const prev = state;
    try {
      const result = await sync.restartGame(code, playerId);
      if (destroyed) return null;
      if (!result) throw new Error('Could not start a new game.');
      const iso = new Date(now()).toISOString();
      const rows = Array.isArray(result.players) && result.players.length
        ? result.players.map((p) => ({
            ...p,
            is_connected: p.is_connected !== false,
            last_seen: p.last_seen || iso,
          }))
        : playersRows;
      playersRows = rows;
      version = result.updated_at || iso;
      const nextState = stateFromRow(result, rows);
      state = nextState;
      setConnection('live');
      const event = {
        type: 'reset', reason: 'new-game', actor: playerId, byMe: true, remote: false,
      };
      emit(nextState, event, prev);
      return { state: nextState, event };
    } catch (err) {
      if (!destroyed) {
        try { await refresh('new-game-error'); } catch { /* surfaced by caller */ }
      }
      throw err;
    } finally {
      newGameBusy = false;
    }
  }

  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  unsubscribe = sync.subscribeGame(code, {
    onChange: () => scheduleRefresh(25),
    onStatus: (status) => {
      if (destroyed) return;
      if (status === 'SUBSCRIBED') {
        setConnection('live');
        refresh('subscribed').catch(() => {});
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setConnection('reconnecting');
        scheduleRefresh(300);
      } else {
        setConnection('connecting');
      }
    },
  });
  heartbeat();
  pollTimer = setInterval(() => {
    if (destroyed || leaving) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refresh('poll').catch(() => {});
  }, pollMs);
  heartbeatTimer = setInterval(() => { heartbeat(); }, heartbeatMs);

  return {
    get state() { return state; },
    get players() { return state.players; },
    get connection() { return connection; },
    get version() { return version; },
    get room() { return room; },
    get hostId() { return hostId; },
    isHost: () => !!hostId && hostId === playerId,
    connectedCount,
    isMyTurn: canAct,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    subscribeStatus(fn) {
      statusListeners.add(fn);
      try { fn(connection); } catch { /* ignore */ }
      return () => statusListeners.delete(fn);
    },
    roll,
    move,
    newGame,
    tick,
    refresh: () => refresh('manual'),
    heartbeat,
    leave,
    cleanup,
  };
}
