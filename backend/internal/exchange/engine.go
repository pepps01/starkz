package exchange

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

type Service struct {
	pool *pgxpool.Pool
	now  func() time.Time
	// LargeOrderAlertKobo raises a low-severity risk alert for unusually large orders.
	LargeOrderAlertKobo int64
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool, now: time.Now, LargeOrderAlertKobo: 5_000_000_00} // ₦5m
}

var errInsufficientContracts = apperr.New(http.StatusUnprocessableEntity, "insufficient_contracts", "you don't hold enough uncommitted contracts to sell")

const orderCols = `id, seq, market_id, user_id, client_order_id, action, outcome, order_type, limit_price_kobo,
	book_side, book_price_kobo, quantity, filled_quantity, reserved_kobo, status, cancel_reason, replaces_order_id, created_at, updated_at`

func scanOrder(row pgx.Row) (Order, error) {
	var o Order
	err := row.Scan(&o.ID, &o.Seq, &o.MarketID, &o.UserID, &o.ClientOrderID, &o.Action, &o.Outcome, &o.Type, &o.LimitPriceKobo,
		&o.BookSide, &o.BookPriceKobo, &o.Quantity, &o.FilledQuantity, &o.ReservedKobo, &o.Status, &o.CancelReason, &o.ReplacesOrderID,
		&o.CreatedAt, &o.UpdatedAt)
	return o, err
}

func lockMarket(ctx context.Context, tx pgx.Tx, marketID uuid.UUID) (market, error) {
	var m market
	err := tx.QueryRow(ctx, `SELECT id, slug, status, opens_at, closes_at, settlement_value_kobo, tick_kobo, fee_bps, max_position, created_by
		FROM markets WHERE id=$1 FOR UPDATE`, marketID).
		Scan(&m.ID, &m.Slug, &m.Status, &m.OpensAt, &m.ClosesAt, &m.Settlement, &m.Tick, &m.FeeBps, &m.MaxPosition, &m.CreatedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return m, apperr.NotFound("market")
	}
	return m, err
}

func validateInput(in *PlaceOrderInput, m market) error {
	in.Action = strings.ToLower(in.Action)
	in.Outcome = strings.ToLower(in.Outcome)
	in.Type = strings.ToLower(in.Type)
	if in.Type == "" {
		in.Type = "limit"
	}
	if n := len(in.ClientOrderID); n < 8 || n > 64 {
		return apperr.Invalid("clientOrderId (idempotency key) must be 8–64 characters")
	}
	if in.Action != "buy" && in.Action != "sell" {
		return apperr.Invalid("action must be buy or sell")
	}
	if in.Outcome != "yes" && in.Outcome != "no" {
		return apperr.Invalid("outcome must be yes or no")
	}
	if in.Quantity < 1 || in.Quantity > 1_000_000 {
		return apperr.Invalid("quantity must be a whole number from 1 to 1,000,000")
	}
	switch in.Type {
	case "limit":
		if in.PriceKobo <= 0 || in.PriceKobo >= m.Settlement || in.PriceKobo%m.Tick != 0 {
			return apperr.Invalid("price must be between ₦%d and ₦%d in steps of ₦%d",
				m.Tick/100, (m.Settlement-m.Tick)/100, m.Tick/100)
		}
	case "market":
		// Marketable, immediate-or-cancel. Buys accept up to the worst price; sells down to the minimum.
		if in.Action == "buy" {
			in.PriceKobo = m.Settlement - m.Tick
		} else {
			in.PriceKobo = m.Tick
		}
	default:
		return apperr.Invalid("type must be limit or market")
	}
	return nil
}

// PlaceOrder validates, reserves funds or contracts, matches and rests an order atomically.
// Repeating a request with the same clientOrderId returns the original result.
func (s *Service) PlaceOrder(ctx context.Context, userID, marketID uuid.UUID, in PlaceOrderInput) (PlaceOrderResult, error) {
	return s.placeOrder(ctx, userID, marketID, in, nil)
}

