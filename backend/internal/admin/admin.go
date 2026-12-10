// Package admin provides read models for the administration dashboard.
package admin

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/audit"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

type Service struct{ pool *pgxpool.Pool }

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

type UserRow struct {
	ID            uuid.UUID `json:"id"`
	Email         string    `json:"email"`
	DisplayName   string    `json:"displayName"`
	Status        string    `json:"status"`
	Roles         []string  `json:"roles"`
	AvailableKobo int64     `json:"availableKobo"`
	ReservedKobo  int64     `json:"reservedKobo"`
	CreatedAt     time.Time `json:"createdAt"`
}

func (s *Service) Users(ctx context.Context, query string, limit int) ([]UserRow, error) {
	rows, err := s.pool.Query(ctx, `SELECT u.id, u.email, p.display_name, u.status,
			COALESCE((SELECT array_agg(role_name ORDER BY role_name) FROM user_roles WHERE user_id=u.id), '{}'),
			COALESCE(a.balance_kobo,0), COALESCE(r.balance_kobo,0), u.created_at
		FROM users u JOIN user_profiles p ON p.user_id=u.id
		LEFT JOIN wallets w ON w.user_id=u.id
		LEFT JOIN ledger_accounts a ON a.id=w.available_account_id
		LEFT JOIN ledger_accounts r ON r.id=w.reserved_account_id
		WHERE $1 = '' OR u.email ILIKE '%' || $1 || '%' OR p.display_name ILIKE '%' || $1 || '%'
		ORDER BY u.created_at DESC LIMIT $2`, query, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (UserRow, error) {
		var u UserRow
		err := r.Scan(&u.ID, &u.Email, &u.DisplayName, &u.Status, &u.Roles, &u.AvailableKobo, &u.ReservedKobo, &u.CreatedAt)
		return u, err
	})
}

// SetUserStatus suspends or reactivates an account (revoking sessions on suspension).
func (s *Service) SetUserStatus(ctx context.Context, actor, userID uuid.UUID, status, reason, ip string) error {
	if status != "active" && status != "suspended" {
		return apperr.Invalid("status must be active or suspended")
	}
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE users SET status=$2, updated_at=now() WHERE id=$1`, userID, status)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return apperr.NotFound("user")
		}
		if status == "suspended" {
			if _, err := tx.Exec(ctx, `UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, userID); err != nil {
				return err
			}
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "user.status_" + status, EntityType: "user", EntityID: userID.String(), IP: ip,
			Details: map[string]any{"reason": reason}})
	})
}

type RiskAlert struct {
	ID        uuid.UUID       `json:"id"`
	Kind      string          `json:"kind"`
	Severity  string          `json:"severity"`
	UserID    *uuid.UUID      `json:"userId"`
	MarketID  *uuid.UUID      `json:"marketId"`
	Details   json.RawMessage `json:"details"`
	Status    string          `json:"status"`
	CreatedAt time.Time       `json:"createdAt"`
}

func (s *Service) RiskAlerts(ctx context.Context, status string, limit int) ([]RiskAlert, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, kind, severity, user_id, market_id, details, status, created_at FROM risk_alerts
		WHERE $1 = '' OR status = $1 ORDER BY created_at DESC LIMIT $2`, status, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (RiskAlert, error) {
		var a RiskAlert
		err := r.Scan(&a.ID, &a.Kind, &a.Severity, &a.UserID, &a.MarketID, &a.Details, &a.Status, &a.CreatedAt)
		return a, err
	})
}

func (s *Service) ReviewRiskAlert(ctx context.Context, actor, id uuid.UUID, status, ip string) error {
	if status != "reviewed" && status != "dismissed" {
		return apperr.Invalid("status must be reviewed or dismissed")
	}
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE risk_alerts SET status=$2, reviewed_by=$3 WHERE id=$1`, id, status, actor)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return apperr.NotFound("risk alert")
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "risk_alert." + status, EntityType: "risk_alert", EntityID: id.String(), IP: ip})
	})
}

type AuditRow struct {
	ID         int64           `json:"id"`
	ActorID    *uuid.UUID      `json:"actorId"`
	Action     string          `json:"action"`
	EntityType string          `json:"entityType"`
	EntityID   string          `json:"entityId"`
	Details    json.RawMessage `json:"details"`
	IP         *string         `json:"ip"`
	CreatedAt  time.Time       `json:"createdAt"`
}

