// Package integration exercises the exchange end-to-end against PostgreSQL.
//
// Requires a database (default: the docker-compose Postgres on :5433, database
// starz_test). Override with TEST_DATABASE_URL. Tests are skipped if it is unreachable.
package integration

import (
	"context"
	"fmt"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/markets"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

const S = 100_000 // ₦1,000 settlement value in kobo

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	auth *auth.Service
	mk   *markets.Service
	ex   *exchange.Service
}

var secret = [32]byte{1, 2, 3}

func setup(t *testing.T) *env {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://starz:starz_dev_password@localhost:5433/starz_test?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("test database unavailable: %v", err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	ex := exchange.NewService(pool)
	ex.LargeOrderAlertKobo = 0
	return &env{t: t, ctx: ctx, pool: pool, auth: auth.NewService(pool, time.Hour, secret, 25_000_000), mk: markets.NewService(pool), ex: ex}
}

var seq atomic.Int64

func (e *env) user(name string, roles ...string) uuid.UUID {
	e.t.Helper()
	n := seq.Add(1)
	sess, err := e.auth.Register(e.ctx, auth.RegisterInput{
		Email: fmt.Sprintf("%s%d@test.starz", name, n), Password: "correct-horse-battery", DisplayName: name,
	}, auth.ClientInfo{IP: "test"})
	if err != nil {
		e.t.Fatal(err)
	}
	for _, r := range roles {
		if err := auth.GrantRole(e.ctx, e.pool, nil, sess.User.ID, r); err != nil {
			e.t.Fatal(err)
		}
	}
	return sess.User.ID
}

// market creates an open market owned by creator.
func (e *env) market(creator uuid.UUID, opts ...func(*markets.MarketInput)) uuid.UUID {
	e.t.Helper()
	n := seq.Add(1)
	in := markets.MarketInput{
		Slug: fmt.Sprintf("test-market-%d", n), Ticker: fmt.Sprintf("TEST-%d", n), CategoryID: "economics",
		Question: "Will the test event happen?", YesRule: "The test event happens.", NoRule: "The test event does not happen.",
		Sources: []markets.Source{{Label: "Test source", URL: "https://example.org"}},
		OpensAt: time.Now().Add(-time.Hour), ClosesAt: time.Now().Add(24 * time.Hour), ResolvesBy: time.Now().Add(48 * time.Hour),
	}
	for _, o := range opts {
		o(&in)
	}
	id, err := e.mk.Create(e.ctx, creator, in, "test")
	if err != nil {
		e.t.Fatal(err)
	}
	for _, action := range []string{"submit", "publish"} {
		if _, err := e.mk.Transition(e.ctx, creator, id, action, "test"); err != nil {
			e.t.Fatal(err)
		}
	}
	return id
}

func (e *env) place(user, market uuid.UUID, action, outcome string, priceNaira int64, qty int) exchange.PlaceOrderResult {
	e.t.Helper()
	res, err := e.tryPlace(user, market, action, outcome, priceNaira, qty, "limit")
	if err != nil {
		e.t.Fatalf("place %s %s %d @%d: %v", action, outcome, qty, priceNaira, err)
	}
	return res
}

func (e *env) tryPlace(user, market uuid.UUID, action, outcome string, priceNaira int64, qty int, typ string) (exchange.PlaceOrderResult, error) {
	return e.ex.PlaceOrder(e.ctx, user, market, exchange.PlaceOrderInput{
		ClientOrderID: uuid.NewString(), Action: action, Outcome: outcome, Type: typ, PriceKobo: priceNaira * 100, Quantity: qty,
	})
}

func (e *env) balances(user uuid.UUID) ledger.Balances {
	e.t.Helper()
	b, err := ledger.GetBalances(e.ctx, e.pool, user)
	if err != nil {
		e.t.Fatal(err)
	}
	return b
}

type pos struct{ yes, no, yesRes, noRes int }

func (e *env) position(user, market uuid.UUID) pos {
	e.t.Helper()
	var p pos
	err := e.pool.QueryRow(e.ctx, `SELECT yes_qty, no_qty, yes_reserved, no_reserved FROM positions WHERE user_id=$1 AND market_id=$2`, user, market).
		Scan(&p.yes, &p.no, &p.yesRes, &p.noRes)
	if err != nil {
		return pos{}
	}
	return p
}

func (e *env) escrow(market uuid.UUID) int64 {
	var b int64
	_ = e.pool.QueryRow(e.ctx, `SELECT balance_kobo FROM ledger_accounts WHERE market_id=$1 AND kind='market_escrow'`, market).Scan(&b)
	return b
}

func (e *env) feeRevenue() int64 {
	var b int64
	_ = e.pool.QueryRow(e.ctx, `SELECT balance_kobo FROM ledger_accounts WHERE id=$1`, ledger.FeeRevenueAccount).Scan(&b)
	return b
}

// reconcile fails the test if any ledger invariant is broken.
func (e *env) reconcile() {
	e.t.Helper()
	r, err := ledger.Reconcile(e.ctx, e.pool)
	if err != nil {
		e.t.Fatal(err)
	}
	if !r.OK {
		e.t.Fatalf("reconciliation failed: %+v", r)
	}
}

func wantCode(t *testing.T, err error, code string) {
	t.Helper()
	if !apperr.Is(err, code) {
		t.Fatalf("want error %q, got %v", code, err)
	}
}

func eq[T comparable](t *testing.T, what string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}

const grant = 25_000_000 // ₦250,000 in kobo