// ReplaceOrder cancels an open order and places its replacement in one transaction.
func (s *Service) ReplaceOrder(ctx context.Context, userID, orderID uuid.UUID, in PlaceOrderInput) (PlaceOrderResult, error) {
	var marketID uuid.UUID
	if err := s.pool.QueryRow(ctx, `SELECT market_id FROM orders WHERE id=$1 AND user_id=$2`, orderID, userID).Scan(&marketID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PlaceOrderResult{}, apperr.NotFound("order")
		}
		return PlaceOrderResult{}, err
	}
	return s.placeOrder(ctx, userID, marketID, in, &orderID)
}

func (s *Service) placeOrder(ctx context.Context, userID, marketID uuid.UUID, in PlaceOrderInput, replaces *uuid.UUID) (PlaceOrderResult, error) {
	var res PlaceOrderResult
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		res = PlaceOrderResult{Fills: []Fill{}}

		// 1. Serialise all matching in this market.
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}

		// 2. Idempotency (checked under the market lock, so concurrent retries can't race):
		// same key -> same result, no new side effects.
		existing, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderCols+` FROM orders WHERE user_id=$1 AND client_order_id=$2`, userID, in.ClientOrderID))
		if err == nil {
			if existing.MarketID != marketID {
				return apperr.Conflict("idempotency_key_reused", "this clientOrderId was already used for a different order")
			}
			res.Order = existing
			res.Duplicate = true
			res.Fills, err = fillsForOrder(ctx, tx, existing.ID)
			return err
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		now := s.now()
		if m.Status != "open" {
			return apperr.Conflict("market_not_open", "this market is %s and not accepting orders", strings.ReplaceAll(m.Status, "_", " "))
		}
		if now.Before(m.OpensAt) || !now.Before(m.ClosesAt) {
			return apperr.Conflict("market_not_open", "trading is outside this market's open window")
		}
		if err := validateInput(&in, m); err != nil {
			return err
		}

		if replaces != nil {
			old, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderCols+` FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE`, *replaces, userID))
			if err != nil {
				return apperr.NotFound("order")
			}
			if !old.Active() {
				return apperr.Conflict("order_not_open", "only open orders can be replaced")
			}
			if old.MarketID != marketID {
				return apperr.Invalid("replacement must be in the same market")
			}
			if err := s.cancelLocked(ctx, tx, &old, m, "replaced"); err != nil {
				return err
			}
		}

		w, err := ledger.GetWallet(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO positions (user_id, market_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, userID, marketID); err != nil {
			return err
		}

		side, bookPrice := bookPlacement(in.Action, in.Outcome, in.PriceKobo, m.Settlement)
		o := Order{
			ID: uuid.New(), MarketID: marketID, UserID: userID, ClientOrderID: in.ClientOrderID,
			Action: in.Action, Outcome: in.Outcome, Type: in.Type, LimitPriceKobo: in.PriceKobo,
			BookSide: side, BookPriceKobo: bookPrice, Quantity: in.Quantity, Status: "open", ReplacesOrderID: replaces,
		}

		// 3. Risk: position limit and reservation.
		if in.Action == "buy" {
			var held int
			col := in.Outcome + "_qty"
			if err := tx.QueryRow(ctx, `SELECT `+col+` FROM positions WHERE user_id=$1 AND market_id=$2`, userID, marketID).Scan(&held); err != nil {
				return err
			}
			var pending int
			if err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(quantity - filled_quantity),0) FROM orders
				WHERE user_id=$1 AND market_id=$2 AND action='buy' AND outcome=$3 AND status IN ('open','partially_filled')`,
				userID, marketID, in.Outcome).Scan(&pending); err != nil {
				return err
			}
			if held+pending+in.Quantity > m.MaxPosition {
				return apperr.New(http.StatusUnprocessableEntity, "position_limit",
					"this order would exceed the %d-contract position limit for this market", m.MaxPosition)
			}
			o.ReservedKobo = requiredReserve(in.PriceKobo, in.Quantity, m.FeeBps)
			if _, _, err := ledger.Post(ctx, tx, ledger.Txn{
				Kind: "order_reserve", ReferenceType: "order", ReferenceID: &o.ID,
				Description: fmt.Sprintf("Reserve for %s %d %s", in.Action, in.Quantity, strings.ToUpper(in.Outcome)),
				Entries:     []ledger.Entry{{AccountID: w.Available, Amount: -o.ReservedKobo}, {AccountID: w.Reserved, Amount: o.ReservedKobo}},
				UserRecords: []ledger.UserRecord{{UserID: userID, Kind: "order_reserve", Amount: -o.ReservedKobo,
					Description: fmt.Sprintf("Funds reserved for order (%s %d %s on %s)", in.Action, in.Quantity, strings.ToUpper(in.Outcome), m.Slug)}},
			}); err != nil {
				return err
			}
		} else {
			col := in.Outcome + "_reserved"
			_, err := tx.Exec(ctx, `UPDATE positions SET `+col+` = `+col+` + $3, updated_at=now() WHERE user_id=$1 AND market_id=$2`,
				userID, marketID, in.Quantity)
			if db.IsCheckViolation(err) {
				return errInsufficientContracts
			}
			if err != nil {
				return err
			}
		}

		if err := tx.QueryRow(ctx, `INSERT INTO orders (id, market_id, user_id, client_order_id, action, outcome, order_type, limit_price_kobo,
				book_side, book_price_kobo, quantity, reserved_kobo, status, replaces_order_id)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open',$13) RETURNING seq, created_at, updated_at`,
			o.ID, o.MarketID, o.UserID, o.ClientOrderID, o.Action, o.Outcome, o.Type, o.LimitPriceKobo, o.BookSide, o.BookPriceKobo,
			o.Quantity, o.ReservedKobo, o.ReplacesOrderID).Scan(&o.Seq, &o.CreatedAt, &o.UpdatedAt); err != nil {
			if db.IsUniqueViolation(err) {
				return apperr.Conflict("duplicate_order", "an order with this clientOrderId is already being processed")
			}
			return err
		}

		if notional := in.PriceKobo * int64(in.Quantity); s.LargeOrderAlertKobo > 0 && notional >= s.LargeOrderAlertKobo {
			if err := riskAlert(ctx, tx, "large_order", "low", &userID, &marketID, map[string]any{"orderId": o.ID, "notionalKobo": notional}); err != nil {
				return err
			}
		}

		// 4. Match.
		fills, err := s.match(ctx, tx, m, &o)
		if err != nil {
			return err
		}
		res.Fills = fills

		// 5. Market orders never rest.
		if o.Active() && o.Type == "market" {
			if err := s.cancelLocked(ctx, tx, &o, m, "market order remainder (no more liquidity)"); err != nil {
				return err
			}
		}
		res.Order = o
		return nil
	})
	if err != nil {
		return PlaceOrderResult{}, err
	}
	// Only the taker's own fills are returned to the caller.
	mine := make([]Fill, 0, len(res.Fills))
	for _, f := range res.Fills {
		if f.OrderID == res.Order.ID {
			mine = append(mine, f)
		}
	}
	res.Fills = mine
	return res, nil
}

