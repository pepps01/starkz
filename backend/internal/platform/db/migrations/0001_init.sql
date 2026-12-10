-- Starz exchange — initial schema.
-- Money is integer kobo (BIGINT). No floating-point column ever holds a monetary value.

CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------------------
-- Identity & access
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
    name        TEXT PRIMARY KEY,
    description TEXT NOT NULL
);

CREATE TABLE permissions (
    name        TEXT PRIMARY KEY,
    description TEXT NOT NULL
);

CREATE TABLE role_permissions (
    role_name       TEXT NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
    permission_name TEXT NOT NULL REFERENCES permissions(name) ON DELETE CASCADE,
    PRIMARY KEY (role_name, permission_name)
);

CREATE TABLE users (
    id                UUID PRIMARY KEY,
    email             CITEXT NOT NULL UNIQUE,
    phone             TEXT UNIQUE,
    password_hash     TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
    email_verified_at TIMESTAMPTZ,
    phone_verified_at TIMESTAMPTZ,
    totp_secret_enc   BYTEA,            -- AES-GCM encrypted TOTP secret
    totp_enabled_at   TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_profiles (
    user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
    state        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_name  TEXT NOT NULL REFERENCES roles(name),
    granted_by UUID REFERENCES users(id),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, role_name)
);

CREATE TABLE user_sessions (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  BYTEA NOT NULL UNIQUE,   -- SHA-256 of the opaque bearer token
    ip          TEXT,
    user_agent  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ
);
CREATE INDEX user_sessions_user_idx ON user_sessions (user_id);

-- ---------------------------------------------------------------------------
-- Markets
-- ---------------------------------------------------------------------------
CREATE TABLE market_categories (
    id         TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
    name       TEXT NOT NULL UNIQUE,
    sort_order INT NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE markets (
    id                    UUID PRIMARY KEY,
    slug                  TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,80}$'),
    ticker                TEXT NOT NULL UNIQUE CHECK (ticker ~ '^[A-Z0-9-]{3,40}$'),
    question              TEXT NOT NULL,
    description           TEXT NOT NULL DEFAULT '',
    category_id           TEXT NOT NULL REFERENCES market_categories(id),
    status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN
                            ('draft', 'pending_approval', 'open', 'paused', 'closed',
                             'under_review', 'resolved_yes', 'resolved_no', 'cancelled')),
    opens_at              TIMESTAMPTZ NOT NULL,
    closes_at             TIMESTAMPTZ NOT NULL,
    resolves_by           TIMESTAMPTZ NOT NULL,
    settlement_value_kobo BIGINT NOT NULL DEFAULT 100000 CHECK (settlement_value_kobo > 0),
    tick_kobo             BIGINT NOT NULL DEFAULT 100 CHECK (tick_kobo > 0),
    fee_bps               INT NOT NULL DEFAULT 100 CHECK (fee_bps BETWEEN 0 AND 1000),
    max_position          INT NOT NULL DEFAULT 100000 CHECK (max_position > 0),
    last_price_kobo       BIGINT,
    created_by            UUID NOT NULL REFERENCES users(id),
    published_by          UUID REFERENCES users(id),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (closes_at > opens_at),
    CHECK (resolves_by >= closes_at),
    CHECK (settlement_value_kobo % tick_kobo = 0)
);
CREATE INDEX markets_status_idx ON markets (status);
CREATE INDEX markets_category_idx ON markets (category_id);

