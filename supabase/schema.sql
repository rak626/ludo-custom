-- Ludo Custom — Supabase schema
-- Run in the Supabase SQL Editor. Safe to re-run.
--
-- Security note (casual game): the public anon key plus the permissive RLS
-- policies below let anyone read/write these tables. The 6-character room code
-- acts as a shared secret, not real authorization. Do not store sensitive data.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id text primary key check (id ~ '^[A-Z0-9]{6}$'),
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  max_players int not null default 4 check (max_players between 2 and 4),
  host_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id) on delete cascade,
  name text not null,
  color text not null check (color in ('Red', 'Green', 'Yellow', 'Blue')),
  turn_order int,
  is_ready boolean not null default false,
  last_seen timestamptz not null default now(),
  is_connected boolean not null default true,
  joined_at timestamptz not null default now()
);

create table if not exists public.game_state (
  room_id text primary key references public.rooms(id) on delete cascade,
  current_turn uuid,
  phase text not null default 'roll',
  dice jsonb not null default '{}'::jsonb,
  tokens jsonb not null default '{}'::jsonb,
  winner uuid,
  turn_deadline timestamptz,
  updated_at timestamptz not null default now()
);

-- Migrations for projects created with the old prototype schema.
alter table public.rooms add column if not exists updated_at timestamptz not null default now();
alter table public.players add column if not exists joined_at timestamptz not null default now();
alter table public.players add column if not exists is_connected boolean not null default true;
alter table public.game_state add column if not exists turn_deadline timestamptz;
alter table public.game_state alter column dice set default '{}'::jsonb;
alter table public.game_state alter column tokens set default '{}'::jsonb;

-- First-come-first-served colors: the database settles duplicate-color races.
create unique index if not exists players_room_color_key on public.players (room_id, color);
create index if not exists players_room_idx on public.players (room_id);

-- Keep game_state.updated_at fresh for optimistic locking (Phase 4).
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists game_state_set_updated_at on public.game_state;
create trigger game_state_set_updated_at
  before update on public.game_state
  for each row execute function public.set_updated_at();

-- Join guard: serialize joins per room, enforce lobby-only and max_players.
create or replace function public.enforce_room_join()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_room public.rooms%rowtype;
  v_count int;
begin
  select * into v_room from public.rooms where id = new.room_id for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;
  if v_room.status <> 'lobby' then
    raise exception 'room_not_lobby' using errcode = 'P0001';
  end if;
  select count(*) into v_count from public.players where room_id = new.room_id;
  if v_count >= v_room.max_players then
    raise exception 'room_full' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists players_enforce_room_join on public.players;
create trigger players_enforce_room_join
  before insert on public.players
  for each row execute function public.enforce_room_join();

-- Leave cleanup: transfer host to earliest remaining player; delete empty room.
create or replace function public.handle_player_leave()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_host uuid;
  v_next uuid;
  v_remaining int;
begin
  select host_id into v_host from public.rooms where id = old.room_id;
  if not found then return old; end if;
  select count(*) into v_remaining from public.players where room_id = old.room_id;
  if v_remaining = 0 then
    delete from public.rooms where id = old.room_id;
    return old;
  end if;
  if v_host = old.id then
    select id into v_next
      from public.players
     where room_id = old.room_id
     order by joined_at, id
     limit 1;
    update public.rooms set host_id = v_next, updated_at = now() where id = old.room_id;
  end if;
  return old;
end $$;

drop trigger if exists players_handle_leave on public.players;
create trigger players_handle_leave
  after delete on public.players
  for each row execute function public.handle_player_leave();

-- Host migration: if the host disconnects mid-game, promote the earliest
-- remaining connected player so the room can still start a new game later.
create or replace function public.handle_host_disconnect()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_host uuid;
  v_next uuid;
