package seed

import (
	"context"
	"errors"
	"fmt"
	"hash/fnv"
	"math/rand/v2"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/exchange"
)

// Target last-traded YES prices (whole naira) for the sample markets.
var samplePrices = map[string]int64{
	"cbn-mpr-cut-mar-2027":        650,
	"super-eagles-afcon-2027-qf":  720,
	"ngn-usd-above-1600-dec-2026": 410,
	"inflation-below-20-jan-2027": 280,
	"btc-above-150k-jun-2027":     330,
	"nigerian-grammy-2027":        610,
	"dangote-650k-bpd-jun-2027":   540,
	"ncc-5g-25m-q1-2027":          220,
}

const (
	liquidityGrantKobo = 50_000_000 * 100 // ₦50M of virtual credits per liquidity account
	historyPoints      = 60               // one trade every 12 hours for 30 days
)

// Liquidity gives each sample market a SAMPLE trade history and a resting order book,
// so the apps have prices to show. Two dedicated "liquidity" accounts trade with each
// other through the real matching engine, so every trade, fee and reservation is
// posted to the ledger and reconciles like any other order.
//
// History is added only to markets with no trades, and the book only to markets with no
// resting orders, so it is safe to run repeatedly.
// The only shortcut: seeded trades are back-dated (trades.created_at) to spread the
// price history over the last 30 days. Ledger rows keep their real timestamps.
func Liquidity(ctx context.Context, pool *pgxpool.Pool, secretKey [32]byte) (int, error) {
	svc := auth.NewService(pool, time.Hour, secretKey, liquidityGrantKobo)
	a, err := liquidityUser(ctx, pool, svc, "liquidity-a@starz.local", "Liquidity A (sample)")
	if err != nil {
		return 0, err
	}
	b, err := liquidityUser(ctx, pool, svc, "liquidity-b@starz.local", "Liquidity B (sample)")
	if err != nil {
		return 0, err
	}
	ex := exchange.NewService(pool)
	seeded := 0
	for slug, target := range samplePrices {
		var id uuid.UUID
		var settlement int64
		var hasTrades, hasOrders bool
		err := pool.QueryRow(ctx, `SELECT id, settlement_value_kobo,
			EXISTS(SELECT 1 FROM trades t WHERE t.market_id = m.id),
			EXISTS(SELECT 1 FROM orders o WHERE o.market_id = m.id AND o.status IN ('open','partially_filled'))
			FROM markets m WHERE slug=$1 AND status='open'`, slug).Scan(&id, &settlement, &hasTrades, &hasOrders)
		if errors.Is(err, pgx.ErrNoRows) || (hasTrades && hasOrders) {
			continue
		}
		if err != nil {
			return seeded, err
		}
		if err := seedMarket(ctx, pool, ex, a, b, id, slug, target, settlement/100, !hasTrades, !hasOrders); err != nil {
			return seeded, fmt.Errorf("seed liquidity for %s: %w", slug, err)
		}
		seeded++
	}
	return seeded, nil
}

func seedMarket(ctx context.Context, pool *pgxpool.Pool, ex *exchange.Service, a, b, marketID uuid.UUID, slug string,
	target, settleNaira int64, withHistory, withBook bool) error {
	h := fnv.New64a()
	_, _ = h.Write([]byte(slug))
	rnd := rand.New(rand.NewPCG(h.Sum64(), 7))
	clamp := func(p int64) int64 { return min(settleNaira-60, max(60, p)) }
	order := func(user uuid.UUID, outcome string, priceNaira int64, qty int) (exchange.PlaceOrderResult, error) {
		return ex.PlaceOrder(ctx, user, marketID, exchange.PlaceOrderInput{
			ClientOrderID: "seed-" + uuid.NewString(), Action: "buy", Outcome: outcome, Type: "limit",
			PriceKobo: priceNaira * 100, Quantity: qty,
		})
	}

	if withHistory {
		if err := seedHistory(ctx, pool, rnd, order, a, b, target, settleNaira, clamp); err != nil {
			return err
		}
	}
	if !withBook {
		return nil
	}
	// Resting book: YES bids below the last price, NO bids below its complement,
	// so the best YES ask is target + ₦5 and the spread is ₦10.
	for _, d := range []int64{5, 10, 20, 35, 50} {
		if _, err := order(a, "yes", clamp(target-d), 40+rnd.IntN(360)); err != nil {
			return err
		}
		if _, err := order(b, "no", clamp(settleNaira-target-d), 40+rnd.IntN(360)); err != nil {
			return err
		}
	}
	return nil
}

type placeFn func(user uuid.UUID, outcome string, priceNaira int64, qty int) (exchange.PlaceOrderResult, error)

// seedHistory trades a random walk that ends exactly on the target price.
func seedHistory(ctx context.Context, pool *pgxpool.Pool, rnd *rand.Rand, order placeFn, a, b uuid.UUID,
	target, settleNaira int64, clamp func(int64) int64) error {
	walk := make([]int64, historyPoints)
	v := 0.0
	for i := range walk {
		v += (rnd.Float64() - 0.5) * 30
		walk[i] = int64(v)
	}
	shift := target - walk[historyPoints-1]
	now := time.Now()
	for i, w := range walk {
		p := clamp(w + shift)
		if i == historyPoints-1 {
			p = target
		}
		qty := 10 + rnd.IntN(60)
		if _, err := order(a, "yes", p, qty); err != nil { // rests as the maker
			return err
		}
		res, err := order(b, "no", settleNaira-p, qty) // crosses: mints qty pairs at p
		if err != nil {
			return err
		}
		at := now.Add(-time.Duration(historyPoints-1-i) * 12 * time.Hour)
		for _, f := range res.Fills {
			if _, err := pool.Exec(ctx, `UPDATE trades SET created_at=$2 WHERE id=$1`, f.TradeID, at); err != nil {
				return err
			}
		}
	}

	return nil
}

func liquidityUser(ctx context.Context, pool *pgxpool.Pool, svc *auth.Service, email, name string) (uuid.UUID, error) {
	var id uuid.UUID
	err := pool.QueryRow(ctx, `SELECT id FROM users WHERE email=$1`, email).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return id, err
	}
	// A random password nobody knows: the account can trade only through this seeder.
	sess, err := svc.Register(ctx, auth.RegisterInput{Email: email, Password: uuid.NewString(), DisplayName: name}, auth.ClientInfo{IP: "seed"})
	if err != nil {
		return id, err
	}
	return sess.User.ID, nil
}
