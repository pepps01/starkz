package integration

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/starz/exchange/internal/api"
	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/platform/config"
)

type client struct {
	t     *testing.T
	srv   *httptest.Server
	token string
}

func (c *client) do(method, path string, body any, headers ...string) (int, map[string]any) {
	c.t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.srv.URL+path, r)
	req.Header.Set("Content-Type", "application/json")
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func newServer(t *testing.T, e *env) *httptest.Server {
	cfg := config.Config{SessionTTL: time.Hour, SecretKey: secret, DemoGrantKobo: grant, AllowedOrigins: []string{"http://localhost:3000"}}
	srv := httptest.NewServer(api.NewRouter(cfg, e.pool, slog.New(slog.NewTextHandler(io.Discard, nil))))
	t.Cleanup(srv.Close)
	return srv
}

func TestHTTPAuthAndPermissionEnforcement(t *testing.T) {
	e := setup(t)
	srv := newServer(t, e)
	anon := &client{t: t, srv: srv}

	code, body := anon.do("POST", "/api/v1/auth/register", map[string]any{"email": "ada@test.starz", "password": "short", "displayName": "Ada"})
	eq(t, "weak password", code, http.StatusUnprocessableEntity)

	code, body = anon.do("POST", "/api/v1/auth/register", map[string]any{"email": "ada@test.starz", "password": "correct-horse-battery", "displayName": "Ada"})
	eq(t, "register", code, http.StatusCreated)
	ada := &client{t: t, srv: srv, token: body["token"].(string)}

	code, _ = anon.do("POST", "/api/v1/auth/register", map[string]any{"email": "ADA@test.starz", "password": "correct-horse-battery", "displayName": "Ada 2"})
	eq(t, "duplicate email (case-insensitive)", code, http.StatusConflict)

	code, _ = anon.do("POST", "/api/v1/auth/login", map[string]any{"email": "ada@test.starz", "password": "wrong-password-123"})
	eq(t, "bad password", code, http.StatusUnauthorized)

	code, body = ada.do("GET", "/api/v1/me/wallet", nil)
	eq(t, "wallet", code, http.StatusOK)
	eq(t, "demo grant", body["availableKobo"].(float64), float64(grant))

	code, _ = anon.do("GET", "/api/v1/me/wallet", nil)
	eq(t, "wallet requires auth", code, http.StatusUnauthorized)

	// A trader cannot create markets, resolve, or read the audit log.
	code, _ = ada.do("POST", "/api/v1/admin/markets", map[string]any{})
	eq(t, "create market forbidden", code, http.StatusForbidden)
	code, _ = ada.do("GET", "/api/v1/admin/audit-logs", nil)
	eq(t, "audit log forbidden", code, http.StatusForbidden)
	code, _ = ada.do("POST", "/api/v1/admin/markets/00000000-0000-0000-0000-000000000000/resolution", map[string]any{"outcome": "yes"})
	eq(t, "resolve forbidden", code, http.StatusForbidden)

	// Unknown JSON fields are rejected.
	code, _ = anon.do("POST", "/api/v1/auth/login", map[string]any{"email": "a@b.co", "password": "x", "isAdmin": true})
	eq(t, "unknown field", code, http.StatusUnprocessableEntity)

	// Logout revokes the token.
	code, _ = ada.do("POST", "/api/v1/auth/logout", nil)
	eq(t, "logout", code, http.StatusOK)
	code, _ = ada.do("GET", "/api/v1/me", nil)
	eq(t, "revoked token", code, http.StatusUnauthorized)
}

func TestHTTPOrderFlowWithIdempotencyKey(t *testing.T) {
	e := setup(t)
	admin := e.user("admin", "market_admin")
	m := e.market(admin)
	var slug string
	_ = e.pool.QueryRow(e.ctx, `SELECT slug FROM markets WHERE id=$1`, m).Scan(&slug)
	srv := newServer(t, e)
	anon := &client{t: t, srv: srv}
	_, body := anon.do("POST", "/api/v1/auth/register", map[string]any{"email": "tunde@test.starz", "password": "correct-horse-battery", "displayName": "Tunde"})
	tunde := &client{t: t, srv: srv, token: body["token"].(string)}

	order := map[string]any{"action": "buy", "outcome": "yes", "type": "limit", "priceKobo": 65_000, "quantity": 100}
	code, first := tunde.do("POST", "/api/v1/markets/"+slug+"/orders", order, "Idempotency-Key", "idem-key-000001")
	eq(t, "place", code, http.StatusCreated)
	if fills, ok := first["fills"].([]any); !ok || len(fills) != 0 {
		t.Fatalf("resting order must return an empty fills array, got %#v", first["fills"])
	}
	code, second := tunde.do("POST", "/api/v1/markets/"+slug+"/orders", order, "Idempotency-Key", "idem-key-000001")
	eq(t, "replay", code, http.StatusOK)
	eq(t, "same order", second["order"].(map[string]any)["id"], first["order"].(map[string]any)["id"])

	code, book := anon.do("GET", "/api/v1/markets/"+slug+"/orderbook", nil)
	eq(t, "book", code, http.StatusOK)
	bids := book["yesBids"].([]any)
	eq(t, "one bid level", len(bids), 1)
	eq(t, "bid contracts", bids[0].(map[string]any)["contracts"].(float64), float64(100))

	code, _ = anon.do("GET", "/api/v1/markets/does-not-exist", nil)
	eq(t, "unknown market", code, http.StatusNotFound)
}

func TestTOTPLoginFlow(t *testing.T) {
	e := setup(t)
	_, err := e.auth.Register(e.ctx, auth.RegisterInput{Email: "kemi@test.starz", Password: "correct-horse-battery", DisplayName: "Kemi"}, auth.ClientInfo{})
	if err != nil {
		t.Fatal(err)
	}
	sess, _ := e.auth.Login(e.ctx, auth.LoginInput{Email: "kemi@test.starz", Password: "correct-horse-battery"}, auth.ClientInfo{})
	setup, err := e.auth.BeginTOTP(e.ctx, sess.User.ID)
	if err != nil {
		t.Fatal(err)
	}
	wantCode(t, e.auth.EnableTOTP(e.ctx, sess.User.ID, "000000"), "totp_invalid")
	if err := e.auth.EnableTOTP(e.ctx, sess.User.ID, currentCode(t, setup.Secret)); err != nil {
		t.Fatal(err)
	}
	_, err = e.auth.Login(e.ctx, auth.LoginInput{Email: "kemi@test.starz", Password: "correct-horse-battery"}, auth.ClientInfo{})
	wantCode(t, err, "totp_required")
	if _, err := e.auth.Login(e.ctx, auth.LoginInput{Email: "kemi@test.starz", Password: "correct-horse-battery", TOTPCode: currentCode(t, setup.Secret)}, auth.ClientInfo{}); err != nil {
		t.Fatal(err)
	}
}

// currentCode brute-forces the valid code for "now" via VerifyTOTP (keeps totpCode unexported).
func currentCode(t *testing.T, secret string) string {
	t.Helper()
	now := time.Now()
	for i := 0; i < 1_000_000; i++ {
		c := pad6(i)
		if auth.VerifyTOTP(secret, c, now) {
			return c
		}
	}
	t.Fatal("no TOTP code found")
	return ""
}

func pad6(i int) string {
	b := []byte("000000")
	for j := 5; j >= 0 && i > 0; j-- {
		b[j] = byte('0' + i%10)
		i /= 10
	}
	return string(b)
}
