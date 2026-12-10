# Starz exchange API (Go)

A modular-monolith exchange for binary YES/NO event contracts. **It runs on virtual credits only**:
the wallet schema allows only `mode = 'virtual'`, and there are no deposit or withdrawal endpoints.

## Run locally

```bash
docker compose up -d                                  # PostgreSQL 17 on localhost:5433 (STARZ_PG_PORT=… to change)
go run ./cmd/starz migrate
go run ./cmd/starz create-user -email ops@starz.local -password '<min 10 chars>' -name "Ops" -roles superadmin
go run ./cmd/starz create-user -email r2@starz.local  -password '<min 10 chars>' -name "Resolver 2" -roles resolver
go run ./cmd/starz seed                               # 8 sample markets + sample trades and order books (refuses when STARZ_ENV=production)
go run ./cmd/starz serve                              # http://localhost:8080
```

| Env var | Default |
| --- | --- |
| `DATABASE_URL` | `postgres://starz:starz_dev_password@localhost:5433/starz?sslmode=disable` |
| `STARZ_ADDR` | `:8080` |
| `STARZ_SECRET_KEY` | dev fallback; **required** when `STARZ_ENV=production` (encrypts 2FA secrets) |
| `STARZ_ALLOWED_ORIGINS` | `http://localhost:3000,http://localhost:8081` |
| `STARZ_DEMO_GRANT_NAIRA` | `250000` |

`seed` also creates two "liquidity" accounts (`liquidity-a@starz.local`, `liquidity-b@starz.local`, random
passwords) that trade with each other through the real matching engine. That gives each sample market 30 days of
price history and a resting order book, so the apps have something to show. Every trade posts to the ledger and
reconciles. The one shortcut is that seeded trades are back-dated (`trades.created_at`) to spread the history
out. It is idempotent: history is only added to markets with no trades, and books only to markets with no resting
orders.

### Tests

```bash
docker exec starz-postgres psql -U starz -c "create database starz_test"   # once
go test ./...    # unit tests, plus integration tests against starz_test (skipped if the DB is unreachable)
```

The integration tests rebuild the `starz_test` schema for every test. Each test ends with a full ledger
reconciliation. They cover:
- the spec example;
- partial fills, cancellation, price improvement, and price-time priority;
- all four trade kinds;
- overselling and spending reserved funds;
- idempotency, including concurrent duplicate requests;
- self-trade prevention, market (IOC) orders, position limits, and order replacement;
- 200 concurrent orders;
- two-person settlement, finality, disputes and cancellation;
- append-only enforcement;
- HTTP authentication, permissions, and two-factor authentication.

## Architecture

```
cmd/starz            entrypoint: serve | migrate | create-user | seed
internal/platform    config, db (pool, embedded migrations, retrying tx), apperr
internal/auth        Argon2id passwords, opaque sessions (SHA-256 at rest), TOTP 2FA (AES-GCM at rest), RBAC
internal/ledger      append-only double-entry ledger, wallets, reconciliation
internal/markets     categories, market definitions, lifecycle, public read model (book, trades, history)
internal/exchange    order entry, matching engine, positions, settlement, disputes
internal/admin       admin read models (users, risk alerts, audit log, analytics, settlements)
internal/audit       append-only audit trail
internal/api         Gin HTTP layer, rate limiting, auth middleware
```

Each domain owns its tables and talks to other domains through Go functions, so domains can later be
extracted into separate services. Every write that touches money runs in one PostgreSQL transaction.

### Money

- All amounts are integer **kobo** (`BIGINT`), never floating point.
- Prices are whole naira in the API's `priceKobo` (₦1 tick). The settlement value S is ₦1,000, configurable
  per market.
- Every movement is a ledger transaction whose entries sum to zero. This is checked in Go, and again by a
  deferred trigger at commit.
- `ledger_entries`, `ledger_transactions` and `audit_logs` reject `UPDATE` and `DELETE`.
- Account balances are a cache of the ledger. A `CHECK` constraint stops user balances going negative.
- Each user has two accounts: **available** and **reserved**. Placing an order moves funds from available to
  reserved, so reserved funds can't be spent twice.
- `GET /api/v1/admin/reconciliation` checks four things:
  - each cached balance equals the sum of its ledger entries;
  - the ledger nets to zero;
  - each user's reserved balance equals the sum of their open orders' reservations;
  - each market's escrow equals S × outstanding YES/NO pairs.

### Matching engine

There is one YES order book per market, and every order is mapped onto it:

| Order | Book side | Book price |
| --- | --- | --- |
| buy YES @ p | bid | p |
| sell NO @ q | bid | S − q |
| sell YES @ p | ask | p |
| buy NO @ q | ask | S − q |

A bid and an ask that cross produce one of four trade kinds:

| Bid | Ask | Kind | Effect |
| --- | --- | --- | --- |
| buy YES | sell YES | `transfer_yes` | YES contracts move from seller to buyer |
| buy YES | buy NO | `mint` | a new YES/NO pair is created; S enters escrow |
| sell NO | sell YES | `burn` | a pair is destroyed; S leaves escrow |
| sell NO | buy NO | `transfer_no` | NO contracts move from seller to buyer |

