create table if not exists rooms (
  id text primary key,
  status text default 'lobby',
  max_players int default 4,
  host_id uuid,
  created_at timestamptz default now()
);
create table if not exists players (
  id uuid primary key default gen_random_uuid(),
  room_id text references rooms(id) on delete cascade,
  name text not null,
  color text not null,
  turn_order int,
  is_ready boolean default false,
  last_seen timestamptz default now(),
  is_connected boolean default true
);
create table if not exists game_state (
  room_id text primary key references rooms(id) on delete cascade,
  current_turn uuid,
  phase text default 'roll',
  dice jsonb default '[]'::jsonb,
  tokens jsonb default '{}'::jsonb,
  winner uuid,
  updated_at timestamptz default now()
);
alter table rooms enable row level security;
alter table players enable row level security;
alter table game_state enable row level security;
create policy "anon all rooms" on rooms for all to anon using (true) with check (true);
create policy "anon all players" on players for all to anon using (true) with check (true);
create policy "anon all game_state" on game_state for all to anon using (true) with check (true);
