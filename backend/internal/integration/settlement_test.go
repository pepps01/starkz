package integration

import (
	"testing"

	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/platform/db"
)

func TestTwoPersonResolutionAndSettlement(t *testing.T) {
	e := setup(t)
	creator := e.user("creator", "market_admin", "resolver")
	r1, r2 := e.user("resolver1", "resolver"), e.user("resolver2", "resolver")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(creator)

	e.place(alice, m, "buy", "yes", 650, 100)
	e.place(bob, m, "buy", "no", 350, 100)
	e.place(alice, m, "buy", "yes", 100, 10) // resting order must be released at close
	aliceBefore := e.balances(alice).AvailableKobo

	if _, err := e.ex.ProposeResolution(e.ctx, r1, m, exchange.ProposeInput{Outcome: "yes", EvidenceURL: "https://example.org/communique"}, "test"); err != nil {
		t.Fatal(err)
	}
	eq(t, "resting order released", e.balances(alice).ReservedKobo, int64(0))
	_, err := e.ex.ProposeResolution(e.ctx, r2, m, exchange.ProposeInput{Outcome: "no"}, "test")
	wantCode(t, err, "invalid_transition") // already under review

	// Orders are rejected once trading has stopped.
	_, err = e.tryPlace(bob, m, "buy", "no", 300, 1, "limit")
	wantCode(t, err, "market_not_open")

	_, err = e.ex.ApproveResolution(e.ctx, r1, m, "", "test")
	wantCode(t, err, "forbidden") // proposer cannot approve
	_, err = e.ex.ApproveResolution(e.ctx, creator, m, "", "test")
	wantCode(t, err, "forbidden") // creator cannot approve

	res, err := e.ex.ApproveResolution(e.ctx, r2, m, "verified against CBN communiqué", "test")
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "winning contracts", res.WinningContracts, int64(100))
	eq(t, "total paid", res.TotalPaidKobo, int64(100*S))
	eq(t, "escrow empty", e.escrow(m), int64(0))
	// Released resting order (10 × ₦100 + ₦10 fee + 10 kobo buffer) plus ₦1,000 × 100 winning contracts.
	eq(t, "alice paid out", e.balances(alice).AvailableKobo, aliceBefore+101_010+100*S)
	eq(t, "alice position closed", e.position(alice, m).yes, 0)
	eq(t, "bob position closed", e.position(bob, m).no, 0)

	var status string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM markets WHERE id=$1`, m).Scan(&status)
	eq(t, "market status", status, "resolved_yes")

	// A finalised result can never be changed, even by direct SQL.
	_, err = e.pool.Exec(e.ctx, `UPDATE markets SET status='resolved_no' WHERE id=$1`, m)
	if !db.IsCheckViolation(err) {
		t.Fatalf("expected finalised-market guard, got %v", err)
	}
	_, err = e.ex.ApproveResolution(e.ctx, r2, m, "", "test")
	wantCode(t, err, "invalid_transition")

	var audits int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM audit_logs WHERE entity_id=$1 AND action LIKE 'market.resolution_%'`, m.String()).Scan(&audits)
	eq(t, "resolution audit records", audits, 2)
	e.reconcile()
}

