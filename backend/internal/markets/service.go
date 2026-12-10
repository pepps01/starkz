// Package markets manages the market catalogue: categories, market definitions,
// rules, sources, publication lifecycle and the public read model (books, trades, stats).
// Lifecycle steps that move money (close, resolve, cancel) live in package exchange.
package markets

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strings"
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

type Category struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	MarketCount int    `json:"marketCount"`
}

type Source struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

type BookLevel struct {
	PriceKobo int64 `json:"priceKobo"`
	Contracts int   `json:"contracts"`
}

type Market struct {
	ID                  uuid.UUID `json:"id"`
	Slug                string    `json:"slug"`
	Ticker              string    `json:"ticker"`
	Question            string    `json:"question"`
	Description         string    `json:"description"`
	CategoryID          string    `json:"categoryId"`
	Status              string    `json:"status"`
	OpensAt             time.Time `json:"opensAt"`
	ClosesAt            time.Time `json:"closesAt"`
	ResolvesBy          time.Time `json:"resolvesBy"`
	SettlementValueKobo int64     `json:"settlementValueKobo"`
	TickKobo            int64     `json:"tickKobo"`
	FeeBps              int       `json:"feeBps"`
	MaxPosition         int       `json:"maxPosition"`
	LastPriceKobo       *int64    `json:"lastPriceKobo"`
	YesRule             string    `json:"yesRule"`
	NoRule              string    `json:"noRule"`
	Sources             []Source  `json:"sources"`
	VolumeContracts     int64     `json:"volumeContracts"`
	VolumeKobo          int64     `json:"volumeKobo"`
	Traders             int       `json:"traders"`
	OpenInterest        int64     `json:"openInterest"`
	Change24hKobo       *int64    `json:"change24hKobo"`
	// Best prices to BUY each outcome now (nil if no liquidity).
	YesAskKobo *int64     `json:"yesAskKobo"`
	NoAskKobo  *int64     `json:"noAskKobo"`
	CreatedBy  uuid.UUID  `json:"createdBy"`
	CreatedAt  time.Time  `json:"createdAt"`
	Book       *OrderBook `json:"orderBook,omitempty"`
}

// OrderBook is presented per outcome: resting bids to BUY yes and to BUY no.
// (A resting sell of YES at p is economically a bid for NO at S−p and is shown there.)
type OrderBook struct {
	YesBids []BookLevel `json:"yesBids"`
	NoBids  []BookLevel `json:"noBids"`
}

const marketSelect = `SELECT m.id, m.slug, m.ticker, m.question, m.description, m.category_id, m.status, m.opens_at, m.closes_at, m.resolves_by,
	m.settlement_value_kobo, m.tick_kobo, m.fee_bps, m.max_position, m.last_price_kobo, COALESCE(r.yes_rule,''), COALESCE(r.no_rule,''),
	m.created_by, m.created_at,
	COALESCE(st.contracts,0), COALESCE(st.notional,0), COALESCE(st.traders,0),
	COALESCE((SELECT SUM(yes_qty) FROM positions p WHERE p.market_id = m.id),0),
	(SELECT m.last_price_kobo - t.yes_price_kobo FROM trades t WHERE t.market_id = m.id AND t.created_at <= now() - interval '24 hours'
		ORDER BY t.seq DESC LIMIT 1),
	(SELECT MIN(book_price_kobo) FROM orders o WHERE o.market_id = m.id AND o.book_side='ask' AND o.status IN ('open','partially_filled')),
	(SELECT MAX(book_price_kobo) FROM orders o WHERE o.market_id = m.id AND o.book_side='bid' AND o.status IN ('open','partially_filled'))
FROM markets m
LEFT JOIN market_rules r ON r.market_id = m.id
LEFT JOIN LATERAL (SELECT SUM(quantity) AS contracts, SUM(quantity * yes_price_kobo) AS notional,
	(SELECT count(DISTINCT user_id) FROM order_fills f WHERE f.market_id = m.id) AS traders
	FROM trades t WHERE t.market_id = m.id) st ON true`

