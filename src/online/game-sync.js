import { friendlyError } from './rooms.js';

// Small transport layer for online gameplay. All mutations are single-row
// optimistic-lock updates guarded by updated_at (and optionally current_turn).
export function createGameSync(client, { now = () => new Date() } = {}) {
  if (!client) throw new Error('createGameSync requires a Supabase client');
  const nowIso = () => {
    const value = now();
    return (value instanceof Date ? value : new Date(value)).toISOString();
  };

  async function fetchGame(code) {
    const [stateRes, playersRes, roomRes] = await Promise.all([
      client.from('game_state').select('*').eq('room_id', code).maybeSingle(),
      client.from('players').select('*').eq('room_id', code),
      client.from('rooms').select('*').eq('id', code).maybeSingle(),
    ]);
    if (stateRes.error) throw friendlyError(stateRes.error);
    if (playersRes.error) throw friendlyError(playersRes.error);
    if (roomRes.error) throw friendlyError(roomRes.error);
    return {
      row: stateRes.data || null,
      players: playersRes.data || [],
      room: roomRes.data || null,
    };
  }

  async function restartGame(code, playerId) {
    const { data, error } = await client.rpc('restart_room', {
      p_room_id: code, p_host_id: playerId,
    });
    if (error) throw friendlyError(error);
    return data;
  }

  async function casUpdateGame(code, { expectedVersion, expectedCurrent, patch }) {
    const { data, error } = await client.from('game_state')
      .update(patch)
      .eq('room_id', code)
      .eq('updated_at', expectedVersion)
      .eq('current_turn', expectedCurrent)
      .select('*')
      .maybeSingle();
    if (error) throw friendlyError(error);
    return data || null;
  }

  async function heartbeat(code, playerId) {
    const { data, error } = await client.from('players')
      .update({ last_seen: nowIso(), is_connected: true })
      .eq('room_id', code).eq('id', playerId)
      .select('id').maybeSingle();
    if (error) throw friendlyError(error);
    return Boolean(data);
  }

  async function markPlayerOffline(code, playerId, { explicit = false, offlineMs = 60_000 } = {}) {
    if (explicit) {
      // Stale timestamp makes the player eligible for an immediate auto-skip.
      const staleIso = new Date(Date.parse(nowIso()) - offlineMs - 5_000).toISOString();
      const { data, error } = await client.from('players')
        .update({ is_connected: false, last_seen: staleIso })
        .eq('room_id', code).eq('id', playerId)
        .select('id').maybeSingle();
      if (error) throw friendlyError(error);
      return Boolean(data);
    }
    const cutoffIso = new Date(Date.parse(nowIso()) - offlineMs).toISOString();
    const { error } = await client.from('players')
      .update({ is_connected: false })
      .eq('room_id', code).eq('id', playerId)
      .eq('is_connected', true).lt('last_seen', cutoffIso)
      .select('id');
    if (error) throw friendlyError(error);
    return true;
  }

  function subscribeGame(code, { onChange, onStatus } = {}) {
    const channel = client.channel(`game:${code}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'game_state', filter: `room_id=eq.${code}`,
      }, () => onChange?.('game_state'))
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${code}`,
      }, () => onChange?.('players'))
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${code}`,
      }, () => onChange?.('room'))
      .subscribe((status) => onStatus?.(status));
    return () => {
      try { client.removeChannel(channel); } catch { /* ignore */ }
    };
  }

  return {
    fetchGame, casUpdateGame, restartGame, heartbeat, markPlayerOffline, subscribeGame,
  };
}