func TestDisputeBlocksApprovalAndCanOverturnProposal(t *testing.T) {
	e := setup(t)
	creator := e.user("creator", "market_admin")
	r1, r2 := e.user("resolver1", "resolver"), e.user("resolver2", "resolver")
	alice, bob := e.user("alice"), e.user("bob")
	m := e.market(creator)
	e.place(alice, m, "buy", "yes", 500, 10)
	e.place(bob, m, "buy", "no", 500, 10)

	if _, err := e.ex.ProposeResolution(e.ctx, r1, m, exchange.ProposeInput{Outcome: "no"}, "test"); err != nil {
		t.Fatal(err)
	}
	outsider := e.user("outsider")
	_, err := e.ex.FileDispute(e.ctx, outsider, m, "I think this resolution is wrong because of X.")
	wantCode(t, err, "forbidden")
	dispute, err := e.ex.FileDispute(e.ctx, alice, m, "The CBN communiqué on 24 Feb announced a cut.")
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.ex.ApproveResolution(e.ctx, r2, m, "", "test")
	wantCode(t, err, "open_disputes")

	if err := e.ex.ReviewDispute(e.ctx, r2, dispute, true, "evidence confirmed", "test"); err != nil {
		t.Fatal(err)
	}
	var status string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM markets WHERE id=$1`, m).Scan(&status)
	eq(t, "back to closed", status, "closed")

	// A corrected proposal can now go through.
	if _, err := e.ex.ProposeResolution(e.ctx, r1, m, exchange.ProposeInput{Outcome: "yes"}, "test"); err != nil {
		t.Fatal(err)
	}
	res, err := e.ex.ApproveResolution(e.ctx, r2, m, "", "test")
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "outcome", res.Outcome, "yes")
	e.reconcile()
}

func TestCancelMarketOnlyBeforeTrading(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	alice, bob := e.user("alice"), e.user("bob")

	quiet := e.market(admin)
	e.place(alice, quiet, "buy", "yes", 500, 10)
	if err := e.ex.CancelMarket(e.ctx, admin, quiet, "duplicate market", "test"); err != nil {
		t.Fatal(err)
	}
	eq(t, "refunded", e.balances(alice).AvailableKobo, int64(grant))

	busy := e.market(admin)
	e.place(alice, busy, "buy", "yes", 500, 10)
	e.place(bob, busy, "buy", "no", 500, 10)
	err := e.ex.CancelMarket(e.ctx, admin, busy, "oops", "test")
	wantCode(t, err, "market_has_trades")
	e.reconcile()
}

func TestLedgerIsAppendOnly(t *testing.T) {
	e := setup(t)
	e.user("alice")
	if _, err := e.pool.Exec(e.ctx, `UPDATE ledger_entries SET amount_kobo = amount_kobo + 1`); err == nil {
		t.Fatal("ledger_entries must reject UPDATE")
	}
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM ledger_transactions`); err == nil {
		t.Fatal("ledger_transactions must reject DELETE")
	}
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM audit_logs`); err == nil {
		t.Fatal("audit_logs must reject DELETE")
	}
	// An unbalanced transaction is rejected at commit by the deferred trigger.
	tx, _ := e.pool.Begin(e.ctx)
	_, _ = tx.Exec(e.ctx, `INSERT INTO ledger_transactions (id, kind) VALUES ('11111111-1111-1111-1111-111111111111','hack')`)
	_, _ = tx.Exec(e.ctx, `INSERT INTO ledger_entries (transaction_id, account_id, amount_kobo) VALUES
		('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000002', 500)`)
	if err := tx.Commit(e.ctx); err == nil {
		t.Fatal("unbalanced ledger transaction must not commit")
	}
	e.reconcile()
}

func TestCloseExpiredMarkets(t *testing.T) {
	e := setup(t)
	creator := e.user("creator", "market_admin")
	alice := e.user("alice")
	expired, live := e.market(creator), e.market(creator)
	e.place(alice, expired, "buy", "yes", 400, 10) // resting order must be released at close
	e.place(alice, live, "buy", "yes", 400, 10)

	if _, err := e.pool.Exec(e.ctx, `UPDATE markets SET closes_at = now() - interval '1 minute' WHERE id=$1`, expired); err != nil {
		t.Fatal(err)
	}
	n, err := e.ex.CloseExpired(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "markets closed", n, 1)

	var status string
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM markets WHERE id=$1`, expired).Scan(&status)
	eq(t, "expired market status", status, "closed")
	_ = e.pool.QueryRow(e.ctx, `SELECT status FROM markets WHERE id=$1`, live).Scan(&status)
	eq(t, "live market status", status, "open")
	var openOrders int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM orders WHERE market_id=$1 AND status IN ('open','partially_filled')`, expired).Scan(&openOrders)
	eq(t, "expired market orders cancelled", openOrders, 0)

	n, err = e.ex.CloseExpired(e.ctx) // idempotent
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "second run closes nothing", n, 0)
	e.reconcile()
}
