package integration

import (
	"sync"
	"testing"

	"github.com/google/uuid"

	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/markets"
)

func TestSpecExampleMintAndFees(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(admin)

	// Alice bids 100 YES @ ₦650 — rests and reserves ₦65,000 + ₦650 fee + 100 kobo buffer.
	r := e.place(alice, m, "buy", "yes", 650, 100)
	eq(t, "status", r.Order.Status, "open")
	eq(t, "alice reserved", e.balances(alice).ReservedKobo, int64(6_500_000+65_000+100))

	// Bob buys 100 NO @ ₦350 — crosses, creating 100 new pairs.
	r = e.place(bob, m, "buy", "no", 350, 100)
	eq(t, "bob status", r.Order.Status, "filled")
	eq(t, "fills", len(r.Fills), 1)
	eq(t, "bob fill price", r.Fills[0].PriceKobo, int64(35_000))

	eq(t, "alice yes", e.position(alice, m).yes, 100)
	eq(t, "bob no", e.position(bob, m).no, 100)
	eq(t, "escrow", e.escrow(m), int64(100*S))
	// Alice paid 65,000 + 650 fee; Bob paid 35,000 + 350 fee.
	eq(t, "alice available", e.balances(alice).AvailableKobo, int64(grant-6_500_000-65_000))
	eq(t, "alice reserved after fill", e.balances(alice).ReservedKobo, int64(0))
	eq(t, "bob available", e.balances(bob).AvailableKobo, int64(grant-3_500_000-35_000))
	eq(t, "fee revenue", e.feeRevenue(), int64(65_000+35_000))
	e.reconcile()
}

func TestPartialFillAndCancelReleasesFunds(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(admin)

	a := e.place(alice, m, "buy", "yes", 600, 100)
	b := e.place(bob, m, "buy", "no", 400, 40)
	eq(t, "bob filled", b.Order.Status, "filled")

	var status string
	var filled int
	if err := e.pool.QueryRow(e.ctx, `SELECT status, filled_quantity FROM orders WHERE id=$1`, a.Order.ID).Scan(&status, &filled); err != nil {
		t.Fatal(err)
	}
	eq(t, "alice status", status, "partially_filled")
	eq(t, "alice filled", filled, 40)
	e.reconcile()

	c, err := e.ex.CancelOrder(e.ctx, alice, a.Order.ID)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "cancelled", c.Status, "cancelled")
	eq(t, "alice reserved", e.balances(alice).ReservedKobo, int64(0))
	// Only the 40 filled contracts (₦24,000 + ₦240 fee) left her wallet.
	eq(t, "alice available", e.balances(alice).AvailableKobo, int64(grant-2_400_000-24_000))
	_, err = e.ex.CancelOrder(e.ctx, alice, a.Order.ID)
	wantCode(t, err, "order_not_open")
	e.reconcile()
}

func TestPriceImprovementAndPriceTimePriority(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	m1, m2, taker := e.user("maker1"), e.user("maker2"), e.user("taker")
	m := e.market(admin)

	// Two NO bids at ₦350 (YES asks at ₦650); maker1 first. One at ₦340 (YES ask ₦660).
	first := e.place(m1, m, "buy", "no", 350, 10)
	second := e.place(m2, m, "buy", "no", 350, 10)
	e.place(m2, m, "buy", "no", 340, 10)

	// Taker bids YES up to ₦700 for 15: takes 10 from maker1 @650 then 5 from maker2 @650.
	r := e.place(taker, m, "buy", "yes", 700, 15)
	eq(t, "taker filled", r.Order.Status, "filled")
	eq(t, "fills", len(r.Fills), 2)
	for _, f := range r.Fills {
		eq(t, "fill price (maker price)", f.PriceKobo, int64(65_000))
	}
	var s1, s2 string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM orders WHERE id=$1`, first.Order.ID).Scan(&s1)
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM orders WHERE id=$1`, second.Order.ID).Scan(&s2)
	eq(t, "first in time fully filled", s1, "filled")
	eq(t, "second partially", s2, "partially_filled")
	// Paid 15 × ₦650 + fee, not the ₦700 limit: improvement was released.
	cost := int64(15 * 65_000)
	eq(t, "taker available", e.balances(taker).AvailableKobo, int64(grant)-cost-exchange.FeeFor(cost, 100))
	eq(t, "taker reserved", e.balances(taker).ReservedKobo, int64(0))
	e.reconcile()
}

