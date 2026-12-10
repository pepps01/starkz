package exchange

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/starz/exchange/internal/audit"
	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

// CloseTrading stops trading and cancels every resting order.
func (s *Service) CloseTrading(ctx context.Context, actor uuid.UUID, marketID uuid.UUID, ip string) error {
	return s.closeTrading(ctx, &actor, marketID, ip, "trading closed")
}

// CloseExpired closes trading on every open or paused market whose closes_at has
// passed. It is run periodically by the API server; the audit entry has no actor.
// It returns the number of markets closed.
func (s *Service) CloseExpired(ctx context.Context) (int, error) {
	rows, err := s.pool.Query(ctx, `SELECT id FROM markets WHERE status IN ('open','paused') AND closes_at <= now()`)
	if err != nil {
		return 0, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return 0, err
	}
	closed := 0
	for _, id := range ids {
		err := s.closeTrading(ctx, nil, id, "", "market close time reached")
		if e, ok := apperr.As(err); ok && e.Code == "invalid_transition" {
			continue // closed or resolved concurrently by an admin
		}
		if err != nil {
			return closed, fmt.Errorf("auto-close market %s: %w", id, err)
		}
		closed++
	}
	return closed, nil
}

func (s *Service) closeTrading(ctx context.Context, actor *uuid.UUID, marketID uuid.UUID, ip, reason string) error {
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		if m.Status != "open" && m.Status != "paused" {
			return apperr.Conflict("invalid_transition", "cannot close a market that is %s", m.Status)
		}
		n, err := s.cancelAllForMarket(ctx, tx, m, reason)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET status='closed', updated_at=now() WHERE id=$1`, m.ID); err != nil {
			return err
		}
		details := map[string]any{"from": m.Status, "ordersCancelled": n}
		if actor == nil {
			details["via"] = "scheduler"
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: actor, Action: "market.close", EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: details})
	})
}

type ProposeInput struct {
	Outcome     string `json:"outcome"`
	EvidenceURL string `json:"evidenceUrl"`
	Notes       string `json:"notes"`
}

// ProposeResolution records a proposed outcome and moves the market under review.
func (s *Service) ProposeResolution(ctx context.Context, actor, marketID uuid.UUID, in ProposeInput, ip string) (uuid.UUID, error) {
	in.Outcome = strings.ToLower(in.Outcome)
	if in.Outcome != "yes" && in.Outcome != "no" {
		return uuid.Nil, apperr.Invalid("outcome must be yes or no")
	}
	if in.EvidenceURL != "" && !strings.HasPrefix(in.EvidenceURL, "https://") {
		return uuid.Nil, apperr.Invalid("evidenceUrl must be an https link")
	}
	id := uuid.New()
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		if m.Status == "open" || m.Status == "paused" {
			if _, err := s.cancelAllForMarket(ctx, tx, m, "trading closed for resolution"); err != nil {
				return err
			}
		} else if m.Status != "closed" {
			return apperr.Conflict("invalid_transition", "a %s market cannot be put under review", m.Status)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO market_resolutions (id, market_id, outcome, evidence_url, notes, proposed_by)
			VALUES ($1,$2,$3,NULLIF($4,''),$5,$6)`, id, m.ID, in.Outcome, in.EvidenceURL, in.Notes, actor); err != nil {
			if db.IsUniqueViolation(err) {
				return apperr.Conflict("resolution_pending", "a resolution is already awaiting review")
			}
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET status='under_review', updated_at=now() WHERE id=$1`, m.ID); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.resolution_proposed", EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: map[string]any{"resolutionId": id, "outcome": in.Outcome, "evidenceUrl": in.EvidenceURL}})
	})
	return id, err
}

type SettlementResult struct {
	MarketID         uuid.UUID `json:"marketId"`
	Outcome          string    `json:"outcome"`
	WinningContracts int64     `json:"winningContracts"`
	TotalPaidKobo    int64     `json:"totalPaidKobo"`
	Holders          int       `json:"holders"`
}

// ApproveResolution finalises the proposed outcome and settles every position.
// Two-person rule: the approver must differ from both the proposer and the market creator.
func (s *Service) ApproveResolution(ctx context.Context, actor, marketID uuid.UUID, note, ip string) (SettlementResult, error) {
	var res SettlementResult
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		if m.Status != "under_review" {
			return apperr.Conflict("invalid_transition", "market is %s, not under review", m.Status)
		}
		var resID, proposer uuid.UUID
		var outcome string
		err = tx.QueryRow(ctx, `SELECT id, proposed_by, outcome FROM market_resolutions WHERE market_id=$1 AND status='proposed' FOR UPDATE`, m.ID).
			Scan(&resID, &proposer, &outcome)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.Conflict("no_proposal", "there is no proposed resolution to approve")
		}
		if err != nil {
			return err
		}
		if actor == proposer {
			return apperr.Forbidden("the proposer cannot approve their own resolution")
		}
		if actor == m.CreatedBy {
			return apperr.Forbidden("the market's creator cannot approve its resolution")
		}
		var openDisputes int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM market_disputes WHERE market_id=$1 AND status='open'`, m.ID).Scan(&openDisputes); err != nil {
			return err
		}
		if openDisputes > 0 {
			return apperr.Conflict("open_disputes", "%d open dispute(s) must be reviewed before approval", openDisputes)
		}

		res, err = s.settle(ctx, tx, m, outcome)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE market_resolutions SET status='approved', decided_by=$2, decided_at=now(), decision_note=$3 WHERE id=$1`,
			resID, actor, note); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO settlements (id, market_id, resolution_id, outcome, winning_contracts, total_paid_kobo)
			VALUES ($1,$2,$3,$4,$5,$6)`, uuid.New(), m.ID, resID, outcome, res.WinningContracts, res.TotalPaidKobo); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET status=$2, updated_at=now() WHERE id=$1`, m.ID, "resolved_"+outcome); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.resolution_approved", EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: map[string]any{"resolutionId": resID, "outcome": outcome, "proposedBy": proposer, "totalPaidKobo": res.TotalPaidKobo,
				"winningContracts": res.WinningContracts, "holders": res.Holders}})
	})
	return res, err
}

// settle pays S per winning contract out of escrow and closes all positions.
func (s *Service) settle(ctx context.Context, tx pgx.Tx, m market, outcome string) (SettlementResult, error) {
	res := SettlementResult{MarketID: m.ID, Outcome: outcome}
	if _, err := s.cancelAllForMarket(ctx, tx, m, "market settled"); err != nil {
		return res, err
	}
	escrow, err := ledger.MarketEscrow(ctx, tx, m.ID)
	if err != nil {
		return res, err
	}
	rows, err := tx.Query(ctx, `SELECT user_id, yes_qty, no_qty, yes_cost_kobo, no_cost_kobo FROM positions
		WHERE market_id=$1 AND (yes_qty > 0 OR no_qty > 0) ORDER BY user_id FOR UPDATE`, m.ID)
	if err != nil {
		return res, err
	}
	type pos struct {
		user            uuid.UUID
		yes, no         int64
		yesCost, noCost int64
	}
	var all []pos
	for rows.Next() {
		var p pos
		if err := rows.Scan(&p.user, &p.yes, &p.no, &p.yesCost, &p.noCost); err != nil {
			rows.Close()
			return res, err
		}
		all = append(all, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}

	txn := ledger.Txn{Kind: "settlement", ReferenceType: "market", ReferenceID: &m.ID,
		IdempotencyKey: "settlement:" + m.ID.String(), Description: fmt.Sprintf("Settlement of %s: %s", m.Slug, strings.ToUpper(outcome))}
	for _, p := range all {
		winning := p.yes
		if outcome == "no" {
			winning = p.no
		}
		payout := winning * m.Settlement
		if payout > 0 {
			w, err := ledger.GetWallet(ctx, tx, p.user)
			if err != nil {
				return res, err
			}
			txn.Entries = append(txn.Entries, ledger.Entry{AccountID: escrow, Amount: -payout}, ledger.Entry{AccountID: w.Available, Amount: payout})
			txn.UserRecords = append(txn.UserRecords, ledger.UserRecord{UserID: p.user, Kind: "settlement", Amount: payout,
				Description: fmt.Sprintf("%s resolved %s: %d winning contracts", m.Slug, strings.ToUpper(outcome), winning)})
			res.WinningContracts += winning
			res.TotalPaidKobo += payout
			res.Holders++
		}
		pnl := payout - p.yesCost - p.noCost
		if _, err := tx.Exec(ctx, `UPDATE positions SET yes_qty=0, no_qty=0, yes_reserved=0, no_reserved=0, yes_cost_kobo=0, no_cost_kobo=0,
			realized_pnl_kobo = realized_pnl_kobo + $3, updated_at=now() WHERE user_id=$1 AND market_id=$2`, p.user, m.ID, pnl); err != nil {
			return res, err
		}
		if err := notify(ctx, tx, p.user, "settlement", "Market settled",
			fmt.Sprintf("%s resolved %s. You received ₦%d.", m.Slug, strings.ToUpper(outcome), payout/100),
			map[string]any{"marketId": m.ID, "payoutKobo": payout}); err != nil {
			return res, err
		}
	}
	if _, dup, err := ledger.Post(ctx, tx, txn); err != nil {
		return res, err
	} else if dup {
		return res, apperr.Conflict("already_settled", "this market has already been settled")
	}
	// Escrow must now be exactly empty; anything else means the books are wrong.
	var left int64
	if err := tx.QueryRow(ctx, `SELECT balance_kobo FROM ledger_accounts WHERE id=$1`, escrow).Scan(&left); err != nil {
		return res, err
	}
	if left != 0 {
		return res, fmt.Errorf("settlement invariant violated: escrow for %s holds %d kobo after payout", m.Slug, left)
	}
	return res, nil
}

// RejectResolution returns a market under review to closed so a new proposal can be made.
func (s *Service) RejectResolution(ctx context.Context, actor, marketID uuid.UUID, note, ip string) error {
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		if m.Status != "under_review" {
			return apperr.Conflict("invalid_transition", "market is %s, not under review", m.Status)
		}
		var resID, proposer uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id, proposed_by FROM market_resolutions WHERE market_id=$1 AND status='proposed' FOR UPDATE`, m.ID).
			Scan(&resID, &proposer); err != nil {
			return apperr.Conflict("no_proposal", "there is no proposed resolution")
		}
		if actor == proposer {
			return apperr.Forbidden("the proposer cannot review their own resolution")
		}
		if _, err := tx.Exec(ctx, `UPDATE market_resolutions SET status='rejected', decided_by=$2, decided_at=now(), decision_note=$3 WHERE id=$1`,
			resID, actor, note); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET status='closed', updated_at=now() WHERE id=$1`, m.ID); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.resolution_rejected", EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: map[string]any{"resolutionId": resID, "note": note}})
	})
}

// CancelMarket voids a market. Only allowed before any trade: refund policy for a
// market with positions is an open regulatory/product question (see docs).
func (s *Service) CancelMarket(ctx context.Context, actor, marketID uuid.UUID, reason, ip string) error {
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		switch m.Status {
		case "resolved_yes", "resolved_no", "cancelled":
			return apperr.Conflict("invalid_transition", "market is already final (%s)", m.Status)
		}
		var trades int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM trades WHERE market_id=$1`, m.ID).Scan(&trades); err != nil {
			return err
		}
		if trades > 0 {
			return apperr.Conflict("market_has_trades", "markets with trades must be resolved; void-market refunds are not yet supported")
		}
		n, err := s.cancelAllForMarket(ctx, tx, m, "market cancelled")
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET status='cancelled', updated_at=now() WHERE id=$1`, m.ID); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.cancel", EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: map[string]any{"reason": reason, "ordersCancelled": n}})
	})
}

// ---- disputes ----

func (s *Service) FileDispute(ctx context.Context, userID, marketID uuid.UUID, reason string) (uuid.UUID, error) {
	reason = strings.TrimSpace(reason)
	if n := len([]rune(reason)); n < 10 || n > 2000 {
		return uuid.Nil, apperr.Invalid("reason must be 10–2000 characters")
	}
	id := uuid.New()
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		if m.Status != "under_review" {
			return apperr.Conflict("not_under_review", "disputes can only be filed while a resolution is under review")
		}
		var held int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM order_fills WHERE market_id=$1 AND user_id=$2`, m.ID, userID).Scan(&held); err != nil {
			return err
		}
		if held == 0 {
			return apperr.Forbidden("only traders in this market can file a dispute")
		}
		if _, err := tx.Exec(ctx, `INSERT INTO market_disputes (id, market_id, user_id, reason) VALUES ($1,$2,$3,$4)`, id, m.ID, userID, reason); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &userID, Action: "market.dispute_filed", EntityType: "market", EntityID: m.ID.String(),
			Details: map[string]any{"disputeId": id}})
	})
	return id, err
}