// match walks the opposite side of the book with price-time priority.
func (s *Service) match(ctx context.Context, tx pgx.Tx, m market, taker *Order) ([]Fill, error) {
	var fills []Fill
	for taker.Remaining() > 0 {
		var q string
		if taker.BookSide == "bid" {
			q = `SELECT ` + orderCols + ` FROM orders WHERE market_id=$1 AND book_side='ask' AND status IN ('open','partially_filled')
				AND book_price_kobo <= $2 AND id <> $3 ORDER BY book_price_kobo ASC, seq ASC LIMIT 1 FOR UPDATE`
		} else {
			q = `SELECT ` + orderCols + ` FROM orders WHERE market_id=$1 AND book_side='bid' AND status IN ('open','partially_filled')
				AND book_price_kobo >= $2 AND id <> $3 ORDER BY book_price_kobo DESC, seq ASC LIMIT 1 FOR UPDATE`
		}
		maker, err := scanOrder(tx.QueryRow(ctx, q, m.ID, taker.BookPriceKobo, taker.ID))
		if errors.Is(err, pgx.ErrNoRows) {
			break
		}
		if err != nil {
			return nil, err
		}

		// Self-trade prevention: cancel the resting order instead of trading with yourself.
		if maker.UserID == taker.UserID {
			if err := s.cancelLocked(ctx, tx, &maker, m, "self-trade prevention"); err != nil {
				return nil, err
			}
			if err := riskAlert(ctx, tx, "self_trade_prevented", "medium", &taker.UserID, &m.ID,
				map[string]any{"takerOrderId": taker.ID, "cancelledOrderId": maker.ID}); err != nil {
				return nil, err
			}
			continue
		}

		qty := min(taker.Remaining(), maker.Remaining())
		price := maker.BookPriceKobo // maker's price
		bid, ask := taker, &maker
		if taker.BookSide == "ask" {
			bid, ask = &maker, taker
		}
		f, err := s.executeTrade(ctx, tx, m, bid, ask, taker.ID, price, qty)
		if err != nil {
			return nil, err
		}
		fills = append(fills, f...)
	}
	return fills, nil
}