func TestTransferAndBurnKeepEscrowEqualToPairs(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob, carol := e.user("alice"), e.user("bob"), e.user("carol")
	m := e.market(admin)

	e.place(alice, m, "buy", "yes", 600, 100)
	e.place(bob, m, "buy", "no", 400, 100) // mint 100
	eq(t, "escrow after mint", e.escrow(m), int64(100*S))

	// transfer_yes: Alice sells 50 YES @700 to Carol.
	e.place(alice, m, "sell", "yes", 700, 50)
	r := e.place(carol, m, "buy", "yes", 700, 50)
	eq(t, "carol filled", r.Order.Status, "filled")
	eq(t, "carol yes", e.position(carol, m).yes, 50)
	eq(t, "alice yes", e.position(alice, m).yes, 50)
	eq(t, "escrow unchanged by transfer", e.escrow(m), int64(100*S))

	// burn: Bob sells 30 NO @300 (bid YES @700), Carol sells 30 YES @700.
	e.place(bob, m, "sell", "no", 300, 30)
	r = e.place(carol, m, "sell", "yes", 700, 30)
	eq(t, "burn filled", r.Order.Status, "filled")
	eq(t, "bob no", e.position(bob, m).no, 70)
	eq(t, "carol yes", e.position(carol, m).yes, 20)
	eq(t, "escrow after burn", e.escrow(m), int64(70*S))

	// transfer_no: Bob sells 20 NO @300 to Dave.
	dave := e.user("dave")
	e.place(bob, m, "sell", "no", 300, 20)
	r = e.place(dave, m, "buy", "no", 300, 20)
	eq(t, "transfer_no filled", r.Order.Status, "filled")
	eq(t, "dave no", e.position(dave, m).no, 20)

	var kinds []string
	rows, _ := e.pool.Query(e.ctx, `SELECT kind FROM trades WHERE market_id=$1 ORDER BY seq`, m)
	for rows.Next() {
		var k string
		_ = rows.Scan(&k)
		kinds = append(kinds, k)
	}
	rows.Close()
	eq(t, "trade kinds", len(kinds), 4)
	for i, want := range []string{"mint", "transfer_yes", "burn", "transfer_no"} {
		eq(t, "kind", kinds[i], want)
	}
	e.reconcile()
}

func TestCannotOversellOrSpendReservedFunds(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(admin)

	_, err := e.tryPlace(alice, m, "sell", "yes", 500, 1, "limit")
	wantCode(t, err, "insufficient_contracts")

	e.place(alice, m, "buy", "yes", 500, 10)
	e.place(bob, m, "buy", "no", 500, 10)
	e.place(alice, m, "sell", "yes", 900, 8) // 8 of 10 now committed
	_, err = e.tryPlace(alice, m, "sell", "yes", 900, 3, "limit")
	wantCode(t, err, "insufficient_contracts")

	// ₦250,000 available minus ₦5,050 spent. 300 contracts @ ₦900 needs ₦272,700 — too much.
	_, err = e.tryPlace(bob, m, "buy", "yes", 900, 300, "limit")
	wantCode(t, err, "insufficient_funds")
	// A resting order's reservation cannot be spent again.
	e.place(bob, m, "buy", "yes", 100, 2000) // reserves ~₦202,000
	_, err = e.tryPlace(bob, m, "buy", "no", 100, 500, "limit")
	wantCode(t, err, "insufficient_funds")
	e.reconcile()
}

