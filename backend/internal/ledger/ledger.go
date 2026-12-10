// Package ledger implements the append-only double-entry ledger and virtual wallets.
//
// Every movement of virtual credits is a balanced ledger transaction: the signed
// entries sum to zero (enforced here and by a deferred database trigger). Account
// balances are a cache of SUM(entries) and are reconciled by Reconcile.
package ledger

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

var (
	DemoIssuanceAccount = uuid.MustParse("00000000-0000-0000-0000-000000000001")
	FeeRevenueAccount   = uuid.MustParse("00000000-0000-0000-0000-000000000002")
)

var ErrInsufficientFunds = apperr.New(http.StatusUnprocessableEntity, "insufficient_funds", "insufficient available balance")

type Entry struct {
	AccountID uuid.UUID
	Amount    int64 // kobo; + credits the account, − debits it
}

// UserRecord is a user-facing wallet history line written alongside the ledger transaction.
type UserRecord struct {
	UserID      uuid.UUID
	Kind        string
	Amount      int64 // signed change to the user's available balance
	Description string
}

type Txn struct {
	Kind           string
	ReferenceType  string
	ReferenceID    *uuid.UUID
	IdempotencyKey string // optional; a repeated key is a no-op
	Description    string
	Entries        []Entry
	UserRecords    []UserRecord
}

// Post writes a balanced transaction inside tx. It returns duplicate=true (and does
// nothing) if the idempotency key was already used.
func Post(ctx context.Context, tx pgx.Tx, t Txn) (id uuid.UUID, duplicate bool, err error) {
	merged := map[uuid.UUID]int64{}
	var sum int64
	for _, e := range t.Entries {
		merged[e.AccountID] += e.Amount
		sum += e.Amount
	}
	if sum != 0 {
		return uuid.Nil, false, fmt.Errorf("ledger: unbalanced transaction %q (sum %d)", t.Kind, sum)
	}
	ids := make([]uuid.UUID, 0, len(merged))
	for acct, amt := range merged {
		if amt != 0 {
			ids = append(ids, acct)
		}
	}
	if len(ids) == 0 {
		return uuid.Nil, false, nil // nothing moves
	}
	// Deterministic lock order prevents deadlocks between concurrent postings.
	sort.Slice(ids, func(i, j int) bool { return ids[i].String() < ids[j].String() })

	id = uuid.New()
	var key *string
	if t.IdempotencyKey != "" {
		key = &t.IdempotencyKey
	}
	tag, err := tx.Exec(ctx, `INSERT INTO ledger_transactions (id, kind, reference_type, reference_id, idempotency_key, description)
		VALUES ($1,$2,NULLIF($3,''),$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
		id, t.Kind, t.ReferenceType, t.ReferenceID, key, t.Description)
	if err != nil {
		return uuid.Nil, false, err
	}
	if tag.RowsAffected() == 0 {
		return uuid.Nil, true, nil
	}
	for _, acct := range ids {
		amt := merged[acct]
		if _, err := tx.Exec(ctx, `UPDATE ledger_accounts SET balance_kobo = balance_kobo + $1 WHERE id = $2`, amt, acct); err != nil {
			if db.IsCheckViolation(err) {
				return uuid.Nil, false, ErrInsufficientFunds
			}
			return uuid.Nil, false, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO ledger_entries (transaction_id, account_id, amount_kobo) VALUES ($1,$2,$3)`, id, acct, amt); err != nil {
			return uuid.Nil, false, err
		}
	}
	for _, r := range t.UserRecords {
		if _, err := tx.Exec(ctx, `INSERT INTO transactions (id, user_id, ledger_transaction_id, kind, amount_kobo, description)
			VALUES ($1,$2,$3,$4,$5,$6)`, uuid.New(), r.UserID, id, r.Kind, r.Amount, r.Description); err != nil {
			return uuid.Nil, false, err
		}
	}
	return id, false, nil
}

// ---- wallets ---------------------------------------------------------------------------

type Wallet struct {
	UserID    uuid.UUID
	Available uuid.UUID
	Reserved  uuid.UUID
}

func CreateWallet(ctx context.Context, tx pgx.Tx, userID uuid.UUID) (Wallet, error) {
	w := Wallet{UserID: userID, Available: uuid.New(), Reserved: uuid.New()}
	if _, err := tx.Exec(ctx, `INSERT INTO ledger_accounts (id, code, kind, user_id) VALUES
		($1, $2, 'user_available', $5), ($3, $4, 'user_reserved', $5)`,
		w.Available, "user:"+userID.String()+":available", w.Reserved, "user:"+userID.String()+":reserved", userID); err != nil {
		return w, err
	}
	_, err := tx.Exec(ctx, `INSERT INTO wallets (user_id, available_account_id, reserved_account_id) VALUES ($1,$2,$3)`,
		userID, w.Available, w.Reserved)
	return w, err
}

func GetWallet(ctx context.Context, q db.Querier, userID uuid.UUID) (Wallet, error) {
	w := Wallet{UserID: userID}
	err := q.QueryRow(ctx, `SELECT available_account_id, reserved_account_id FROM wallets WHERE user_id=$1`, userID).
		Scan(&w.Available, &w.Reserved)
	if errors.Is(err, pgx.ErrNoRows) {
		return w, apperr.NotFound("wallet")
	}
	return w, err
}

type Balances struct {
	AvailableKobo int64 `json:"availableKobo"`
	ReservedKobo  int64 `json:"reservedKobo"`
}