// executeTrade settles one match between a bid and an ask at YES price `price`.
func (s *Service) executeTrade(ctx context.Context, tx pgx.Tx, m market, bid, ask *Order, takerID uuid.UUID, price int64, qty int) ([]Fill, error) {
	escrow, err := ledger.MarketEscrow(ctx, tx, m.ID)
	if err != nil {
		return nil, err
	}
	tradeID := uuid.New()
	kind := tradeKind(bid, ask)
	if _, err := tx.Exec(ctx, `INSERT INTO trades (id, market_id, kind, yes_price_kobo, quantity, bid_order_id, ask_order_id, taker_order_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, tradeID, m.ID, kind, price, qty, bid.ID, ask.ID, takerID); err != nil {
		return nil, err
	}

	txn := ledger.Txn{Kind: "trade", ReferenceType: "trade", ReferenceID: &tradeID,
		Description: fmt.Sprintf("%s %d @ YES ₦%d on %s", kind, qty, price/100, m.Slug)}
	var fills []Fill

	for _, o := range []*Order{bid, ask} {
		w, err := ledger.GetWallet(ctx, tx, o.UserID)
		if err != nil {
			return nil, err
		}
		px := outcomePrice(o, price, m.Settlement)
		notional := px * int64(qty)
		fee := FeeFor(notional, m.FeeBps)
		qtyCol, resCol, costCol := o.Outcome+"_qty", o.Outcome+"_reserved", o.Outcome+"_cost_kobo"

		if o.Action == "buy" {
			// Pay from this order's reservation into escrow (+fee to revenue).
			txn.Entries = append(txn.Entries,
				ledger.Entry{AccountID: w.Reserved, Amount: -(notional + fee)},
				ledger.Entry{AccountID: escrow, Amount: notional},
				ledger.Entry{AccountID: ledger.FeeRevenueAccount, Amount: fee})
			o.ReservedKobo -= notional + fee
			o.FilledQuantity += qty
			// Release reservation no longer needed (price improvement and rounding buffer).
			release := o.ReservedKobo - requiredReserve(o.LimitPriceKobo, o.Remaining(), m.FeeBps)
			if o.Remaining() == 0 {
				release = o.ReservedKobo
			}
			if release < 0 {
				return nil, fmt.Errorf("exchange: reservation shortfall on order %s (%d kobo)", o.ID, release)
			}
			if release > 0 {
				txn.Entries = append(txn.Entries,
					ledger.Entry{AccountID: w.Reserved, Amount: -release},
					ledger.Entry{AccountID: w.Available, Amount: release})
				txn.UserRecords = append(txn.UserRecords, ledger.UserRecord{UserID: o.UserID, Kind: "order_release", Amount: release,
					Description: fmt.Sprintf("Unused reservation returned (%s)", m.Slug)})
				o.ReservedKobo -= release
			}
			if _, err := tx.Exec(ctx, `UPDATE positions SET `+qtyCol+` = `+qtyCol+` + $3, `+costCol+` = `+costCol+` + $4, updated_at=now()
				WHERE user_id=$1 AND market_id=$2`, o.UserID, m.ID, qty, notional); err != nil {
				return nil, err
			}
		} else {
			// Seller receives proceeds from escrow, less fee.
			if fee > notional {
				fee = notional
			}
			txn.Entries = append(txn.Entries,
				ledger.Entry{AccountID: escrow, Amount: -notional},
				ledger.Entry{AccountID: w.Available, Amount: notional - fee},
				ledger.Entry{AccountID: ledger.FeeRevenueAccount, Amount: fee})
			txn.UserRecords = append(txn.UserRecords, ledger.UserRecord{UserID: o.UserID, Kind: "sale_proceeds", Amount: notional - fee,
				Description: fmt.Sprintf("Sold %d %s on %s", qty, strings.ToUpper(o.Outcome), m.Slug)})
			o.FilledQuantity += qty
			var held int
			var cost int64
			if err := tx.QueryRow(ctx, `SELECT `+qtyCol+`, `+costCol+` FROM positions WHERE user_id=$1 AND market_id=$2 FOR UPDATE`,
				o.UserID, m.ID).Scan(&held, &cost); err != nil {
				return nil, err
			}
			removed := cost * int64(qty) / int64(held)
			if _, err := tx.Exec(ctx, `UPDATE positions SET `+qtyCol+` = `+qtyCol+` - $3, `+resCol+` = `+resCol+` - $3,
				`+costCol+` = `+costCol+` - $4, realized_pnl_kobo = realized_pnl_kobo + $5, updated_at=now()
				WHERE user_id=$1 AND market_id=$2`, o.UserID, m.ID, qty, removed, (notional-fee)-removed); err != nil {
				return nil, err
			}
		}

		switch {
		case o.FilledQuantity == o.Quantity:
			o.Status = "filled"
		default:
			o.Status = "partially_filled"
		}
		if _, err := tx.Exec(ctx, `UPDATE orders SET filled_quantity=$2, reserved_kobo=$3, status=$4, updated_at=now() WHERE id=$1`,
			o.ID, o.FilledQuantity, o.ReservedKobo, o.Status); err != nil {
			return nil, err
		}

		f := Fill{ID: uuid.New(), OrderID: o.ID, TradeID: tradeID, MarketID: m.ID, Action: o.Action, Outcome: o.Outcome,
			PriceKobo: px, Quantity: qty, FeeKobo: fee, IsTaker: o.ID == takerID, CreatedAt: s.now()}
		if _, err := tx.Exec(ctx, `INSERT INTO order_fills (id, order_id, trade_id, user_id, market_id, action, outcome, price_kobo, quantity, fee_kobo, is_taker)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, f.ID, f.OrderID, f.TradeID, o.UserID, m.ID, f.Action, f.Outcome, f.PriceKobo, f.Quantity, f.FeeKobo, f.IsTaker); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO fees (id, trade_id, order_id, user_id, amount_kobo, bps) VALUES ($1,$2,$3,$4,$5,$6)`,
			uuid.New(), tradeID, o.ID, o.UserID, fee, m.FeeBps); err != nil {
			return nil, err
		}
		if err := notify(ctx, tx, o.UserID, "order_fill", "Order filled",
			fmt.Sprintf("%s %d %s at ₦%d on %s", titleCase(o.Action), qty, strings.ToUpper(o.Outcome), px/100, m.Slug),
			map[string]any{"orderId": o.ID, "tradeId": tradeID, "marketId": m.ID}); err != nil {
			return nil, err
		}
		fills = append(fills, f)
	}

	if _, _, err := ledger.Post(ctx, tx, txn); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `UPDATE markets SET last_price_kobo=$2, updated_at=now() WHERE id=$1`, m.ID, price); err != nil {
		return nil, err
	}
	return fills, nil
}

// CancelOrder cancels a user's open order and releases its reservation.
func (s *Service) CancelOrder(ctx context.Context, userID, orderID uuid.UUID) (Order, error) {
	var out Order
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		var marketID uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT market_id FROM orders WHERE id=$1 AND user_id=$2`, orderID, userID).Scan(&marketID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.NotFound("order")
			}
			return err
		}
		m, err := lockMarket(ctx, tx, marketID) // same lock order as matching
		if err != nil {
			return err
		}
		o, err := scanOrder(tx.QueryRow(ctx, `SELECT `+orderCols+` FROM orders WHERE id=$1 FOR UPDATE`, orderID))
		if err != nil {
			return err
		}
		if !o.Active() {
			return apperr.Conflict("order_not_open", "this order is already %s", o.Status)
		}
		if err := s.cancelLocked(ctx, tx, &o, m, "cancelled by user"); err != nil {
			return err
		}
		out = o
		return nil
	})
	return out, err
}

