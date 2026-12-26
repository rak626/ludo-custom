# Ludo Custom

A 2–4 player Ludo web game with local hot-seat play and room-based online multiplayer, built with vanilla HTML/CSS/JS + Vite and Supabase (Postgres + Realtime).

- Game rules and product spec: [`plan/ludo-game.md`](plan/ludo-game.md)
- Implementation plan: [`plan/ludo-implementation.md`](plan/ludo-implementation.md)

## Requirements

- Node.js 20+ (developed on Node 24)
- A free [Supabase](https://supabase.com) project for online mode (local hot-seat works without one)

## Local setup

```bash
npm install
cp .env.example .env
```

Fill in `.env` with your Supabase project credentials (Project Settings → API):

```dotenv
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

Start the dev server:

```bash
npm run dev
```

## Supabase setup

1. Create a Supabase project.
2. Open **SQL Editor** and run the contents of [`supabase/schema.sql`](supabase/schema.sql). Re-run the file whenever it changes.
3. Ensure `.env` has the project URL and anon key. Without them, the app disables online mode and only local play is available.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run Vitest unit tests once |
| `npm run test:watch` | Run Vitest in watch mode |

## Project layout

```
index.html              # app shell
src/
  main.js               # app entry + screen navigation
  style.css             # styles
  engine/               # pure rules: constants, board, dice, rules, turn
  render/               # canvas board + token drawing/animation helpers
  modes/local.js        # local hot-seat mode adapter
  ui/                   # home/setup screens + game HUD controller
  supabase.js           # Supabase client (used from Phase 3 onward)
tests/                  # Vitest engine tests (dice, rules, turn)
supabase/schema.sql     # database tables + RLS policies
plan/                   # game spec + implementation plan
```

Current status: **local hot-seat mode (2–4 players) is playable**. Online rooms
are planned in Phases 3–4 of the implementation plan.

## Deploy to Vercel

The app is a static Vite site, so no backend is required beyond Supabase.

1. Import the repository into Vercel.
2. Framework preset: **Vite** (build command `npm run build`, output directory `dist`).
3. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the target environment.
4. Deploy and verify online mode from a Vercel preview URL.