func (s *Service) AuditLog(ctx context.Context, entityType, entityID string, limit int) ([]AuditRow, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, actor_id, action, entity_type, entity_id, details, ip, created_at FROM audit_logs
		WHERE ($1 = '' OR entity_type = $1) AND ($2 = '' OR entity_id = $2) ORDER BY id DESC LIMIT $3`, entityType, entityID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (AuditRow, error) {
		var a AuditRow
		err := r.Scan(&a.ID, &a.ActorID, &a.Action, &a.EntityType, &a.EntityID, &a.Details, &a.IP, &a.CreatedAt)
		return a, err
	})
}

type LedgerTxnRow struct {
	ID          uuid.UUID `json:"id"`
	Kind        string    `json:"kind"`
	Description string    `json:"description"`
	GrossKobo   int64     `json:"grossKobo"` // sum of positive legs
	Entries     int       `json:"entries"`
	CreatedAt   time.Time `json:"createdAt"`
}

func (s *Service) LedgerTransactions(ctx context.Context, kind string, limit int) ([]LedgerTxnRow, error) {
	rows, err := s.pool.Query(ctx, `SELECT t.id, t.kind, t.description, COALESCE(SUM(e.amount_kobo) FILTER (WHERE e.amount_kobo > 0),0), count(e.id)::int, t.created_at
		FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id=t.id
		WHERE $1 = '' OR t.kind = $1 GROUP BY t.id ORDER BY t.created_at DESC LIMIT $2`, kind, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (LedgerTxnRow, error) {
		var t LedgerTxnRow
		err := r.Scan(&t.ID, &t.Kind, &t.Description, &t.GrossKobo, &t.Entries, &t.CreatedAt)
		return t, err
	})
}

type SettlementRow struct {
	MarketID         uuid.UUID `json:"marketId"`
	Slug             string    `json:"slug"`
	Outcome          string    `json:"outcome"`
	WinningContracts int64     `json:"winningContracts"`
	TotalPaidKobo    int64     `json:"totalPaidKobo"`
	ProposedBy       uuid.UUID `json:"proposedBy"`
	ApprovedBy       uuid.UUID `json:"approvedBy"`
	SettledAt        time.Time `json:"settledAt"`
}

func (s *Service) Settlements(ctx context.Context, limit int) ([]SettlementRow, error) {
	rows, err := s.pool.Query(ctx, `SELECT s.market_id, m.slug, s.outcome, s.winning_contracts, s.total_paid_kobo, r.proposed_by, r.decided_by, s.settled_at
		FROM settlements s JOIN markets m ON m.id=s.market_id JOIN market_resolutions r ON r.id=s.resolution_id
		ORDER BY s.settled_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (SettlementRow, error) {
		var x SettlementRow
		err := r.Scan(&x.MarketID, &x.Slug, &x.Outcome, &x.WinningContracts, &x.TotalPaidKobo, &x.ProposedBy, &x.ApprovedBy, &x.SettledAt)
		return x, err
	})
}

