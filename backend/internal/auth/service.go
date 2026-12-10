// Package auth handles registration, login, sessions, 2FA and role-based permissions.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/audit"
	"github.com/starz/exchange/internal/ledger"
	"github.com/starz/exchange/internal/platform/apperr"
	"github.com/starz/exchange/internal/platform/db"
)

type Service struct {
	pool       *pgxpool.Pool
	sessionTTL time.Duration
	secretKey  [32]byte
	demoGrant  int64
	now        func() time.Time
}

func NewService(pool *pgxpool.Pool, sessionTTL time.Duration, secretKey [32]byte, demoGrantKobo int64) *Service {
	return &Service{pool: pool, sessionTTL: sessionTTL, secretKey: secretKey, demoGrant: demoGrantKobo, now: time.Now}
}

type User struct {
	ID            uuid.UUID  `json:"id"`
	Email         string     `json:"email"`
	DisplayName   string     `json:"displayName"`
	Status        string     `json:"status"`
	Roles         []string   `json:"roles"`
	Permissions   []string   `json:"permissions"`
	TwoFactor     bool       `json:"twoFactorEnabled"`
	EmailVerified bool       `json:"emailVerified"`
	CreatedAt     time.Time  `json:"createdAt"`
	LastLoginAt   *time.Time `json:"-"`
}

// Principal is the authenticated caller attached to a request.
type Principal struct {
	UserID      uuid.UUID
	SessionID   uuid.UUID
	Permissions map[string]bool
}

func (p *Principal) Can(perm string) bool { return p != nil && p.Permissions[perm] }

type RegisterInput struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
}

type Session struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
	User      User      `json:"user"`
}

type ClientInfo struct {
	IP        string
	UserAgent string
}

var errBadCredentials = apperr.Unauthorized("email or password is incorrect")

func validateRegistration(in *RegisterInput) error {
	in.Email = strings.TrimSpace(strings.ToLower(in.Email))
	in.DisplayName = strings.TrimSpace(in.DisplayName)
	if addr, err := mail.ParseAddress(in.Email); err != nil || addr.Address != in.Email || len(in.Email) > 254 {
		return apperr.Invalid("enter a valid email address")
	}
	if n := utf8.RuneCountInString(in.Password); n < 10 || n > 128 {
		return apperr.Invalid("password must be 10–128 characters")
	}
	if n := utf8.RuneCountInString(in.DisplayName); n < 1 || n > 60 {
		return apperr.Invalid("display name must be 1–60 characters")
	}
	return nil
}