// cancelLocked cancels an order whose market row is already locked by tx.
func (s *Service) cancelLocked(ctx context.Context, tx pgx.Tx, o *Order, m market, reason string) error {
	if o.Action == "buy" && o.ReservedKobo > 0 {
		w, err := ledger.GetWallet(ctx, tx, o.UserID)
		if err != nil {
			return err
		}
		if _, _, err := ledger.Post(ctx, tx, ledger.Txn{
			Kind: "order_release", ReferenceType: "order", ReferenceID: &o.ID, Description: "Order cancelled: " + reason,
			Entries:     []ledger.Entry{{AccountID: w.Reserved, Amount: -o.ReservedKobo}, {AccountID: w.Available, Amount: o.ReservedKobo}},
			UserRecords: []ledger.UserRecord{{UserID: o.UserID, Kind: "order_release", Amount: o.ReservedKobo, Description: fmt.Sprintf("Order cancelled on %s: %s", m.Slug, reason)}},
		}); err != nil {
			return err
		}
	}
	if o.Action == "sell" && o.Remaining() > 0 {
		col := o.Outcome + "_reserved"
		if _, err := tx.Exec(ctx, `UPDATE positions SET `+col+` = `+col+` - $3, updated_at=now() WHERE user_id=$1 AND market_id=$2`,
			o.UserID, o.MarketID, o.Remaining()); err != nil {
			return err
		}
	}
	o.ReservedKobo = 0
	o.Status = "cancelled"
	o.CancelReason = &reason
	_, err := tx.Exec(ctx, `UPDATE orders SET status='cancelled', reserved_kobo=0, cancel_reason=$2, updated_at=now() WHERE id=$1`, o.ID, reason)
	return err
}

