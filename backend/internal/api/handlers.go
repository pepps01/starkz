package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/markets"
	"github.com/starz/exchange/internal/platform/apperr"
)

// ---- auth ----

func (s *Server) register(c *gin.Context) {
	var in auth.RegisterInput
	if !bind(c, &in) {
		return
	}
	sess, err := s.auth.Register(c.Request.Context(), in, client(c))
	respond(c, http.StatusCreated, sess, err)
}

func (s *Server) login(c *gin.Context) {
	var in auth.LoginInput
	if !bind(c, &in) {
		return
	}
	sess, err := s.auth.Login(c.Request.Context(), in, client(c))
	respond(c, http.StatusOK, sess, err)
}

func (s *Server) logout(c *gin.Context) {
	respond(c, http.StatusOK, gin.H{"ok": true}, s.auth.Logout(c.Request.Context(), principal(c)))
}

func (s *Server) me(c *gin.Context) {
	u, err := s.auth.Me(c.Request.Context(), principal(c).UserID)
	respond(c, http.StatusOK, u, err)
}

func (s *Server) totpSetup(c *gin.Context) {
	out, err := s.auth.BeginTOTP(c.Request.Context(), principal(c).UserID)
	respond(c, http.StatusOK, out, err)
}

type codeBody struct {
	Code string `json:"code"`
}

func (s *Server) totpEnable(c *gin.Context) {
	var in codeBody
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"twoFactorEnabled": true}, s.auth.EnableTOTP(c.Request.Context(), principal(c).UserID, in.Code))
}

func (s *Server) totpDisable(c *gin.Context) {
	var in codeBody
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"twoFactorEnabled": false}, s.auth.DisableTOTP(c.Request.Context(), principal(c).UserID, in.Code))
}

// ---- markets (public) ----

func (s *Server) listCategories(c *gin.Context) {
	out, err := s.markets.Categories(c.Request.Context())
	respond(c, http.StatusOK, gin.H{"categories": out}, err)
}

func (s *Server) listMarkets(c *gin.Context) {
	out, err := s.markets.List(c.Request.Context(), markets.ListFilter{Category: c.Query("category"), Status: c.Query("status"), Query: c.Query("q")})
	respond(c, http.StatusOK, gin.H{"markets": out}, err)
}

func (s *Server) getMarket(c *gin.Context) {
	m, err := s.markets.Get(c.Request.Context(), c.Param("slug"), false)
	respond(c, http.StatusOK, m, err)
}

func (s *Server) marketID(c *gin.Context) (markets.Market, bool) {
	m, err := s.markets.Get(c.Request.Context(), c.Param("slug"), false)
	if err != nil {
		writeError(c, err)
		return m, false
	}
	return m, true
}

func (s *Server) getBook(c *gin.Context) {
	m, ok := s.marketID(c)
	if !ok {
		return
	}
	book, err := s.markets.Book(c.Request.Context(), m.ID, m.SettlementValueKobo, limitParam(c, 20, 100))
	respond(c, http.StatusOK, book, err)
}

func (s *Server) getTrades(c *gin.Context) {
	m, ok := s.marketID(c)
	if !ok {
		return
	}
	out, err := s.markets.RecentTrades(c.Request.Context(), m.ID, limitParam(c, 50, 200))
	respond(c, http.StatusOK, gin.H{"trades": out}, err)
}

func (s *Server) getHistory(c *gin.Context) {
	m, ok := s.marketID(c)
	if !ok {
		return
	}
	out, err := s.markets.History(c.Request.Context(), m.ID)
	respond(c, http.StatusOK, gin.H{"history": out}, err)
}

// ---- trading ----

func (s *Server) placeOrder(c *gin.Context) {
	m, ok := s.marketID(c)
	if !ok {
		return
	}
	var in exchange.PlaceOrderInput
	if !bind(c, &in) {
		return
	}
	if k := c.GetHeader("Idempotency-Key"); k != "" {
		in.ClientOrderID = k
	}
	res, err := s.exchange.PlaceOrder(c.Request.Context(), principal(c).UserID, m.ID, in)
	status := http.StatusCreated
	if res.Duplicate {
		status = http.StatusOK
	}
	respond(c, status, res, err)
}