begin
  if old.is_connected is not true or new.is_connected is not false then
    return new;
  end if;
  select host_id into v_host from public.rooms where id = new.room_id for update;
  if not found or v_host is distinct from new.id then return new; end if;
  select id into v_next
    from public.players
   where room_id = new.room_id and id <> new.id and is_connected = true
   order by joined_at, id
   limit 1;
  if v_next is not null then
    update public.rooms set host_id = v_next, updated_at = now() where id = new.room_id;
  end if;
  return new;
end $$;

drop trigger if exists players_handle_host_disconnect on public.players;
create trigger players_handle_host_disconnect
  after update of is_connected on public.players
  for each row execute function public.handle_host_disconnect();

-- Touch rooms.updated_at on any player change, so lobby clients only need to
-- subscribe to rooms (id=eq.CODE), which works reliably for UPDATE and DELETE.
create or replace function public.touch_room_updated_at()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.rooms set updated_at = now() where id = coalesce(new.room_id, old.room_id);
  return null;
end $$;

drop trigger if exists players_touch_room on public.players;
create trigger players_touch_room
  after insert or update or delete on public.players
  for each row execute function public.touch_room_updated_at();

-- Start a lobby atomically: host must be ready and at least 2 players must be
-- ready. Unready players are removed; ready players enter the game in color
-- order. Initializes game_state and flips the room to 'playing'.
create or replace function public.start_room(p_room_id text, p_host_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms%rowtype;
  v_ready int;
  v_host_ready boolean;
  v_tokens jsonb;
  v_players jsonb;
  v_first uuid;
  v_dice jsonb;
  v_state public.game_state%rowtype;
  v_deadline timestamptz := now() + interval '15 seconds';
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if v_room.host_id is distinct from p_host_id then raise exception 'not_host' using errcode = 'P0001'; end if;
  if v_room.status <> 'lobby' then raise exception 'room_not_lobby' using errcode = 'P0001'; end if;

  select count(*) filter (where is_ready),
         coalesce(bool_or(is_ready) filter (where id = p_host_id), false)
    into v_ready, v_host_ready
    from public.players where room_id = p_room_id;
  if not v_host_ready then raise exception 'host_not_ready' using errcode = 'P0001'; end if;
  if v_ready < 2 then raise exception 'not_enough_players' using errcode = 'P0001'; end if;

  delete from public.players where room_id = p_room_id and is_ready = false;

  update public.players p
     set turn_order = c.ord
    from (
      select id,
             row_number() over (
               order by case color
                 when 'Red' then 0 when 'Green' then 1 when 'Yellow' then 2 else 3 end
             ) - 1 as ord
        from public.players
       where room_id = p_room_id
    ) c
   where p.id = c.id and p.room_id = p_room_id;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color) order by turn_order), '[]'::jsonb),
         (array_agg(id order by turn_order))[1],
         coalesce(jsonb_object_agg(id::text, jsonb_build_array(-1, -1, -1, -1)), '{}'::jsonb)
    into v_players, v_first, v_tokens
    from public.players
   where room_id = p_room_id;

  v_dice := jsonb_build_object(
    'rolls', '[]'::jsonb,
    'extraRolls', 0,
    'sixStreak', 0,
    'lastRoll', null,
    'turnSnapshot', jsonb_build_object('tokens', v_tokens)
  );

  insert into public.game_state (room_id, current_turn, phase, dice, tokens, winner, turn_deadline, updated_at)
  values (p_room_id, v_first, 'roll', v_dice, v_tokens, null, v_deadline, now())
  on conflict (room_id) do update
    set current_turn = excluded.current_turn,
        phase = excluded.phase,
        dice = excluded.dice,
        tokens = excluded.tokens,
        winner = null,
        turn_deadline = excluded.turn_deadline,
        updated_at = now()
  returning * into v_state;

  update public.rooms set status = 'playing', updated_at = now() where id = p_room_id;

  return jsonb_build_object(
    'room_id', v_state.room_id,
    'current_turn', v_state.current_turn,
    'phase', v_state.phase,
    'dice', v_state.dice,
    'tokens', v_state.tokens,
    'winner', v_state.winner,
    'turn_deadline', v_state.turn_deadline,
    'updated_at', v_state.updated_at,
    'players', v_players
  );