func TestDuplicateRequestIsIdempotent(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice := e.user("alice")
	m := e.market(admin)

	in := exchange.PlaceOrderInput{ClientOrderID: "client-order-0001", Action: "buy", Outcome: "yes", Type: "limit", PriceKobo: 50_000, Quantity: 10}
	r1, err := e.ex.PlaceOrder(e.ctx, alice, m, in)
	if err != nil {
		t.Fatal(err)
	}
	before := e.balances(alice)
	r2, err := e.ex.PlaceOrder(e.ctx, alice, m, in)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "duplicate flag", r2.Duplicate, true)
	eq(t, "same order", r2.Order.ID, r1.Order.ID)
	eq(t, "balance unchanged", e.balances(alice), before)

	// Concurrent duplicates: exactly one order is created.
	in.ClientOrderID = "client-order-0002"
	var wg sync.WaitGroup
	ids := make([]uuid.UUID, 8)
	for i := range ids {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			r, err := e.ex.PlaceOrder(e.ctx, alice, m, in)
			if err == nil {
				ids[i] = r.Order.ID
			}
		}(i)
	}
	wg.Wait()
	var n int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM orders WHERE client_order_id='client-order-0002'`).Scan(&n)
	eq(t, "orders created", n, 1)
	for _, id := range ids {
		if id != uuid.Nil && id != ids[0] && ids[0] != uuid.Nil {
			t.Fatalf("duplicates returned different orders: %v", ids)
		}
	}
	e.reconcile()
}

func TestSelfTradePrevention(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice := e.user("alice")
	m := e.market(admin)

	resting := e.place(alice, m, "buy", "no", 400, 10) // YES ask @600
	r := e.place(alice, m, "buy", "yes", 650, 10)      // would cross her own order
	eq(t, "no fills", len(r.Fills), 0)
	eq(t, "new order rests", r.Order.Status, "open")
	var status string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM orders WHERE id=$1`, resting.Order.ID).Scan(&status)
	eq(t, "resting order cancelled", status, "cancelled")
	var alerts int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM risk_alerts WHERE kind='self_trade_prevented'`).Scan(&alerts)
	eq(t, "risk alert raised", alerts, 1)
	e.reconcile()
}

func TestMarketOrderIsImmediateOrCancel(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(admin)

	e.place(bob, m, "buy", "no", 350, 30) // 30 YES offered at ₦650
	r, err := e.tryPlace(alice, m, "buy", "yes", 0, 50, "market")
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "status", r.Order.Status, "cancelled")
	eq(t, "filled", r.Order.FilledQuantity, 30)
	eq(t, "nothing left reserved", e.balances(alice).ReservedKobo, int64(0))
	e.reconcile()
}

func TestPositionLimit(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice := e.user("alice")
	limit := 50
	m := e.market(admin, func(in *markets.MarketInput) { in.MaxPosition = &limit })
	e.place(alice, m, "buy", "yes", 100, 40)
	_, err := e.tryPlace(alice, m, "buy", "yes", 100, 11, "limit")
	wantCode(t, err, "position_limit")
}

func TestReplaceOrderIsAtomic(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice := e.user("alice")
	m := e.market(admin)
	old := e.place(alice, m, "buy", "yes", 500, 10)
	r, err := e.ex.ReplaceOrder(e.ctx, alice, old.Order.ID, exchange.PlaceOrderInput{
		ClientOrderID: uuid.NewString(), Action: "buy", Outcome: "yes", Type: "limit", PriceKobo: 55_000, Quantity: 20})
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "replaces", *r.Order.ReplacesOrderID, old.Order.ID)
	var status string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM orders WHERE id=$1`, old.Order.ID).Scan(&status)
	eq(t, "old cancelled", status, "cancelled")
	e.reconcile()
}

func TestConcurrentOrdersKeepBooksConsistent(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	m := e.market(admin)
	users := make([]uuid.UUID, 10)
	for i := range users {
		users[i] = e.user("trader")
	}

	var wg sync.WaitGroup
	var mu sync.Mutex
	var failures []error
	for i := 0; i < 200; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			u := users[i%len(users)]
			action, outcome := "buy", []string{"yes", "no"}[i%2]
			if i%7 == 0 {
				action = "sell" // some sells fail for lack of contracts — that is expected
			}
			price := int64(400 + (i*37)%250)
			_, err := e.tryPlace(u, m, action, outcome, price, 1+i%9, "limit")
			if err != nil && action == "buy" {
				mu.Lock()
				failures = append(failures, err)
				mu.Unlock()
			}
		}(i)
	}
	wg.Wait()
	if len(failures) > 0 {
		t.Fatalf("%d buy orders failed, first: %v", len(failures), failures[0])
	}
	var trades int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM trades WHERE market_id=$1`, m).Scan(&trades)
	if trades == 0 {
		t.Fatal("expected crossing orders to trade")
	}
	// No crossed book may remain.
	var crossed bool
	_ = e.pool.QueryRow(e.ctx, `SELECT COALESCE((SELECT MAX(book_price_kobo) FROM orders WHERE market_id=$1 AND book_side='bid' AND status IN ('open','partially_filled'))
		>= (SELECT MIN(book_price_kobo) FROM orders WHERE market_id=$1 AND book_side='ask' AND status IN ('open','partially_filled')), false)`, m).Scan(&crossed)
	eq(t, "book crossed", crossed, false)
	e.reconcile()
}