func (s *Server) replaceOrder(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in exchange.PlaceOrderInput
	if !bind(c, &in) {
		return
	}
	if k := c.GetHeader("Idempotency-Key"); k != "" {
		in.ClientOrderID = k
	}
	res, err := s.exchange.ReplaceOrder(c.Request.Context(), principal(c).UserID, id, in)
	respond(c, http.StatusCreated, res, err)
}

func (s *Server) cancelOrder(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	o, err := s.exchange.CancelOrder(c.Request.Context(), principal(c).UserID, id)
	respond(c, http.StatusOK, o, err)
}

func (s *Server) myOrders(c *gin.Context) {
	out, err := s.exchange.ListOrders(c.Request.Context(), principal(c).UserID, c.Query("status") == "open", limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"orders": out}, err)
}

func (s *Server) myFills(c *gin.Context) {
	out, err := s.exchange.ListFills(c.Request.Context(), principal(c).UserID, limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"fills": out}, err)
}

func (s *Server) myPositions(c *gin.Context) {
	out, err := s.exchange.Positions(c.Request.Context(), principal(c).UserID)
	respond(c, http.StatusOK, out, err)
}

func (s *Server) myNotifications(c *gin.Context) {
	out, err := s.exchange.Notifications(c.Request.Context(), principal(c).UserID, limitParam(c, 50, 200))
	respond(c, http.StatusOK, gin.H{"notifications": out}, err)
}

func (s *Server) readNotifications(c *gin.Context) {
	n, err := s.exchange.MarkNotificationsRead(c.Request.Context(), principal(c).UserID)
	respond(c, http.StatusOK, gin.H{"marked": n}, err)
}

func (s *Server) wallet(c *gin.Context) {
	b, err := ledger.GetBalances(c.Request.Context(), s.pool, principal(c).UserID)
	respond(c, http.StatusOK, gin.H{"mode": "virtual", "availableKobo": b.AvailableKobo, "reservedKobo": b.ReservedKobo,
		"note": "Virtual credits only. Real-money deposits and withdrawals are disabled pending regulatory approval."}, err)
}

func (s *Server) walletTxns(c *gin.Context) {
	out, err := s.exchange.WalletHistory(c.Request.Context(), principal(c).UserID, limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"transactions": out}, err)
}

func (s *Server) fileDispute(c *gin.Context) {
	m, ok := s.marketID(c)
	if !ok {
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	if !bind(c, &in) {
		return
	}
	id, err := s.exchange.FileDispute(c.Request.Context(), principal(c).UserID, m.ID, in.Reason)
	respond(c, http.StatusCreated, gin.H{"id": id}, err)
}

// ---- admin: markets ----

func (s *Server) adminListMarkets(c *gin.Context) {
	out, err := s.markets.List(c.Request.Context(), markets.ListFilter{Category: c.Query("category"), Status: c.Query("status"), Query: c.Query("q"), Admin: true})
	respond(c, http.StatusOK, gin.H{"markets": out}, err)
}

func (s *Server) adminCreateMarket(c *gin.Context) {
	var in markets.MarketInput
	if !bind(c, &in) {
		return
	}
	id, err := s.markets.Create(c.Request.Context(), principal(c).UserID, in, c.ClientIP())
	respond(c, http.StatusCreated, gin.H{"id": id, "status": "draft"}, err)
}

func (s *Server) adminUpdateMarket(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in markets.MarketInput
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"ok": true}, s.markets.Update(c.Request.Context(), principal(c).UserID, id, in, c.ClientIP()))
}

func (s *Server) adminMarketAction(action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		id, ok := uuidParam(c, "id")
		if !ok {
			return
		}
		actor, ip, ctx := principal(c).UserID, c.ClientIP(), c.Request.Context()
		switch action {
		case "close":
			respond(c, http.StatusOK, gin.H{"status": "closed"}, s.exchange.CloseTrading(ctx, actor, id, ip))
		case "cancel":
			var in struct {
				Reason string `json:"reason"`
			}
			if !bind(c, &in) {
				return
			}
			respond(c, http.StatusOK, gin.H{"status": "cancelled"}, s.exchange.CancelMarket(ctx, actor, id, in.Reason, ip))
		default:
			to, err := s.markets.Transition(ctx, actor, id, action, ip)
			respond(c, http.StatusOK, gin.H{"status": to}, err)
		}
	}
}