func scanMarket(row pgx.Row) (Market, error) {
	var m Market
	var bestAsk, bestBid *int64
	err := row.Scan(&m.ID, &m.Slug, &m.Ticker, &m.Question, &m.Description, &m.CategoryID, &m.Status, &m.OpensAt, &m.ClosesAt, &m.ResolvesBy,
		&m.SettlementValueKobo, &m.TickKobo, &m.FeeBps, &m.MaxPosition, &m.LastPriceKobo, &m.YesRule, &m.NoRule, &m.CreatedBy, &m.CreatedAt,
		&m.VolumeContracts, &m.VolumeKobo, &m.Traders, &m.OpenInterest, &m.Change24hKobo, &bestAsk, &bestBid)
	if err != nil {
		return m, err
	}
	m.YesAskKobo = bestAsk // lowest YES ask
	if bestBid != nil {
		v := m.SettlementValueKobo - *bestBid // buying NO takes the best YES bid
		m.NoAskKobo = &v
	}
	m.Sources = []Source{}
	return m, nil
}

type ListFilter struct {
	Category string
	Status   string // empty = publicly visible statuses
	Query    string
	Admin    bool // include drafts etc.
}

func (s *Service) List(ctx context.Context, f ListFilter) ([]Market, error) {
	where := []string{"true"}
	args := []any{}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, strings.ReplaceAll(cond, "?", "$"+itoa(len(args))))
	}
	if f.Category != "" {
		add("m.category_id = ?", f.Category)
	}
	if f.Status != "" {
		add("m.status = ?", f.Status)
	}
	if !f.Admin {
		where = append(where, "m.status NOT IN ('draft','pending_approval')")
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		add("(m.question ILIKE ? OR m.ticker ILIKE ?)", "%"+q+"%") // both placeholders bind the same parameter
	}
	rows, err := s.pool.Query(ctx, marketSelect+` WHERE `+strings.Join(where, " AND ")+` ORDER BY m.closes_at ASC LIMIT 200`, args...)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Market, error) { return scanMarket(r) })
	if err != nil {
		return nil, err
	}
	return out, s.attachSources(ctx, out)
}

// Get returns one market by slug (or id) with its order book.
func (s *Service) Get(ctx context.Context, slugOrID string, admin bool) (Market, error) {
	cond, arg := "m.slug = $1", any(slugOrID)
	if id, err := uuid.Parse(slugOrID); err == nil {
		cond, arg = "m.id = $1", id
	}
	m, err := scanMarket(s.pool.QueryRow(ctx, marketSelect+` WHERE `+cond, arg))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !admin && (m.Status == "draft" || m.Status == "pending_approval")) {
		return Market{}, apperr.NotFound("market")
	}
	if err != nil {
		return m, err
	}
	list := []Market{m}
	if err := s.attachSources(ctx, list); err != nil {
		return m, err
	}
	m = list[0]
	book, err := s.Book(ctx, m.ID, m.SettlementValueKobo, 10)
	if err != nil {
		return m, err
	}
	m.Book = &book
	return m, nil
}

func (s *Service) attachSources(ctx context.Context, ms []Market) error {
	if len(ms) == 0 {
		return nil
	}
	ids := make([]uuid.UUID, len(ms))
	idx := map[uuid.UUID]int{}
	for i, m := range ms {
		ids[i] = m.ID
		idx[m.ID] = i
	}
	rows, err := s.pool.Query(ctx, `SELECT market_id, label, url FROM market_sources WHERE market_id = ANY($1) ORDER BY created_at`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var src Source
		if err := rows.Scan(&id, &src.Label, &src.URL); err != nil {
			return err
		}
		ms[idx[id]].Sources = append(ms[idx[id]].Sources, src)
	}
	return rows.Err()
}

// Book aggregates resting orders into per-outcome bid ladders, best first.
func (s *Service) Book(ctx context.Context, marketID uuid.UUID, settlement int64, depth int) (OrderBook, error) {
	book := OrderBook{YesBids: []BookLevel{}, NoBids: []BookLevel{}}
	rows, err := s.pool.Query(ctx, `
		(SELECT 'yes', book_price_kobo, SUM(quantity - filled_quantity)::int FROM orders
			WHERE market_id=$1 AND book_side='bid' AND status IN ('open','partially_filled')
			GROUP BY book_price_kobo ORDER BY book_price_kobo DESC LIMIT $2)
		UNION ALL
		(SELECT 'no', $3 - book_price_kobo, SUM(quantity - filled_quantity)::int FROM orders
			WHERE market_id=$1 AND book_side='ask' AND status IN ('open','partially_filled')
			GROUP BY book_price_kobo ORDER BY book_price_kobo ASC LIMIT $2)`, marketID, depth, settlement)
	if err != nil {
		return book, err
	}
	defer rows.Close()
	for rows.Next() {
		var side string
		var lvl BookLevel
		if err := rows.Scan(&side, &lvl.PriceKobo, &lvl.Contracts); err != nil {
			return book, err
		}
		if side == "yes" {
			book.YesBids = append(book.YesBids, lvl)
		} else {
			book.NoBids = append(book.NoBids, lvl)
		}
	}
	return book, rows.Err()
}

