// Package api exposes the exchange over HTTP (JSON, /api/v1).
package api

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/admin"
	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/markets"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/config"
)

type Server struct {
	pool     *pgxpool.Pool
	auth     *auth.Service
	markets  *markets.Service
	exchange *exchange.Service
	admin    *admin.Service
}

func NewRouter(cfg config.Config, pool *pgxpool.Pool, log *slog.Logger) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	s := &Server{
		pool:     pool,
		auth:     auth.NewService(pool, cfg.SessionTTL, cfg.SecretKey, cfg.DemoGrantKobo),
		markets:  markets.NewService(pool),
		exchange: exchange.NewService(pool),
		admin:    admin.NewService(pool),
	}
	r := gin.New()
	_ = r.SetTrustedProxies(nil) // ClientIP = socket address unless a proxy is configured
	r.Use(gin.Recovery(), requestID(), securityHeaders(), cors(cfg.AllowedOrigins), accessLog(log))
	r.Use(func(c *gin.Context) { c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10); c.Next() })

	general := newLimiter(600, 120)
	authLimit := newLimiter(10, 5)
	orderLimit := newLimiter(120, 30)

	r.GET("/health", func(c *gin.Context) {
		if err := pool.Ping(c.Request.Context()); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "degraded"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"status": "ok", "mode": "virtual-credits"})
	})

	v1 := r.Group("/api/v1", authenticate(s.auth, false), rateLimit(general, "all"))

	// auth
	v1.POST("/auth/register", rateLimit(authLimit, "auth"), s.register)
	v1.POST("/auth/login", rateLimit(authLimit, "auth"), s.login)

	// public market data
	v1.GET("/categories", s.listCategories)
	v1.GET("/markets", s.listMarkets)
	v1.GET("/markets/:slug", s.getMarket)
	v1.GET("/markets/:slug/orderbook", s.getBook)
	v1.GET("/markets/:slug/trades", s.getTrades)
	v1.GET("/markets/:slug/history", s.getHistory)

	me := v1.Group("", authenticate(s.auth, true))
	me.POST("/auth/logout", s.logout)
	me.GET("/me", s.me)
	me.POST("/me/2fa/setup", s.totpSetup)
	me.POST("/me/2fa/enable", s.totpEnable)
	me.POST("/me/2fa/disable", s.totpDisable)
	me.GET("/me/wallet", s.wallet)
	me.GET("/me/wallet/transactions", s.walletTxns)
	me.GET("/me/orders", s.myOrders)
	me.GET("/me/fills", s.myFills)
	me.GET("/me/positions", s.myPositions)
	me.GET("/me/notifications", s.myNotifications)
	me.POST("/me/notifications/read", s.readNotifications)
	me.POST("/markets/:slug/orders", requirePermission("trade"), rateLimit(orderLimit, "orders"), s.placeOrder)
	me.POST("/orders/:id/replace", requirePermission("trade"), rateLimit(orderLimit, "orders"), s.replaceOrder)
	me.DELETE("/orders/:id", requirePermission("trade"), s.cancelOrder)
	me.POST("/markets/:slug/disputes", s.fileDispute)

	adm := v1.Group("/admin", authenticate(s.auth, true))
	mm := adm.Group("", requirePermission("markets.manage"))
	mm.GET("/markets", s.adminListMarkets)
	mm.POST("/markets", s.adminCreateMarket)
	mm.PUT("/markets/:id", s.adminUpdateMarket)
	for _, action := range []string{"submit", "publish", "reject", "pause", "resume", "close", "cancel"} {
		mm.POST("/markets/:id/"+action, s.adminMarketAction(action))
	}
	adm.POST("/categories", requirePermission("categories.manage"), s.adminCreateCategory)

	rs := adm.Group("", requirePermission("markets.resolve"))
	rs.POST("/markets/:id/resolution", s.proposeResolution)
	rs.POST("/markets/:id/resolution/approve", s.approveResolution)
	rs.POST("/markets/:id/resolution/reject", s.rejectResolution)
	rs.GET("/disputes", s.listDisputes)
	rs.POST("/disputes/:id/review", s.reviewDispute)

	rk := adm.Group("", requirePermission("risk.view"))
	rk.GET("/users", s.adminUsers)
	rk.POST("/users/:id/status", s.adminSetUserStatus)
	rk.GET("/risk-alerts", s.adminRiskAlerts)
	rk.POST("/risk-alerts/:id/review", s.adminReviewRiskAlert)
	rk.GET("/ledger/transactions", s.adminLedger)
	rk.GET("/settlements", s.adminSettlements)
	rk.GET("/analytics", s.adminAnalytics)
	rk.GET("/reconciliation", s.adminReconcile)
	adm.GET("/audit-logs", requirePermission("audit.view"), s.adminAudit)
	adm.POST("/users/:id/roles", requirePermission("roles.manage"), s.adminGrantRole)

	r.NoRoute(func(c *gin.Context) { writeError(c, apperr.NotFound("route")) })
	return r
}

// ---- helpers ----

// bind decodes a JSON body strictly (unknown fields are rejected).
func bind(c *gin.Context, v any) bool {
	dec := json.NewDecoder(c.Request.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(c, err)
		} else if errors.Is(err, io.EOF) {
			writeError(c, apperr.Invalid("request body is required"))
		} else {
			writeError(c, apperr.Invalid("malformed JSON: %v", err))
		}
		return false
	}
	return true
}

func uuidParam(c *gin.Context, name string) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Param(name))
	if err != nil {
		writeError(c, apperr.Invalid("%s must be a UUID", name))
		return uuid.Nil, false
	}
	return id, true
}

func limitParam(c *gin.Context, def, max int) int {
	n, err := strconv.Atoi(c.Query("limit"))
	if err != nil || n < 1 {
		return def
	}
	return min(n, max)
}

func client(c *gin.Context) auth.ClientInfo {
	return auth.ClientInfo{IP: c.ClientIP(), UserAgent: c.Request.UserAgent()}
}

func respond(c *gin.Context, status int, v any, err error) {
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(status, v)
}

var _ = ledger.Reconcile // referenced by handlers
