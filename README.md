# Starz — Nigerian prediction market exchange (prototype)

Demo mode only: every balance is virtual credits with no cash value. No real-money deposits, trading or
withdrawals until the regulatory approvals are confirmed.

UI follows design direction **B — "Clean Ledger"**. The brand colours are Pantone 186 C red `#C8102E` and
Cool Gray 11 C `#53565A`. Red is used only for the brand and primary actions: YES is blue `#1F5FD1` and NO is
graphite `#3A3D41`.

| App | Stack | Run |
| --- | --- | --- |
| `backend/` | Go 1.27, Gin, PostgreSQL 17 (pgx). Double-entry ledger and CLOB matching engine | see below → http://localhost:8080 (details in `backend/README.md`) |
| `frontend/` | Next.js 16 (App Router, Cache Components), React 19, Tailwind v4, TradingView Lightweight Charts | `npm run dev` → http://localhost:3000 |
| `mobile/` | Expo SDK 58, Expo Router, React Native 0.88, react-native-svg, expo-secure-store | `npx expo start` (Expo Go / dev build) |

## Run everything locally

```bash
# 1. Exchange API
cd backend
docker compose up -d                 # PostgreSQL on :5433 (set STARZ_PG_PORT=5434 etc. if that port is taken,
                                     #   and point DATABASE_URL at the same port)
go run ./cmd/starz seed              # migrates, adds 8 sample markets with sample trades and order books
go run ./cmd/starz serve             # http://localhost:8080

# 2. Web
cd frontend && npm install && npm run dev        # http://localhost:3000

# 3. Mobile
cd mobile && npm install && npx expo start
```

- The web app reads `NEXT_PUBLIC_STARZ_API_URL` (default `http://localhost:8080/api/v1`; see
  `frontend/.env.example`). The browser calls the API directly, so the site's origin must be in the backend's
  `STARZ_ALLOWED_ORIGINS` (default `http://localhost:3000,http://localhost:8081`). If you run Next on another
  port, add it there.
- The mobile app reads `EXPO_PUBLIC_STARZ_API_URL`. Without it, it calls port 8080 on the computer running the
  Expo dev server, so a phone on the same Wi-Fi works with no setup.

## What works

- **Accounts.** Sign up (₦250,000 of virtual credits), log in, log out, and two-factor authentication with any
  authenticator app (set up, log in with a code, turn off). Sessions are bearer tokens: `localStorage` on the
  web, the iOS Keychain / Android Keystore on mobile.
- **Live market data.** Market list with search, categories and sorting; market detail with YES/NO
  probability, hourly price chart from real trades, order book ladders, resolution rules and sources. Clients
  poll the API (market and book every 5 s, lists every 15 s) because the backend has no push feed yet.
- **Trading.** Buy or sell YES or NO with limit or market orders. The ticket previews cost, fee and payout with
  the same integer-kobo maths as the engine (`src/lib/pricing.ts`), then places the order with an idempotency
  key and reports fills, resting quantity or cancellation. Open orders can be cancelled from the market page or
  Portfolio.
- **Portfolio.** Available and reserved balance, open positions with average price, mark, value and
  unrealised P&L, realised P&L, settled markets, open orders and recent fills.
- **Wallet.** Balances and the full transaction history from the ledger. Deposits and withdrawals are
  deliberately absent.
- **Notifications.** Order fills, cancellations and settlements, with an unread badge on mobile and
  "mark all as read".
- **Appearance.** Lato type throughout. Light and dark themes in both apps: a header toggle and an
  Account → Appearance setting (System, Light, Dark) on the web, and Account → Appearance on mobile.
- **API reference** at `/developers` on the web app, linked from the footer (`frontend/src/lib/api-reference.ts`
  holds the content — update it when routes change).
- **Exchange backend.** Matching engine, ledger, settlement with two-person approval, disputes, admin API and
  automatic closing of markets at their close time. See `backend/README.md`.

## Not built yet

- **Admin UI.** Market creation, publishing, resolution, disputes, risk alerts and reconciliation exist only as
  admin API endpoints (`/api/v1/admin/...`); there is no admin screen in either app.
- **Real-time push.** No WebSockets yet; the apps poll.
- **Email/phone verification and password reset.** There is no sending provider yet.
- **Shared code is duplicated.** `frontend/src/lib/{api-types,api-client,markets,money,pricing,dates,use-poll}.ts`
  are copied into `mobile/src/lib/`. Keep them in sync until they move into a shared package.
- **App icon and splash image** on mobile are still the Expo defaults.
- See also "Not built yet" in `backend/README.md`, including the regulatory work that must happen before any
  real money is involved.

## Windows note

The `frontend` npm scripts call `node node_modules/next/dist/bin/next …` directly rather than the `next`
command. On this machine, launching Next through npm's `next.cmd` shim loaded React twice, which broke
prerendering (`Cannot read properties of null (reading 'useContext')` on `/_global-error`).