func GetBalances(ctx context.Context, q db.Querier, userID uuid.UUID) (Balances, error) {
	var b Balances
	err := q.QueryRow(ctx, `SELECT a.balance_kobo, r.balance_kobo FROM wallets w
		JOIN ledger_accounts a ON a.id = w.available_account_id
		JOIN ledger_accounts r ON r.id = w.reserved_account_id
		WHERE w.user_id = $1`, userID).Scan(&b.AvailableKobo, &b.ReservedKobo)
	if errors.Is(err, pgx.ErrNoRows) {
		return b, apperr.NotFound("wallet")
	}
	return b, err
}

// MarketEscrow returns (creating if needed) the collateral account for a market.
func MarketEscrow(ctx context.Context, tx pgx.Tx, marketID uuid.UUID) (uuid.UUID, error) {
	code := "market:" + marketID.String() + ":escrow"
	var id uuid.UUID
	err := tx.QueryRow(ctx, `INSERT INTO ledger_accounts (id, code, kind, market_id) VALUES ($1,$2,'market_escrow',$3)
		ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`, uuid.New(), code, marketID).Scan(&id)
	return id, err
}

// GrantDemoCredits issues virtual credits from the demo issuance account. Idempotent per key.
func GrantDemoCredits(ctx context.Context, tx pgx.Tx, w Wallet, amount int64, key, description string) error {
	_, _, err := Post(ctx, tx, Txn{
		Kind:           "demo_grant",
		ReferenceType:  "user",
		ReferenceID:    &w.UserID,
		IdempotencyKey: key,
		Description:    description,
		Entries: []Entry{
			{AccountID: DemoIssuanceAccount, Amount: -amount},
			{AccountID: w.Available, Amount: amount},
		},
		UserRecords: []UserRecord{{UserID: w.UserID, Kind: "demo_grant", Amount: amount, Description: description}},
	})
	return err
}

// ---- reconciliation ------------------------------------------------------------------------

type ReconciliationReport struct {
	OK                     bool     `json:"ok"`
	AccountsChecked        int      `json:"accountsChecked"`
	LedgerNetKobo          int64    `json:"ledgerNetKobo"` // must be 0
	BalanceMismatches      []string `json:"balanceMismatches"`
	ReservedMismatches     []string `json:"reservedMismatches"`
	EscrowMismatches       []string `json:"escrowMismatches"`
	PositionPairMismatches []string `json:"positionPairMismatches"`
}

// Reconcile verifies that cached balances equal the ledger, the ledger nets to zero,
// user reservations equal open-order reservations, and market escrow equals
// settlement value × outstanding contract pairs.
func Reconcile(ctx context.Context, q db.Querier) (ReconciliationReport, error) {
	r := ReconciliationReport{BalanceMismatches: []string{}, ReservedMismatches: []string{}, EscrowMismatches: []string{}, PositionPairMismatches: []string{}}

	rows, err := q.Query(ctx, `SELECT a.code, a.balance_kobo, COALESCE(SUM(e.amount_kobo),0)
		FROM ledger_accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id
		GROUP BY a.id, a.code, a.balance_kobo`)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var code string
		var cached, actual int64
		if err := rows.Scan(&code, &cached, &actual); err != nil {
			rows.Close()
			return r, err
		}
		r.AccountsChecked++
		r.LedgerNetKobo += actual
		if cached != actual {
			r.BalanceMismatches = append(r.BalanceMismatches, fmt.Sprintf("%s cached=%d ledger=%d", code, cached, actual))
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return r, err
	}

	rows, err = q.Query(ctx, `SELECT w.user_id, r.balance_kobo, COALESCE((SELECT SUM(o.reserved_kobo) FROM orders o
			WHERE o.user_id = w.user_id AND o.status IN ('open','partially_filled')), 0)
		FROM wallets w JOIN ledger_accounts r ON r.id = w.reserved_account_id`)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var uid uuid.UUID
		var reserved, orders int64
		if err := rows.Scan(&uid, &reserved, &orders); err != nil {
			rows.Close()
			return r, err
		}
		if reserved != orders {
			r.ReservedMismatches = append(r.ReservedMismatches, fmt.Sprintf("user %s reserved=%d openOrders=%d", uid, reserved, orders))
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return r, err
	}

	rows, err = q.Query(ctx, `SELECT m.slug, m.settlement_value_kobo, COALESCE(a.balance_kobo,0),
			COALESCE((SELECT SUM(yes_qty) FROM positions p WHERE p.market_id = m.id),0),
			COALESCE((SELECT SUM(no_qty) FROM positions p WHERE p.market_id = m.id),0)
		FROM markets m LEFT JOIN ledger_accounts a ON a.market_id = m.id AND a.kind = 'market_escrow'`)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var slug string
		var settle, escrow, yes, no int64
		if err := rows.Scan(&slug, &settle, &escrow, &yes, &no); err != nil {
			rows.Close()
			return r, err
		}
		if yes != no {
			r.PositionPairMismatches = append(r.PositionPairMismatches, fmt.Sprintf("%s yes=%d no=%d", slug, yes, no))
		}
		if escrow != settle*yes {
			r.EscrowMismatches = append(r.EscrowMismatches, fmt.Sprintf("%s escrow=%d expected=%d", slug, escrow, settle*yes))
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return r, err
	}

	r.OK = r.LedgerNetKobo == 0 && len(r.BalanceMismatches) == 0 && len(r.ReservedMismatches) == 0 &&
		len(r.EscrowMismatches) == 0 && len(r.PositionPairMismatches) == 0
	return r, nil
}