end $$;

-- Rematch: only the host, only after a win. Disconnected/stale seats are
-- removed first; at least 2 connected players must remain. Resets game_state
-- for the remaining players in color order.
create or replace function public.restart_room(p_room_id text, p_host_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms%rowtype;
  v_state public.game_state%rowtype;
  v_connected int;
  v_tokens jsonb;
  v_players jsonb;
  v_first uuid;
  v_dice jsonb;
  v_now timestamptz := now();
  v_deadline timestamptz := v_now + interval '15 seconds';
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if v_room.host_id is distinct from p_host_id then raise exception 'not_host' using errcode = 'P0001'; end if;
  if v_room.status <> 'playing' then raise exception 'room_not_playing' using errcode = 'P0001'; end if;

  select * into v_state from public.game_state where room_id = p_room_id for update;
  if not found or v_state.winner is null then raise exception 'game_not_over' using errcode = 'P0001'; end if;

  delete from public.players p
   where p.room_id = p_room_id
     and not (p.is_connected = true and p.last_seen > v_now - interval '60 seconds');

  select count(*) into v_connected from public.players where room_id = p_room_id;
  if v_connected < 2 then raise exception 'not_enough_connected' using errcode = 'P0001'; end if;

  update public.players p
     set turn_order = c.ord
    from (
      select id,
             row_number() over (
               order by case color
                 when 'Red' then 0 when 'Green' then 1 when 'Yellow' then 2 else 3 end
             ) - 1 as ord
        from public.players
       where room_id = p_room_id
    ) c
   where p.id = c.id and p.room_id = p_room_id;

  select (array_agg(id order by turn_order))[1],
         coalesce(jsonb_object_agg(id::text, jsonb_build_array(-1, -1, -1, -1)), '{}'::jsonb),
         coalesce(jsonb_agg(to_jsonb(p) order by turn_order), '[]'::jsonb)
    into v_first, v_tokens, v_players
    from public.players p
   where p.room_id = p_room_id;

  v_dice := jsonb_build_object(
    'rolls', '[]'::jsonb,
    'extraRolls', 0,
    'sixStreak', 0,
    'lastRoll', null,
    'turnSnapshot', jsonb_build_object('tokens', v_tokens)
  );

  update public.game_state
     set current_turn = v_first,
         phase = 'roll',
         dice = v_dice,
         tokens = v_tokens,
         winner = null,
         turn_deadline = v_deadline
   where room_id = p_room_id
   returning * into v_state;

  update public.rooms set status = 'playing', updated_at = now() where id = p_room_id;

  return jsonb_build_object(
    'room_id', v_state.room_id,
    'current_turn', v_state.current_turn,
    'phase', v_state.phase,
    'dice', v_state.dice,
    'tokens', v_state.tokens,
    'winner', v_state.winner,
    'turn_deadline', v_state.turn_deadline,
    'updated_at', v_state.updated_at,
    'players', v_players
  );
end $$;

-- Row Level Security: permissive policies for the anonymous casual-game model.
alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.game_state enable row level security;

drop policy if exists "anon all rooms" on public.rooms;
create policy "anon all rooms" on public.rooms
  for all to anon using (true) with check (true);

drop policy if exists "anon all players" on public.players;
create policy "anon all players" on public.players
  for all to anon using (true) with check (true);

drop policy if exists "anon all game_state" on public.game_state;
create policy "anon all game_state" on public.game_state
  for all to anon using (true) with check (true);

grant usage on schema public to anon;
grant select, insert, update, delete on public.rooms, public.players, public.game_state to anon;
grant execute on function public.start_room(text, uuid) to anon;
grant execute on function public.restart_room(text, uuid) to anon;

-- Enable Realtime for the three tables (idempotent; safe if already enabled).
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['rooms', 'players', 'game_state'] loop
      if not exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