Cash rules:
- Buyers pay their outcome price into the market escrow.
- Sellers are paid their outcome price out of escrow.
- So escrow always equals S × outstanding pairs. Starz never takes the other side of a trade, and there is
  no automated market maker.

Matching rules:
- **Priority:** best price first, then earliest arrival. Trades execute at the resting (maker) order's
  price, and any better price for the incoming order is released back to it.
- **Atomicity:** an order is placed in one transaction that locks the market row (`SELECT … FOR UPDATE`).
  Reservation, matching, fills, positions, ledger postings and fees all commit together or not at all.
  Concurrent orders on the same market are serialised. Deadlocks between different markets are retried
  automatically.
- **Reservations:** a buy order reserves `limit × qty + fee + 1 kobo per contract`. The extra kobo covers
  fee rounding across partial fills. A sell order reserves the contracts themselves, and
  `CHECK (reserved <= held)` makes overselling impossible.
- **Idempotency:** `clientOrderId` (or the `Idempotency-Key` header) is unique per user. A repeated request
  returns the original order, with HTTP 200 and `"duplicate": true`. The check runs under the market lock.
- **Market orders** are immediate-or-cancel: any unfilled remainder is cancelled straight away.
- **Self-trade prevention:** an incoming order never matches the same user's resting order. The resting
  order is cancelled instead, and a `self_trade_prevented` risk alert is raised.
- **Fees** are `fee_bps` (default 100 = 1%) of each party's outcome notional, rounded up to the next kobo.
  Buyers pay them from their reservation; sellers have them deducted from proceeds. They are credited to
  `system:fee_revenue`.

### Market lifecycle and settlement

`draft → pending_approval → open ⇄ paused → closed → under_review → resolved_yes | resolved_no`, or
`cancelled`.

- Closing trading, or proposing a resolution, cancels every resting order and releases its reservation.
- `serve` closes trading automatically on open or paused markets whose `closes_at` has passed (checked every
  30 seconds; the audit entry has no actor and `"via": "scheduler"`).
- A proposal must be approved by a different user who is **neither the proposer nor the market's creator**.
  This is enforced in code, and the database also blocks approval by the proposer.
- Any open dispute blocks approval. Upholding a dispute rejects the proposal.
- Settlement pays S per winning contract out of escrow, zeroes all positions, records realised P&L, and
  asserts that escrow ends at exactly zero.
- A trigger forbids changing the status of a finalised market, even through direct SQL.
- A market can be cancelled only if it has had no trades. How to refund a void market that has positions
  is an open policy question (see below).

## API (`/api/v1`, JSON, `Authorization: Bearer <token>`)

**Public:**
- `POST /auth/register`, `POST /auth/login`
- `GET /categories`, `GET /markets?category=&q=`
- `GET /markets/:slug`, plus `/orderbook`, `/trades` and `/history`

**Signed in:**
- Session and two-factor: `POST /auth/logout`, `GET /me`, `POST /me/2fa/{setup,enable,disable}`
- Wallet: `GET /me/wallet`, `GET /me/wallet/transactions`
- Trading history: `GET /me/{orders,fills,positions,notifications}`, `POST /me/notifications/read`
- Orders: `POST /markets/:slug/orders`, `POST /orders/:id/replace`, `DELETE /orders/:id`
- Disputes: `POST /markets/:slug/disputes`

**Admin (permission in brackets):**
- **[markets.manage]**
  - `GET/POST /admin/markets`, `PUT /admin/markets/:id`
  - `POST /admin/markets/:id/{submit,publish,reject,pause,resume,close,cancel}`
- **[categories.manage]** `POST /admin/categories`
- **[markets.resolve]**
  - `POST /admin/markets/:id/resolution`, plus `/resolution/approve` and `/resolution/reject`
  - `GET /admin/disputes`, `POST /admin/disputes/:id/review`
- **[risk.view]**
  - `GET /admin/users`, `POST /admin/users/:id/status`
  - `GET /admin/risk-alerts`, `POST /admin/risk-alerts/:id/review`
  - `GET /admin/ledger/transactions`, `/admin/settlements`, `/admin/analytics`, `/admin/reconciliation`
- **[audit.view]** `GET /admin/audit-logs`
- **[roles.manage]** `POST /admin/users/:id/roles`

Errors look like `{"error":{"code":"insufficient_funds","message":"…"}}`.

## Not built yet (outstanding)

- **WebSockets, Redis, RabbitMQ (Phase 8):**
  - Clients poll the REST API for now; there are no real-time streams.
  - The rate limiter is in-memory, so it works for a single instance only.
  - Notifications are written to the database but not pushed.
- **Email and phone verification:** the columns exist, but there is no sending provider or verification
  flow yet.
- **Void-market refunds** for markets that already have positions. This is a policy decision.
- **Wash-trading detection:** only same-account self-trades are prevented and flagged. Cross-account
  collusion analysis is not implemented.
- **Throughput:** the matching engine is database-serialised per market. That is correct and simple, but
  limited to tens to hundreds of orders per second per market. An in-memory engine with a write-ahead log is
  the scale-up path.
- **Regulatory gating:** the regulatory assessment (ISA 2025, SEC, gaming law, AML/CFT, NDPA 2023) has not
  been written. The system must stay in virtual-credit mode until approvals are confirmed.