// Register creates the user, their virtual wallet and the signup grant atomically.
func (s *Service) Register(ctx context.Context, in RegisterInput, client ClientInfo) (Session, error) {
	if err := validateRegistration(&in); err != nil {
		return Session{}, err
	}
	hash, err := HashPassword(in.Password)
	if err != nil {
		return Session{}, err
	}
	userID := uuid.New()
	var sess Session
	err = db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO users (id, email, password_hash) VALUES ($1,$2,$3)`, userID, in.Email, hash); err != nil {
			if db.IsUniqueViolation(err) {
				return apperr.Conflict("email_taken", "an account with this email already exists")
			}
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO user_profiles (user_id, display_name) VALUES ($1,$2)`, userID, in.DisplayName); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO user_roles (user_id, role_name) VALUES ($1,'trader')`, userID); err != nil {
			return err
		}
		w, err := ledger.CreateWallet(ctx, tx, userID)
		if err != nil {
			return err
		}
		if s.demoGrant > 0 {
			if err := ledger.GrantDemoCredits(ctx, tx, w, s.demoGrant, "signup-grant:"+userID.String(), "Welcome demo credits"); err != nil {
				return err
			}
		}
		if err := audit.Log(ctx, tx, audit.Entry{ActorID: &userID, Action: "user.register", EntityType: "user", EntityID: userID.String(), IP: client.IP}); err != nil {
			return err
		}
		sess, err = s.createSession(ctx, tx, userID, client)
		return err
	})
	return sess, err
}

type LoginInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	TOTPCode string `json:"totpCode"`
}

func (s *Service) Login(ctx context.Context, in LoginInput, client ClientInfo) (Session, error) {
	email := strings.TrimSpace(strings.ToLower(in.Email))
	var (
		userID  uuid.UUID
		hash    string
		status  string
		totpEnc []byte
		totpOn  *time.Time
	)
	err := s.pool.QueryRow(ctx, `SELECT id, password_hash, status, totp_secret_enc, totp_enabled_at FROM users WHERE email=$1`, email).
		Scan(&userID, &hash, &status, &totpEnc, &totpOn)
	if errors.Is(err, pgx.ErrNoRows) {
		_, _ = VerifyPassword(in.Password, dummyHash) // equalise timing
		return Session{}, errBadCredentials
	}
	if err != nil {
		return Session{}, err
	}
	ok, err := VerifyPassword(in.Password, hash)
	if err != nil {
		return Session{}, err
	}
	if !ok {
		_ = audit.Log(ctx, s.pool, audit.Entry{ActorID: &userID, Action: "user.login_failed", EntityType: "user", EntityID: userID.String(), IP: client.IP})
		return Session{}, errBadCredentials
	}
	if status != "active" {
		return Session{}, apperr.Forbidden("this account is %s", status)
	}
	if totpOn != nil {
		if in.TOTPCode == "" {
			return Session{}, apperr.New(http.StatusUnauthorized, "totp_required", "enter the 6-digit code from your authenticator app")
		}
		secret, err := decrypt(s.secretKey, totpEnc)
		if err != nil {
			return Session{}, err
		}
		if !VerifyTOTP(string(secret), in.TOTPCode, s.now()) {
			return Session{}, apperr.New(http.StatusUnauthorized, "totp_invalid", "that code is not valid")
		}
	}
	var sess Session
	err = db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		if err := audit.Log(ctx, tx, audit.Entry{ActorID: &userID, Action: "user.login", EntityType: "user", EntityID: userID.String(), IP: client.IP}); err != nil {
			return err
		}
		var err error
		sess, err = s.createSession(ctx, tx, userID, client)
		return err
	})
	return sess, err
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (s *Service) createSession(ctx context.Context, tx pgx.Tx, userID uuid.UUID, client ClientInfo) (Session, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return Session{}, err
	}
	token := "stz_" + base64.RawURLEncoding.EncodeToString(raw)
	expires := s.now().Add(s.sessionTTL)
	if _, err := tx.Exec(ctx, `INSERT INTO user_sessions (id, user_id, token_hash, ip, user_agent, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
		uuid.New(), userID, hashToken(token), client.IP, truncate(client.UserAgent, 300), expires); err != nil {
		return Session{}, err
	}
	u, err := s.getUser(ctx, tx, userID)
	if err != nil {
		return Session{}, err
	}
	return Session{Token: token, ExpiresAt: expires, User: u}, nil
}

// Authenticate resolves a bearer token to a principal.
func (s *Service) Authenticate(ctx context.Context, token string) (*Principal, error) {
	var p Principal
	var status string
	err := s.pool.QueryRow(ctx, `SELECT s.id, s.user_id, u.status FROM user_sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > now()`, hashToken(token)).Scan(&p.SessionID, &p.UserID, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.Unauthorized("session expired or invalid")
	}
	if err != nil {
		return nil, err
	}
	if status != "active" {
		return nil, apperr.Forbidden("this account is %s", status)
	}
	perms, err := permissions(ctx, s.pool, p.UserID)
	if err != nil {
		return nil, err
	}
	p.Permissions = map[string]bool{}
	for _, perm := range perms {
		p.Permissions[perm] = true
	}
	return &p, nil
}

func (s *Service) Logout(ctx context.Context, p *Principal) error {
	_, err := s.pool.Exec(ctx, `UPDATE user_sessions SET revoked_at = now() WHERE id=$1 AND revoked_at IS NULL`, p.SessionID)
	return err
}

func (s *Service) Me(ctx context.Context, userID uuid.UUID) (User, error) {
	return s.getUser(ctx, s.pool, userID)
}

func (s *Service) getUser(ctx context.Context, q db.Querier, id uuid.UUID) (User, error) {
	var u User
	var totpOn, verified *time.Time
	err := q.QueryRow(ctx, `SELECT u.id, u.email, p.display_name, u.status, u.totp_enabled_at, u.email_verified_at, u.created_at,
			COALESCE((SELECT array_agg(role_name ORDER BY role_name) FROM user_roles WHERE user_id = u.id), '{}')
		FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.id=$1`, id).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.Status, &totpOn, &verified, &u.CreatedAt, &u.Roles)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, apperr.NotFound("user")
	}
	if err != nil {
		return u, err
	}
	u.TwoFactor = totpOn != nil
	u.EmailVerified = verified != nil
	u.Permissions, err = permissions(ctx, q, id)
	return u, err
}