type PublicTrade struct {
	YesPriceKobo int64     `json:"yesPriceKobo"`
	Quantity     int       `json:"quantity"`
	TakerSide    string    `json:"takerSide"` // which outcome the taker bought/sold, e.g. "buy yes"
	CreatedAt    time.Time `json:"createdAt"`
}

func (s *Service) RecentTrades(ctx context.Context, marketID uuid.UUID, limit int) ([]PublicTrade, error) {
	rows, err := s.pool.Query(ctx, `SELECT t.yes_price_kobo, t.quantity, o.action || ' ' || o.outcome, t.created_at
		FROM trades t JOIN orders o ON o.id = t.taker_order_id WHERE t.market_id=$1 ORDER BY t.seq DESC LIMIT $2`, marketID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (PublicTrade, error) {
		var t PublicTrade
		err := r.Scan(&t.YesPriceKobo, &t.Quantity, &t.TakerSide, &t.CreatedAt)
		return t, err
	})
}

type PricePoint struct {
	Time         time.Time `json:"time"`
	YesPriceKobo int64     `json:"yesPriceKobo"`
}

// History returns hourly closing YES prices from trades.
func (s *Service) History(ctx context.Context, marketID uuid.UUID) ([]PricePoint, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT ON (date_trunc('hour', created_at)) date_trunc('hour', created_at), yes_price_kobo
		FROM trades WHERE market_id=$1 ORDER BY date_trunc('hour', created_at), seq DESC`, marketID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (PricePoint, error) {
		var p PricePoint
		err := r.Scan(&p.Time, &p.YesPriceKobo)
		return p, err
	})
}

func (s *Service) Categories(ctx context.Context) ([]Category, error) {
	rows, err := s.pool.Query(ctx, `SELECT c.id, c.name, (SELECT count(*) FROM markets m WHERE m.category_id = c.id
		AND m.status NOT IN ('draft','pending_approval'))::int FROM market_categories c ORDER BY c.sort_order, c.name`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Category, error) {
		var c Category
		err := r.Scan(&c.ID, &c.Name, &c.MarketCount)
		return c, err
	})
}

var categoryIDRe = regexp.MustCompile(`^[a-z0-9-]{2,40}$`)

func (s *Service) CreateCategory(ctx context.Context, actor uuid.UUID, id, name string) error {
	id, name = strings.TrimSpace(id), strings.TrimSpace(name)
	if !categoryIDRe.MatchString(id) || name == "" || len(name) > 60 {
		return apperr.Invalid("category id must be 2–40 lowercase letters, digits or dashes; name 1–60 characters")
	}
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO market_categories (id, name) VALUES ($1,$2)`, id, name); err != nil {
			if db.IsUniqueViolation(err) {
				return apperr.Conflict("category_exists", "that category already exists")
			}
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "category.create", EntityType: "category", EntityID: id})
	})
}

// ---- admin: create / edit / lifecycle ----

type MarketInput struct {
	Slug        string    `json:"slug"`
	Ticker      string    `json:"ticker"`
	Question    string    `json:"question"`
	Description string    `json:"description"`
	CategoryID  string    `json:"categoryId"`
	OpensAt     time.Time `json:"opensAt"`
	ClosesAt    time.Time `json:"closesAt"`
	ResolvesBy  time.Time `json:"resolvesBy"`
	YesRule     string    `json:"yesRule"`
	NoRule      string    `json:"noRule"`
	Sources     []Source  `json:"sources"`
	FeeBps      *int      `json:"feeBps"`
	MaxPosition *int      `json:"maxPosition"`
}