// ReviewDispute upholds (rejecting the pending resolution) or dismisses a dispute.
func (s *Service) ReviewDispute(ctx context.Context, actor, disputeID uuid.UUID, uphold bool, note, ip string) error {
	var marketID uuid.UUID
	if err := s.pool.QueryRow(ctx, `SELECT market_id FROM market_disputes WHERE id=$1`, disputeID).Scan(&marketID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("dispute")
		}
		return err
	}
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		m, err := lockMarket(ctx, tx, marketID)
		if err != nil {
			return err
		}
		status := "dismissed"
		if uphold {
			status = "upheld"
		}
		tag, err := tx.Exec(ctx, `UPDATE market_disputes SET status=$2, resolved_by=$3, resolved_at=now() WHERE id=$1 AND status='open'`, disputeID, status, actor)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return apperr.Conflict("dispute_closed", "this dispute has already been reviewed")
		}
		if uphold && m.Status == "under_review" {
			if _, err := tx.Exec(ctx, `UPDATE market_resolutions SET status='rejected', decided_by=$2, decided_at=now(), decision_note=$3
				WHERE market_id=$1 AND status='proposed'`, m.ID, actor, "dispute upheld: "+note); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE markets SET status='closed', updated_at=now() WHERE id=$1`, m.ID); err != nil {
				return err
			}
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.dispute_" + status, EntityType: "market", EntityID: m.ID.String(), IP: ip,
			Details: map[string]any{"disputeId": disputeID, "note": note}})
	})
}
