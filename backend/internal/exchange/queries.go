package exchange

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *Service) ListOrders(ctx context.Context, userID uuid.UUID, onlyOpen bool, limit int) ([]Order, error) {
	q := `SELECT ` + orderCols + ` FROM orders WHERE user_id=$1`
	if onlyOpen {
		q += ` AND status IN ('open','partially_filled')`
	}
	q += ` ORDER BY created_at DESC LIMIT $2`
	rows, err := s.pool.Query(ctx, q, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Order, error) { return scanOrder(r) })
}

func (s *Service) ListFills(ctx context.Context, userID uuid.UUID, limit int) ([]Fill, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, order_id, trade_id, market_id, action, outcome, price_kobo, quantity, fee_kobo, is_taker, created_at
		FROM order_fills WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanFill)
}

type Position struct {
	MarketID          uuid.UUID `json:"marketId"`
	Slug              string    `json:"slug"`
	Question          string    `json:"question"`
	MarketStatus      string    `json:"marketStatus"`
	Outcome           string    `json:"outcome"`
	Quantity          int       `json:"quantity"`
	Reserved          int       `json:"reservedForSale"`
	CostKobo          int64     `json:"costKobo"`
	AvgPriceKobo      int64     `json:"avgPriceKobo"`
	MarkPriceKobo     *int64    `json:"markPriceKobo"` // last traded price in this outcome
	MarketValueKobo   *int64    `json:"marketValueKobo"`
	UnrealizedPnlKobo *int64    `json:"unrealizedPnlKobo"`
}

type PositionSummary struct {
	Open            []Position `json:"open"`
	RealizedPnlKobo int64      `json:"realizedPnlKobo"`
	Settled         []Settled  `json:"settled"`
}

type Settled struct {
	MarketID        uuid.UUID `json:"marketId"`
	Slug            string    `json:"slug"`
	Question        string    `json:"question"`
	Status          string    `json:"status"`
	RealizedPnlKobo int64     `json:"realizedPnlKobo"`
}

func (s *Service) Positions(ctx context.Context, userID uuid.UUID) (PositionSummary, error) {
	sum := PositionSummary{Open: []Position{}, Settled: []Settled{}}
	rows, err := s.pool.Query(ctx, `SELECT p.market_id, m.slug, m.question, m.status, m.settlement_value_kobo, m.last_price_kobo,
			p.yes_qty, p.no_qty, p.yes_reserved, p.no_reserved, p.yes_cost_kobo, p.no_cost_kobo, p.realized_pnl_kobo
		FROM positions p JOIN markets m ON m.id = p.market_id WHERE p.user_id=$1 ORDER BY m.closes_at`, userID)
	if err != nil {
		return sum, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			mid                    uuid.UUID
			slug, question, status string
			settle                 int64
			last                   *int64
			yq, nq, yr, nr         int
			yc, nc, realized       int64
		)
		if err := rows.Scan(&mid, &slug, &question, &status, &settle, &last, &yq, &nq, &yr, &nr, &yc, &nc, &realized); err != nil {
			return sum, err
		}
		sum.RealizedPnlKobo += realized
		if status == "resolved_yes" || status == "resolved_no" || status == "cancelled" {
			if realized != 0 || yq+nq > 0 {
				sum.Settled = append(sum.Settled, Settled{MarketID: mid, Slug: slug, Question: question, Status: status, RealizedPnlKobo: realized})
			}
			continue
		}
		for _, side := range []struct {
			outcome  string
			qty, res int
			cost     int64
		}{{"yes", yq, yr, yc}, {"no", nq, nr, nc}} {
			if side.qty == 0 {
				continue
			}
			p := Position{MarketID: mid, Slug: slug, Question: question, MarketStatus: status, Outcome: side.outcome,
				Quantity: side.qty, Reserved: side.res, CostKobo: side.cost, AvgPriceKobo: side.cost / int64(side.qty)}
			if last != nil {
				mark := *last
				if side.outcome == "no" {
					mark = settle - *last
				}
				value := mark * int64(side.qty)
				pnl := value - side.cost
				p.MarkPriceKobo, p.MarketValueKobo, p.UnrealizedPnlKobo = &mark, &value, &pnl
			}
			sum.Open = append(sum.Open, p)
		}
	}
	return sum, rows.Err()
}

type WalletTxn struct {
	ID          uuid.UUID `json:"id"`
	Kind        string    `json:"kind"`
	AmountKobo  int64     `json:"amountKobo"`
	Description string    `json:"description"`
	CreatedAt   time.Time `json:"createdAt"`
}

func (s *Service) WalletHistory(ctx context.Context, userID uuid.UUID, limit int) ([]WalletTxn, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, kind, amount_kobo, description, created_at FROM transactions
		WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (WalletTxn, error) {
		var t WalletTxn
		err := r.Scan(&t.ID, &t.Kind, &t.AmountKobo, &t.Description, &t.CreatedAt)
		return t, err
	})
}

type Notification struct {
	ID        uuid.UUID  `json:"id"`
	Kind      string     `json:"kind"`
	Title     string     `json:"title"`
	Body      string     `json:"body"`
	ReadAt    *time.Time `json:"readAt"`
	CreatedAt time.Time  `json:"createdAt"`
}

func (s *Service) Notifications(ctx context.Context, userID uuid.UUID, limit int) ([]Notification, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, kind, title, body, read_at, created_at FROM notifications
		WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Notification, error) {
		var n Notification
		err := r.Scan(&n.ID, &n.Kind, &n.Title, &n.Body, &n.ReadAt, &n.CreatedAt)
		return n, err
	})
}

// MarkNotificationsRead marks every unread notification for the user as read.
func (s *Service) MarkNotificationsRead(ctx context.Context, userID uuid.UUID) (int64, error) {
	tag, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at = now() WHERE user_id=$1 AND read_at IS NULL`, userID)
	return tag.RowsAffected(), err
}
