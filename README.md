# Dishbook

Dishbook is a web app for logging restaurants and dishes with photos, 1 to 5 ratings, notes, and who ate each dish. It runs on React, TypeScript, Vite, Cloudflare Pages Functions, and Cloudflare D1.

## What it does

- **Shared passcode login.** Protects the log with a shared passcode stored in `FAMILY_PASSCODE`, backed by cookie sessions and per-IP rate limiting.
- **Dish and photo logging.** Records dishes with optional 1 to 5 ratings, tasting notes, who ate each dish, and compressed photos up to 700 KB stored in Cloudflare D1.
- **Regional browsing and drive-time filters.** Groups restaurants by region, searches by name or dish, sorts by recent visit or rating, and filters by drive time at 10, 20, or 30 minutes or a custom value using browser geolocation.
- **Nearby restaurant lookup.** Finds nearby places with OpenStreetMap by default, or with the Google Places API when `GOOGLE_PLACES_API_KEY` is configured.
- **Installable web app.** Includes a web app manifest for home screen installation and a quick-log shortcut at `/?quicklog=1`.

## Local setup

1. Install dependencies.

```bash
npm install
```

2. Copy `.dev.vars.example` to `.dev.vars` and set `FAMILY_PASSCODE`. You can also set `APP_ORIGIN` and `GOOGLE_PLACES_API_KEY` if needed.

```bash
cp .dev.vars.example .dev.vars
```

3. Apply the local Cloudflare D1 migrations.

```bash
npm run db:migrate:local
```

4. Start the local API server on port 8788.

```bash
npm run api
```

5. Start the Vite dev server in a second terminal. Vite proxies `/api` requests to `http://127.0.0.1:8788`.

```bash
npm run dev
```

## Scripts

```bash
npm run dev                 # Start the Vite dev server
npm run api                 # Start Cloudflare Pages Functions on port 8788
npm run db:migrate:local    # Apply D1 migrations locally
npm run db:migrate:remote   # Apply D1 migrations to the remote D1 database
npm run build               # Build the frontend into dist/
npm run deploy              # Build and deploy to Cloudflare Pages
npm run test                # Run unit, API, and standards Vitest suites
npm run test:app            # Run unit and API Vitest suites only
npm run typecheck           # Run TypeScript checks for app, functions, and tests
npm run lint                # Run ESLint across the repository
npm run seed:notes          # Run the Apple Notes import helper in scripts/seed-notes.mjs
```

## Project layout

- `src/` holds the React app, domain logic, shared UI components, styles, and Vitest unit and standards suites.
- `functions/api/` holds Cloudflare Pages Functions for authentication, restaurants, dishes, photos, and nearby place lookup.
- `migrations/` holds the Cloudflare D1 SQL migrations.
- `scripts/` holds build, bundle-budget, landing prerender, and Apple Notes import scripts.