type DisputeRow struct {
	ID        uuid.UUID `json:"id"`
	MarketID  uuid.UUID `json:"marketId"`
	Slug      string    `json:"slug"`
	UserID    uuid.UUID `json:"userId"`
	Reason    string    `json:"reason"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
}

func (s *Service) Disputes(ctx context.Context, status string, limit int) ([]DisputeRow, error) {
	rows, err := s.pool.Query(ctx, `SELECT d.id, d.market_id, m.slug, d.user_id, d.reason, d.status, d.created_at
		FROM market_disputes d JOIN markets m ON m.id=d.market_id WHERE $1 = '' OR d.status=$1 ORDER BY d.created_at DESC LIMIT $2`, status, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DisputeRow, error) {
		var d DisputeRow
		err := r.Scan(&d.ID, &d.MarketID, &d.Slug, &d.UserID, &d.Reason, &d.Status, &d.CreatedAt)
		return d, err
	})
}

type Analytics struct {
	TotalUsers         int64            `json:"totalUsers"`
	DailyActiveUsers   int64            `json:"dailyActiveUsers"`
	MonthlyActiveUsers int64            `json:"monthlyActiveUsers"`
	TotalMarkets       int64            `json:"totalMarkets"`
	ActiveMarkets      int64            `json:"activeMarkets"`
	TotalTrades        int64            `json:"totalTrades"`
	VolumeContracts    int64            `json:"volumeContracts"`
	VolumeKobo         int64            `json:"volumeKobo"`
	FeeRevenueKobo     int64            `json:"feeRevenueKobo"` // simulated (virtual credits)
	AvgOrderSize       float64          `json:"avgOrderSizeContracts"`
	RestingLiquidity   int64            `json:"restingContracts"`
	Retention30d       *float64         `json:"retention30d"` // share of users registered 30–60 days ago active in last 30 days
	TopMarkets         []TopMarket      `json:"topMarkets"`
	VolumeByCategory   map[string]int64 `json:"volumeByCategoryContracts"`
}

type TopMarket struct {
	Slug            string `json:"slug"`
	VolumeContracts int64  `json:"volumeContracts"`
	Traders         int64  `json:"traders"`
}

// Analytics counts activity from orders/sessions. "Active" = placed an order or logged in.
func (s *Service) Analytics(ctx context.Context) (Analytics, error) {
	var a Analytics
	err := s.pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM users),
		(SELECT count(DISTINCT user_id) FROM (SELECT user_id FROM orders WHERE created_at > now() - interval '1 day'
			UNION SELECT user_id FROM user_sessions WHERE created_at > now() - interval '1 day') d),
		(SELECT count(DISTINCT user_id) FROM (SELECT user_id FROM orders WHERE created_at > now() - interval '30 days'
			UNION SELECT user_id FROM user_sessions WHERE created_at > now() - interval '30 days') d),
		(SELECT count(*) FROM markets),
		(SELECT count(*) FROM markets WHERE status = 'open'),
		(SELECT count(*) FROM trades),
		(SELECT COALESCE(SUM(quantity),0) FROM trades),
		(SELECT COALESCE(SUM(quantity * yes_price_kobo),0) FROM trades),
		(SELECT balance_kobo FROM ledger_accounts WHERE code = 'system:fee_revenue'),
		(SELECT COALESCE(AVG(quantity),0)::float8 FROM orders),
		(SELECT COALESCE(SUM(quantity - filled_quantity),0) FROM orders WHERE status IN ('open','partially_filled'))`).
		Scan(&a.TotalUsers, &a.DailyActiveUsers, &a.MonthlyActiveUsers, &a.TotalMarkets, &a.ActiveMarkets, &a.TotalTrades,
			&a.VolumeContracts, &a.VolumeKobo, &a.FeeRevenueKobo, &a.AvgOrderSize, &a.RestingLiquidity)
	if err != nil {
		return a, err
	}
	err = s.pool.QueryRow(ctx, `WITH cohort AS (SELECT id FROM users WHERE created_at BETWEEN now() - interval '60 days' AND now() - interval '30 days')
		SELECT CASE WHEN (SELECT count(*) FROM cohort) = 0 THEN NULL ELSE
			(SELECT count(DISTINCT user_id) FROM user_sessions WHERE user_id IN (SELECT id FROM cohort) AND created_at > now() - interval '30 days')::float8
			/ (SELECT count(*) FROM cohort) END`).Scan(&a.Retention30d)
	if err != nil {
		return a, err
	}
	rows, err := s.pool.Query(ctx, `SELECT m.slug, COALESCE(SUM(t.quantity),0), (SELECT count(DISTINCT user_id) FROM order_fills f WHERE f.market_id=m.id)
		FROM markets m LEFT JOIN trades t ON t.market_id=m.id GROUP BY m.id ORDER BY 2 DESC LIMIT 10`)
	if err != nil {
		return a, err
	}
	a.TopMarkets, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (TopMarket, error) {
		var t TopMarket
		err := r.Scan(&t.Slug, &t.VolumeContracts, &t.Traders)
		return t, err
	})
	if err != nil {
		return a, err
	}
	a.VolumeByCategory = map[string]int64{}
	rows, err = s.pool.Query(ctx, `SELECT m.category_id, COALESCE(SUM(t.quantity),0) FROM markets m LEFT JOIN trades t ON t.market_id=m.id GROUP BY 1`)
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var c string
		var v int64
		if err := rows.Scan(&c, &v); err != nil {
			return a, err
		}
		a.VolumeByCategory[c] = v
	}
	return a, rows.Err()
}