var slugRe = regexp.MustCompile(`^[a-z0-9-]{3,80}$`)
var tickerRe = regexp.MustCompile(`^[A-Z0-9-]{3,40}$`)

func (in *MarketInput) validate() error {
	in.Slug = strings.TrimSpace(in.Slug)
	in.Ticker = strings.ToUpper(strings.TrimSpace(in.Ticker))
	in.Question = strings.TrimSpace(in.Question)
	switch {
	case !slugRe.MatchString(in.Slug):
		return apperr.Invalid("slug must be 3–80 lowercase letters, digits or dashes")
	case !tickerRe.MatchString(in.Ticker):
		return apperr.Invalid("ticker must be 3–40 uppercase letters, digits or dashes")
	case len(in.Question) < 10 || len(in.Question) > 200 || !strings.HasSuffix(in.Question, "?"):
		return apperr.Invalid("question must be 10–200 characters and end with a question mark")
	case in.OpensAt.IsZero() || in.ClosesAt.IsZero() || in.ResolvesBy.IsZero():
		return apperr.Invalid("opensAt, closesAt and resolvesBy are required")
	case !in.ClosesAt.After(in.OpensAt):
		return apperr.Invalid("closesAt must be after opensAt")
	case in.ResolvesBy.Before(in.ClosesAt):
		return apperr.Invalid("resolvesBy must not be before closesAt")
	case len(strings.TrimSpace(in.YesRule)) < 10 || len(strings.TrimSpace(in.NoRule)) < 10:
		return apperr.Invalid("objective YES and NO resolution rules are required")
	case len(in.Sources) == 0:
		return apperr.Invalid("at least one authoritative resolution source is required")
	}
	for _, src := range in.Sources {
		u, err := url.Parse(src.URL)
		if err != nil || u.Scheme != "https" || u.Host == "" || strings.TrimSpace(src.Label) == "" {
			return apperr.Invalid("each source needs a label and an https URL")
		}
	}
	if in.FeeBps != nil && (*in.FeeBps < 0 || *in.FeeBps > 1000) {
		return apperr.Invalid("feeBps must be 0–1000")
	}
	if in.MaxPosition != nil && *in.MaxPosition < 1 {
		return apperr.Invalid("maxPosition must be positive")
	}
	return nil
}

func (s *Service) Create(ctx context.Context, actor uuid.UUID, in MarketInput, ip string) (uuid.UUID, error) {
	if err := in.validate(); err != nil {
		return uuid.Nil, err
	}
	id := uuid.New()
	fee, maxPos := 100, 100_000
	if in.FeeBps != nil {
		fee = *in.FeeBps
	}
	if in.MaxPosition != nil {
		maxPos = *in.MaxPosition
	}
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO markets (id, slug, ticker, question, description, category_id, opens_at, closes_at, resolves_by,
			fee_bps, max_position, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
			id, in.Slug, in.Ticker, in.Question, in.Description, in.CategoryID, in.OpensAt, in.ClosesAt, in.ResolvesBy, fee, maxPos, actor)
		switch {
		case db.IsUniqueViolation(err):
			return apperr.Conflict("market_exists", "a market with this slug or ticker already exists")
		case db.IsForeignKeyViolation(err):
			return apperr.Invalid("unknown category")
		case err != nil:
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO market_outcomes (market_id, outcome, label) VALUES ($1,'yes','Yes'), ($1,'no','No')`, id); err != nil {
			return err
		}
		if err := writeRulesAndSources(ctx, tx, id, in); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.create", EntityType: "market", EntityID: id.String(), IP: ip,
			Details: map[string]any{"slug": in.Slug, "question": in.Question}})
	})
	return id, err
}

func writeRulesAndSources(ctx context.Context, tx pgx.Tx, id uuid.UUID, in MarketInput) error {
	if _, err := tx.Exec(ctx, `INSERT INTO market_rules (market_id, yes_rule, no_rule) VALUES ($1,$2,$3)
		ON CONFLICT (market_id) DO UPDATE SET yes_rule=EXCLUDED.yes_rule, no_rule=EXCLUDED.no_rule, updated_at=now()`,
		id, strings.TrimSpace(in.YesRule), strings.TrimSpace(in.NoRule)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM market_sources WHERE market_id=$1`, id); err != nil {
		return err
	}
	for _, src := range in.Sources {
		if _, err := tx.Exec(ctx, `INSERT INTO market_sources (id, market_id, label, url) VALUES ($1,$2,$3,$4)`,
			uuid.New(), id, strings.TrimSpace(src.Label), src.URL); err != nil {
			return err
		}
	}
	return nil
}