CREATE TABLE market_rules (
    market_id  UUID PRIMARY KEY REFERENCES markets(id) ON DELETE CASCADE,
    yes_rule   TEXT NOT NULL,
    no_rule    TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE market_sources (
    id         UUID PRIMARY KEY,
    market_id  UUID NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
    label      TEXT NOT NULL,
    url        TEXT NOT NULL CHECK (url ~ '^https://'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX market_sources_market_idx ON market_sources (market_id);

CREATE TABLE market_outcomes (
    market_id UUID NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
    outcome   TEXT NOT NULL CHECK (outcome IN ('yes', 'no')),
    label     TEXT NOT NULL,
    PRIMARY KEY (market_id, outcome)
);

-- Two-person resolution workflow. A proposal is approved by a different admin,
-- who is also not the market's creator.
CREATE TABLE market_resolutions (
    id            UUID PRIMARY KEY,
    market_id     UUID NOT NULL REFERENCES markets(id),
    outcome       TEXT NOT NULL CHECK (outcome IN ('yes', 'no')),
    evidence_url  TEXT,
    notes         TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
    proposed_by   UUID NOT NULL REFERENCES users(id),
    proposed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by    UUID REFERENCES users(id),
    decided_at    TIMESTAMPTZ,
    decision_note TEXT,
    CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
CREATE UNIQUE INDEX market_resolutions_one_open ON market_resolutions (market_id) WHERE status = 'proposed';
CREATE UNIQUE INDEX market_resolutions_one_approved ON market_resolutions (market_id) WHERE status = 'approved';

CREATE TABLE market_disputes (
    id          UUID PRIMARY KEY,
    market_id   UUID NOT NULL REFERENCES markets(id),
    user_id     UUID NOT NULL REFERENCES users(id),
    reason      TEXT NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 2000),
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed')),
    resolved_by UUID REFERENCES users(id),
    resolved_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A finalised result can never be silently changed.
CREATE FUNCTION markets_guard_final() RETURNS trigger AS $$
BEGIN
    IF OLD.status IN ('resolved_yes', 'resolved_no', 'cancelled') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'market % is finalised (%); status cannot change', OLD.id, OLD.status
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER markets_guard_final BEFORE UPDATE ON markets FOR EACH ROW EXECUTE FUNCTION markets_guard_final();

-- ---------------------------------------------------------------------------
-- Double-entry ledger (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE ledger_accounts (
    id             UUID PRIMARY KEY,
    code           TEXT NOT NULL UNIQUE,
    kind           TEXT NOT NULL CHECK (kind IN
                     ('user_available', 'user_reserved', 'market_escrow', 'fee_revenue', 'demo_issuance')),
    user_id        UUID REFERENCES users(id),
    market_id      UUID REFERENCES markets(id),
    allow_negative BOOLEAN NOT NULL DEFAULT false,
    balance_kobo   BIGINT NOT NULL DEFAULT 0,  -- cache of SUM(ledger_entries.amount_kobo); reconciled
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (allow_negative OR balance_kobo >= 0)
);
CREATE UNIQUE INDEX ledger_accounts_user_kind ON ledger_accounts (user_id, kind) WHERE user_id IS NOT NULL;

CREATE TABLE wallets (
    user_id              UUID PRIMARY KEY REFERENCES users(id),
    available_account_id UUID NOT NULL UNIQUE REFERENCES ledger_accounts(id),
    reserved_account_id  UUID NOT NULL UNIQUE REFERENCES ledger_accounts(id),
    mode                 TEXT NOT NULL DEFAULT 'virtual' CHECK (mode = 'virtual'), -- real money is not supported
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_transactions (
    id              UUID PRIMARY KEY,
    kind            TEXT NOT NULL,
    reference_type  TEXT,
    reference_id    UUID,
    idempotency_key TEXT UNIQUE,
    description     TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_transactions_ref_idx ON ledger_transactions (reference_type, reference_id);

CREATE TABLE ledger_entries (
    id             BIGSERIAL PRIMARY KEY,
    transaction_id UUID NOT NULL REFERENCES ledger_transactions(id),
    account_id     UUID NOT NULL REFERENCES ledger_accounts(id),
    amount_kobo    BIGINT NOT NULL CHECK (amount_kobo <> 0),  -- + credit to account, − debit
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_account_idx ON ledger_entries (account_id, id);
CREATE INDEX ledger_entries_txn_idx ON ledger_entries (transaction_id);

-- User-facing transaction records (wallet history), one per ledger movement that touches a user.
CREATE TABLE transactions (
    id                    UUID PRIMARY KEY,
    user_id               UUID NOT NULL REFERENCES users(id),
    ledger_transaction_id UUID NOT NULL REFERENCES ledger_transactions(id),
    kind                  TEXT NOT NULL,
    amount_kobo           BIGINT NOT NULL,      -- signed change to the user's available balance
    description           TEXT NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transactions_user_idx ON transactions (user_id, created_at DESC);

CREATE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Every ledger transaction must sum to zero (checked at commit).
CREATE FUNCTION ledger_txn_balanced() RETURNS trigger AS $$
DECLARE s BIGINT;
BEGIN
    SELECT COALESCE(SUM(amount_kobo), 0) INTO s FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
    IF s <> 0 THEN
        RAISE EXCEPTION 'ledger transaction % is unbalanced by % kobo', NEW.transaction_id, s
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_txn_balanced();

-- ---------------------------------------------------------------------------
-- Fees
-- ---------------------------------------------------------------------------
CREATE TABLE fees (
    id          UUID PRIMARY KEY,
    trade_id    UUID NOT NULL,
    order_id    UUID NOT NULL,
    user_id     UUID NOT NULL REFERENCES users(id),
    amount_kobo BIGINT NOT NULL CHECK (amount_kobo >= 0),
    bps         INT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Orders, trades, positions
-- ---------------------------------------------------------------------------
-- Every order is mapped onto a single YES order book:
--   buy YES @p  -> bid @p          sell YES @p -> ask @p
--   sell NO @q  -> bid @(S-q)      buy NO @q   -> ask @(S-q)
CREATE TABLE orders (
    id                UUID PRIMARY KEY,
    seq               BIGSERIAL NOT NULL UNIQUE,          -- time priority
    market_id         UUID NOT NULL REFERENCES markets(id),
    user_id           UUID NOT NULL REFERENCES users(id),
    client_order_id   TEXT NOT NULL CHECK (char_length(client_order_id) BETWEEN 8 AND 64),
    action            TEXT NOT NULL CHECK (action IN ('buy', 'sell')),
    outcome           TEXT NOT NULL CHECK (outcome IN ('yes', 'no')),
    order_type        TEXT NOT NULL CHECK (order_type IN ('limit', 'market')),
    limit_price_kobo  BIGINT NOT NULL,                    -- in the order's own outcome
    book_side         TEXT NOT NULL CHECK (book_side IN ('bid', 'ask')),
    book_price_kobo   BIGINT NOT NULL,                    -- YES-equivalent price
    quantity          INT NOT NULL CHECK (quantity > 0),
    filled_quantity   INT NOT NULL DEFAULT 0 CHECK (filled_quantity >= 0),
    reserved_kobo     BIGINT NOT NULL DEFAULT 0 CHECK (reserved_kobo >= 0),  -- remaining cash reservation
    status            TEXT NOT NULL CHECK (status IN ('open', 'partially_filled', 'filled', 'cancelled')),
    cancel_reason     TEXT,
    replaces_order_id UUID REFERENCES orders(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_order_id),
    CHECK (filled_quantity <= quantity)
);
CREATE INDEX orders_book_bids ON orders (market_id, book_price_kobo DESC, seq)
    WHERE book_side = 'bid' AND status IN ('open', 'partially_filled');
CREATE INDEX orders_book_asks ON orders (market_id, book_price_kobo ASC, seq)
    WHERE book_side = 'ask' AND status IN ('open', 'partially_filled');
CREATE INDEX orders_user_idx ON orders (user_id, created_at DESC);

CREATE TABLE trades (
    id             UUID PRIMARY KEY,
    seq            BIGSERIAL NOT NULL UNIQUE,
    market_id      UUID NOT NULL REFERENCES markets(id),
    kind           TEXT NOT NULL CHECK (kind IN ('mint', 'burn', 'transfer_yes', 'transfer_no')),
    yes_price_kobo BIGINT NOT NULL,
    quantity       INT NOT NULL CHECK (quantity > 0),
    bid_order_id   UUID NOT NULL REFERENCES orders(id),
    ask_order_id   UUID NOT NULL REFERENCES orders(id),
    taker_order_id UUID NOT NULL REFERENCES orders(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (bid_order_id <> ask_order_id)
);
CREATE INDEX trades_market_idx ON trades (market_id, seq DESC);

CREATE TABLE order_fills (
    id          UUID PRIMARY KEY,
    order_id    UUID NOT NULL REFERENCES orders(id),
    trade_id    UUID NOT NULL REFERENCES trades(id),
    user_id     UUID NOT NULL REFERENCES users(id),
    market_id   UUID NOT NULL REFERENCES markets(id),
    action      TEXT NOT NULL,
    outcome     TEXT NOT NULL,
    price_kobo  BIGINT NOT NULL,   -- in the order's own outcome
    quantity    INT NOT NULL CHECK (quantity > 0),
    fee_kobo    BIGINT NOT NULL CHECK (fee_kobo >= 0),
    is_taker    BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_fills_user_idx ON order_fills (user_id, created_at DESC);

CREATE TABLE positions (
    user_id           UUID NOT NULL REFERENCES users(id),
    market_id         UUID NOT NULL REFERENCES markets(id),
    yes_qty           INT NOT NULL DEFAULT 0 CHECK (yes_qty >= 0),
    no_qty            INT NOT NULL DEFAULT 0 CHECK (no_qty >= 0),
    yes_reserved      INT NOT NULL DEFAULT 0 CHECK (yes_reserved >= 0),
    no_reserved       INT NOT NULL DEFAULT 0 CHECK (no_reserved >= 0),
    yes_cost_kobo     BIGINT NOT NULL DEFAULT 0 CHECK (yes_cost_kobo >= 0),
    no_cost_kobo      BIGINT NOT NULL DEFAULT 0 CHECK (no_cost_kobo >= 0),
    realized_pnl_kobo BIGINT NOT NULL DEFAULT 0,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, market_id),
    CHECK (yes_reserved <= yes_qty),   -- cannot oversell
    CHECK (no_reserved <= no_qty)
);
CREATE INDEX positions_market_idx ON positions (market_id);

-- ---------------------------------------------------------------------------
-- Settlement, notifications, risk, audit
-- ---------------------------------------------------------------------------
CREATE TABLE settlements (
    id                UUID PRIMARY KEY,
    market_id         UUID NOT NULL UNIQUE REFERENCES markets(id),
    resolution_id     UUID NOT NULL REFERENCES market_resolutions(id),
    outcome           TEXT NOT NULL CHECK (outcome IN ('yes', 'no')),
    winning_contracts BIGINT NOT NULL,
    total_paid_kobo   BIGINT NOT NULL,
    settled_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id),
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    data       JSONB NOT NULL DEFAULT '{}',
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE risk_alerts (
    id          UUID PRIMARY KEY,
    kind        TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
    user_id     UUID REFERENCES users(id),
    market_id   UUID REFERENCES markets(id),
    details     JSONB NOT NULL DEFAULT '{}',
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    reviewed_by UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX risk_alerts_status_idx ON risk_alerts (status, created_at DESC);

CREATE TABLE audit_logs (
    id          BIGSERIAL PRIMARY KEY,
    actor_id    UUID REFERENCES users(id),
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    details     JSONB NOT NULL DEFAULT '{}',
    ip          TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------------
-- Seed data
-- ---------------------------------------------------------------------------
INSERT INTO roles (name, description) VALUES
    ('trader', 'Can trade with virtual credits'),
    ('market_admin', 'Creates, edits, publishes and pauses markets'),
    ('resolver', 'Proposes and approves market resolutions (two-person rule)'),
    ('risk_officer', 'Reviews risk alerts, users and transactions'),
    ('superadmin', 'All permissions, grants roles');

INSERT INTO permissions (name, description) VALUES
    ('trade', 'Place and cancel orders'),
    ('markets.manage', 'Create, edit, publish, pause, close and cancel markets'),
    ('categories.manage', 'Create market categories'),
    ('markets.resolve', 'Propose and approve market resolutions'),
    ('risk.view', 'View users, transactions, risk alerts and analytics'),
    ('audit.view', 'View the audit log'),
    ('roles.manage', 'Grant and revoke roles');

INSERT INTO role_permissions (role_name, permission_name) VALUES
    ('trader', 'trade'),
    ('market_admin', 'markets.manage'), ('market_admin', 'categories.manage'),
    ('resolver', 'markets.resolve'),
    ('risk_officer', 'risk.view'), ('risk_officer', 'audit.view'),
    ('superadmin', 'trade'), ('superadmin', 'markets.manage'), ('superadmin', 'categories.manage'),
    ('superadmin', 'markets.resolve'), ('superadmin', 'risk.view'), ('superadmin', 'audit.view'),
    ('superadmin', 'roles.manage');

INSERT INTO market_categories (id, name, sort_order) VALUES
    ('politics', 'Politics & Governance', 10),
    ('economics', 'Economics & Finance', 20),
    ('sports', 'Sports', 30),
    ('entertainment', 'Entertainment', 40),
    ('technology', 'Technology', 50),
    ('business', 'Business', 60),
    ('crypto', 'Crypto & Digital Assets', 70),
    ('global', 'Global Events', 80);

-- System ledger accounts.
INSERT INTO ledger_accounts (id, code, kind, allow_negative) VALUES
    ('00000000-0000-0000-0000-000000000001', 'system:demo_issuance', 'demo_issuance', true),
    ('00000000-0000-0000-0000-000000000002', 'system:fee_revenue', 'fee_revenue', false);