func permissions(ctx context.Context, q db.Querier, userID uuid.UUID) ([]string, error) {
	rows, err := q.Query(ctx, `SELECT DISTINCT rp.permission_name FROM user_roles ur
		JOIN role_permissions rp ON rp.role_name = ur.role_name WHERE ur.user_id=$1 ORDER BY 1`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ---- two-factor authentication ----

type TOTPSetup struct {
	Secret string `json:"secret"`
	URI    string `json:"otpauthUri"`
}

// BeginTOTP stores a new (not yet enabled) secret and returns it for the authenticator app.
func (s *Service) BeginTOTP(ctx context.Context, userID uuid.UUID) (TOTPSetup, error) {
	var email string
	var enabled *time.Time
	if err := s.pool.QueryRow(ctx, `SELECT email, totp_enabled_at FROM users WHERE id=$1`, userID).Scan(&email, &enabled); err != nil {
		return TOTPSetup{}, err
	}
	if enabled != nil {
		return TOTPSetup{}, apperr.Conflict("totp_already_enabled", "two-factor authentication is already on")
	}
	secret, err := NewTOTPSecret()
	if err != nil {
		return TOTPSetup{}, err
	}
	sealed, err := encrypt(s.secretKey, []byte(secret))
	if err != nil {
		return TOTPSetup{}, err
	}
	if _, err := s.pool.Exec(ctx, `UPDATE users SET totp_secret_enc=$1, updated_at=now() WHERE id=$2`, sealed, userID); err != nil {
		return TOTPSetup{}, err
	}
	return TOTPSetup{Secret: secret, URI: TOTPURI(secret, email)}, nil
}

func (s *Service) EnableTOTP(ctx context.Context, userID uuid.UUID, code string) error {
	return s.setTOTP(ctx, userID, code, true)
}

func (s *Service) DisableTOTP(ctx context.Context, userID uuid.UUID, code string) error {
	return s.setTOTP(ctx, userID, code, false)
}

func (s *Service) setTOTP(ctx context.Context, userID uuid.UUID, code string, enable bool) error {
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		var sealed []byte
		var enabled *time.Time
		if err := tx.QueryRow(ctx, `SELECT totp_secret_enc, totp_enabled_at FROM users WHERE id=$1 FOR UPDATE`, userID).Scan(&sealed, &enabled); err != nil {
			return err
		}
		if sealed == nil {
			return apperr.Conflict("totp_not_started", "start two-factor setup first")
		}
		if enable == (enabled != nil) {
			return nil // already in the requested state
		}
		secret, err := decrypt(s.secretKey, sealed)
		if err != nil {
			return err
		}
		if !VerifyTOTP(string(secret), code, s.now()) {
			return apperr.New(http.StatusUnauthorized, "totp_invalid", "that code is not valid")
		}
		if enable {
			_, err = tx.Exec(ctx, `UPDATE users SET totp_enabled_at=now(), updated_at=now() WHERE id=$1`, userID)
		} else {
			_, err = tx.Exec(ctx, `UPDATE users SET totp_enabled_at=NULL, totp_secret_enc=NULL, updated_at=now() WHERE id=$1`, userID)
		}
		if err != nil {
			return err
		}
		action := "user.2fa_enabled"
		if !enable {
			action = "user.2fa_disabled"
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &userID, Action: action, EntityType: "user", EntityID: userID.String()})
	})
}

// GrantRole is used by superadmins (and by the bootstrap command).
func GrantRole(ctx context.Context, pool *pgxpool.Pool, actor *uuid.UUID, userID uuid.UUID, role string) error {
	return db.WithTx(ctx, pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO user_roles (user_id, role_name, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, userID, role, actor)
		if db.IsForeignKeyViolation(err) {
			return apperr.Invalid("unknown user or role")
		}
		if err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: actor, Action: "user.role_granted", EntityType: "user", EntityID: userID.String(),
			Details: map[string]any{"role": role}})
	})
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