// Update edits a market's definition. Terms are frozen once trading opens; after
// that only the description may change (and every change is audited).
func (s *Service) Update(ctx context.Context, actor, id uuid.UUID, in MarketInput, ip string) error {
	return db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		var status, oldDesc string
		if err := tx.QueryRow(ctx, `SELECT status, description FROM markets WHERE id=$1 FOR UPDATE`, id).Scan(&status, &oldDesc); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.NotFound("market")
			}
			return err
		}
		if status != "draft" && status != "pending_approval" {
			if _, err := tx.Exec(ctx, `UPDATE markets SET description=$2, updated_at=now() WHERE id=$1`, id, in.Description); err != nil {
				return err
			}
			return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.edit_description", EntityType: "market", EntityID: id.String(), IP: ip,
				Details: map[string]any{"before": oldDesc, "after": in.Description}})
		}
		if err := in.validate(); err != nil {
			return err
		}
		fee, maxPos := 100, 100_000
		if in.FeeBps != nil {
			fee = *in.FeeBps
		}
		if in.MaxPosition != nil {
			maxPos = *in.MaxPosition
		}
		if _, err := tx.Exec(ctx, `UPDATE markets SET slug=$2, ticker=$3, question=$4, description=$5, category_id=$6, opens_at=$7, closes_at=$8,
			resolves_by=$9, fee_bps=$10, max_position=$11, updated_at=now() WHERE id=$1`,
			id, in.Slug, in.Ticker, in.Question, in.Description, in.CategoryID, in.OpensAt, in.ClosesAt, in.ResolvesBy, fee, maxPos); err != nil {
			if db.IsUniqueViolation(err) {
				return apperr.Conflict("market_exists", "a market with this slug or ticker already exists")
			}
			return err
		}
		if err := writeRulesAndSources(ctx, tx, id, in); err != nil {
			return err
		}
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market.edit", EntityType: "market", EntityID: id.String(), IP: ip})
	})
}

var transitions = map[string]struct {
	from []string
	to   string
}{
	"submit":  {[]string{"draft"}, "pending_approval"},
	"publish": {[]string{"pending_approval"}, "open"},
	"reject":  {[]string{"pending_approval"}, "draft"},
	"pause":   {[]string{"open"}, "paused"},
	"resume":  {[]string{"paused"}, "open"},
}

// Transition applies a non-financial lifecycle step.
func (s *Service) Transition(ctx context.Context, actor, id uuid.UUID, action, ip string) (string, error) {
	t, ok := transitions[action]
	if !ok {
		return "", apperr.Invalid("unknown action %q", action)
	}
	var to string
	err := db.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		var status string
		if err := tx.QueryRow(ctx, `SELECT status FROM markets WHERE id=$1 FOR UPDATE`, id).Scan(&status); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.NotFound("market")
			}
			return err
		}
		allowed := false
		for _, f := range t.from {
			allowed = allowed || f == status
		}
		if !allowed {
			return apperr.Conflict("invalid_transition", "cannot %s a market that is %s", action, strings.ReplaceAll(status, "_", " "))
		}
		q := `UPDATE markets SET status=$2, updated_at=now() WHERE id=$1`
		if action == "publish" {
			q = `UPDATE markets SET status=$2, published_by=$3, updated_at=now() WHERE id=$1`
			if _, err := tx.Exec(ctx, q, id, t.to, actor); err != nil {
				return err
			}
		} else if _, err := tx.Exec(ctx, q, id, t.to); err != nil {
			return err
		}
		to = t.to
		return audit.Log(ctx, tx, audit.Entry{ActorID: &actor, Action: "market." + action, EntityType: "market", EntityID: id.String(), IP: ip,
			Details: map[string]any{"from": status, "to": t.to}})
	})
	return to, err
}

func itoa(i int) string {
	const digits = "0123456789"
	if i < 10 {
		return digits[i : i+1]
	}
	return itoa(i/10) + digits[i%10:i%10+1]
}