// cancelAllForMarket cancels every resting order (used when trading closes).
func (s *Service) cancelAllForMarket(ctx context.Context, tx pgx.Tx, m market, reason string) (int, error) {
	rows, err := tx.Query(ctx, `SELECT `+orderCols+` FROM orders WHERE market_id=$1 AND status IN ('open','partially_filled') ORDER BY seq FOR UPDATE`, m.ID)
	if err != nil {
		return 0, err
	}
	orders, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Order, error) { return scanOrder(r) })
	if err != nil {
		return 0, err
	}
	for i := range orders {
		if err := s.cancelLocked(ctx, tx, &orders[i], m, reason); err != nil {
			return 0, err
		}
	}
	return len(orders), nil
}

func fillsForOrder(ctx context.Context, q db.Querier, orderID uuid.UUID) ([]Fill, error) {
	rows, err := q.Query(ctx, `SELECT id, order_id, trade_id, market_id, action, outcome, price_kobo, quantity, fee_kobo, is_taker, created_at
		FROM order_fills WHERE order_id=$1 ORDER BY created_at, id`, orderID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanFill)
}

func scanFill(r pgx.CollectableRow) (Fill, error) {
	var f Fill
	err := r.Scan(&f.ID, &f.OrderID, &f.TradeID, &f.MarketID, &f.Action, &f.Outcome, &f.PriceKobo, &f.Quantity, &f.FeeKobo, &f.IsTaker, &f.CreatedAt)
	return f, err
}

func notify(ctx context.Context, q db.Querier, userID uuid.UUID, kind, title, body string, data map[string]any) error {
	b, err := json.Marshal(data)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `INSERT INTO notifications (id, user_id, kind, title, body, data) VALUES ($1,$2,$3,$4,$5,$6)`,
		uuid.New(), userID, kind, title, body, b)
	return err
}

func riskAlert(ctx context.Context, q db.Querier, kind, severity string, userID, marketID *uuid.UUID, details map[string]any) error {
	b, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `INSERT INTO risk_alerts (id, kind, severity, user_id, market_id, details) VALUES ($1,$2,$3,$4,$5,$6)`,
		uuid.New(), kind, severity, userID, marketID, b)
	return err
}

func titleCase(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}