func (s *Server) adminCreateCategory(c *gin.Context) {
	var in struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusCreated, gin.H{"id": in.ID}, s.markets.CreateCategory(c.Request.Context(), principal(c).UserID, in.ID, in.Name))
}

// ---- admin: resolution ----

func (s *Server) proposeResolution(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in exchange.ProposeInput
	if !bind(c, &in) {
		return
	}
	rid, err := s.exchange.ProposeResolution(c.Request.Context(), principal(c).UserID, id, in, c.ClientIP())
	respond(c, http.StatusCreated, gin.H{"resolutionId": rid, "status": "under_review"}, err)
}

type noteBody struct {
	Note string `json:"note"`
}

func (s *Server) approveResolution(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in noteBody
	if !bind(c, &in) {
		return
	}
	res, err := s.exchange.ApproveResolution(c.Request.Context(), principal(c).UserID, id, in.Note, c.ClientIP())
	respond(c, http.StatusOK, res, err)
}

func (s *Server) rejectResolution(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in noteBody
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"status": "closed"}, s.exchange.RejectResolution(c.Request.Context(), principal(c).UserID, id, in.Note, c.ClientIP()))
}

func (s *Server) listDisputes(c *gin.Context) {
	out, err := s.admin.Disputes(c.Request.Context(), c.Query("status"), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"disputes": out}, err)
}

func (s *Server) reviewDispute(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in struct {
		Uphold bool   `json:"uphold"`
		Note   string `json:"note"`
	}
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"ok": true}, s.exchange.ReviewDispute(c.Request.Context(), principal(c).UserID, id, in.Uphold, in.Note, c.ClientIP()))
}

// ---- admin: risk, users, finance ----

func (s *Server) adminUsers(c *gin.Context) {
	out, err := s.admin.Users(c.Request.Context(), c.Query("q"), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"users": out}, err)
}

func (s *Server) adminSetUserStatus(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	}
	if !bind(c, &in) {
		return
	}
	if id == principal(c).UserID {
		writeError(c, apperr.Forbidden("you cannot change your own account status"))
		return
	}
	respond(c, http.StatusOK, gin.H{"status": in.Status}, s.admin.SetUserStatus(c.Request.Context(), principal(c).UserID, id, in.Status, in.Reason, c.ClientIP()))
}

func (s *Server) adminGrantRole(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in struct {
		Role string `json:"role"`
	}
	if !bind(c, &in) {
		return
	}
	actor := principal(c).UserID
	respond(c, http.StatusOK, gin.H{"ok": true}, auth.GrantRole(c.Request.Context(), s.pool, &actor, id, in.Role))
}

func (s *Server) adminRiskAlerts(c *gin.Context) {
	out, err := s.admin.RiskAlerts(c.Request.Context(), c.Query("status"), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"alerts": out}, err)
}

func (s *Server) adminReviewRiskAlert(c *gin.Context) {
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var in struct {
		Status string `json:"status"`
	}
	if !bind(c, &in) {
		return
	}
	respond(c, http.StatusOK, gin.H{"status": in.Status}, s.admin.ReviewRiskAlert(c.Request.Context(), principal(c).UserID, id, in.Status, c.ClientIP()))
}

func (s *Server) adminLedger(c *gin.Context) {
	out, err := s.admin.LedgerTransactions(c.Request.Context(), c.Query("kind"), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"transactions": out}, err)
}

func (s *Server) adminSettlements(c *gin.Context) {
	out, err := s.admin.Settlements(c.Request.Context(), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"settlements": out}, err)
}

func (s *Server) adminAnalytics(c *gin.Context) {
	out, err := s.admin.Analytics(c.Request.Context())
	respond(c, http.StatusOK, out, err)
}

func (s *Server) adminReconcile(c *gin.Context) {
	out, err := ledger.Reconcile(c.Request.Context(), s.pool)
	respond(c, http.StatusOK, out, err)
}

func (s *Server) adminAudit(c *gin.Context) {
	out, err := s.admin.AuditLog(c.Request.Context(), c.Query("entityType"), c.Query("entityId"), limitParam(c, 100, 500))
	respond(c, http.StatusOK, gin.H{"auditLogs": out}, err)
}

var _ = uuid.Nil
