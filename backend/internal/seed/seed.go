// Package seed loads SAMPLE markets for local development. Never run in production.
package seed

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/starz/exchange/internal/audit"
	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/markets"
	"github.com/starz/exchange/internal/platform/db"
)

func day(y int, m time.Month, d int) time.Time { return time.Date(y, m, d, 22, 59, 0, 0, time.UTC) } // 23:59 WAT

// SampleMarkets creates (if absent) and opens the sample markets shown in the UI.
// A dedicated "seed" admin account is used as creator so real admins remain eligible
// to approve resolutions under the two-person rule.
func SampleMarkets(ctx context.Context, pool *pgxpool.Pool, _ uuid.UUID) (int, error) {
	creator, err := seedUser(ctx, pool)
	if err != nil {
		return 0, err
	}
	svc := markets.NewService(pool)
	opens := time.Now().Add(-time.Hour)
	list := []markets.MarketInput{
		{Slug: "cbn-mpr-cut-mar-2027", Ticker: "CBN-MPR-CUT-MAR27", CategoryID: "economics",
			Question:    "Will the CBN reduce the Monetary Policy Rate before 1 March 2027?",
			Description: "Tracks whether the Central Bank of Nigeria's Monetary Policy Committee lowers the Monetary Policy Rate at any meeting before 1 March 2027.",
			YesRule:     "The CBN Monetary Policy Committee announces a reduction of the MPR, effective on or before 28 February 2027, in an official MPC communiqué.",
			NoRule:      "The MPR is held or increased at every MPC meeting up to and including 28 February 2027, or the MPC does not meet in this period.",
			Sources:     []markets.Source{{Label: "CBN — MPC communiqués", URL: "https://www.cbn.gov.ng/MonetaryPolicy/"}},
			ClosesAt:    day(2027, 2, 28), ResolvesBy: day(2027, 3, 3)},
		{Slug: "super-eagles-afcon-2027-qf", Ticker: "AFCON27-NGA-QF", CategoryID: "sports",
			Question:    "Will the Super Eagles reach the AFCON 2027 quarter-finals?",
			Description: "Tracks whether Nigeria's senior men's national team qualifies for the quarter-final stage of AFCON 2027.",
			YesRule:     "Nigeria plays in an AFCON 2027 quarter-final match, as published by CAF.",
			NoRule:      "Nigeria does not qualify for the tournament or is eliminated before the quarter-finals.",
			Sources:     []markets.Source{{Label: "CAF — official results", URL: "https://www.cafonline.com/"}},
			ClosesAt:    day(2027, 1, 15), ResolvesBy: day(2027, 7, 20)},
		{Slug: "ngn-usd-above-1600-dec-2026", Ticker: "NGNUSD-1600-DEC26", CategoryID: "economics",
			Question:    "Will the official ₦/$ rate close above ₦1,600 on 31 December 2026?",
			Description: "Tracks the closing official naira–dollar exchange rate published by the CBN for 31 December 2026.",
			YesRule:     "The CBN-published closing official rate for 31 December 2026 is above ₦1,600 per US$1.",
			NoRule:      "The published closing rate is ₦1,600 or below.",
			Sources:     []markets.Source{{Label: "CBN — exchange rates", URL: "https://www.cbn.gov.ng/rates/ExchRateByCurrency.html"}},
			ClosesAt:    day(2026, 12, 31), ResolvesBy: day(2027, 1, 5)},
		{Slug: "inflation-below-20-jan-2027", Ticker: "CPI-JAN27-LT20", CategoryID: "economics",
			Question:    "Will headline inflation be below 20% in the January 2027 NBS release?",
			Description: "Tracks the year-on-year headline inflation figure in the NBS Consumer Price Index report covering January 2027.",
			YesRule:     "The NBS CPI report for January 2027 shows headline year-on-year inflation below 20.00%.",
			NoRule:      "The reported figure is 20.00% or higher.",
			Sources:     []markets.Source{{Label: "NBS — CPI reports", URL: "https://nigerianstat.gov.ng/"}},
			ClosesAt:    day(2027, 2, 14), ResolvesBy: day(2027, 2, 20)},
		{Slug: "btc-above-150k-jun-2027", Ticker: "BTC-150K-JUN27", CategoryID: "crypto",
			Question:    "Will Bitcoin trade above $150,000 on 30 June 2027?",
			Description: "Tracks the BTC/USD reference price at 23:59 UTC on 30 June 2027.",
			YesRule:     "The CF Benchmarks Bitcoin Reference Rate for 30 June 2027 is above US$150,000.",
			NoRule:      "The reference rate is US$150,000 or below.",
			Sources:     []markets.Source{{Label: "CF Benchmarks — BRR", URL: "https://www.cfbenchmarks.com/"}},
			ClosesAt:    day(2027, 6, 30), ResolvesBy: day(2027, 7, 1)},
		{Slug: "nigerian-grammy-2027", Ticker: "GRAMMY27-NGA", CategoryID: "entertainment",
			Question:    "Will a Nigerian artist win a Grammy at the 2027 ceremony?",
			Description: "Tracks whether any artist of Nigerian nationality is named a winner in any category at the 2027 Grammy Awards.",
			YesRule:     "The Recording Academy lists at least one Nigerian artist as a 2027 Grammy winner.",
			NoRule:      "No Nigerian artist is listed as a winner.",
			Sources:     []markets.Source{{Label: "Recording Academy — winners", URL: "https://www.grammy.com/awards"}},
			ClosesAt:    day(2027, 2, 7), ResolvesBy: day(2027, 2, 10)},
		{Slug: "dangote-650k-bpd-jun-2027", Ticker: "DANGOTE-650K", CategoryID: "business",
			Question:    "Will Dangote Refinery run at 650,000 bpd before 30 June 2027?",
			Description: "Tracks whether the Dangote Petroleum Refinery publicly confirms sustained operation at its full nameplate capacity.",
			YesRule:     "Dangote Industries or the NMDPRA confirms operation at 650,000 barrels per day before 30 June 2027.",
			NoRule:      "No such confirmation is published before the deadline.",
			Sources:     []markets.Source{{Label: "NMDPRA — publications", URL: "https://www.nmdpra.gov.ng/"}},
			ClosesAt:    day(2027, 6, 30), ResolvesBy: day(2027, 7, 15)},
		{Slug: "ncc-5g-25m-q1-2027", Ticker: "NCC-5G-25M-Q127", CategoryID: "technology",
			Question:    "Will Nigeria pass 25 million 5G subscriptions in NCC Q1 2027 data?",
			Description: "Tracks the 5G subscription total in the Nigerian Communications Commission's industry statistics for Q1 2027.",
			YesRule:     "NCC industry statistics for March 2027 report more than 25,000,000 5G subscriptions.",
			NoRule:      "The reported figure is 25,000,000 or fewer.",
			Sources:     []markets.Source{{Label: "NCC — industry statistics", URL: "https://www.ncc.gov.ng/"}},
			ClosesAt:    day(2027, 3, 31), ResolvesBy: day(2027, 5, 15)},
	}
	created := 0
	for _, in := range list {
		in.OpensAt = opens
		var exists bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM markets WHERE slug=$1)`, in.Slug).Scan(&exists); err != nil {
			return created, err
		}
		if exists {
			continue
		}
		id, err := svc.Create(ctx, creator, in, "seed")
		if err != nil {
			return created, err
		}
		err = db.WithTx(ctx, pool, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, `UPDATE markets SET status='open', published_by=$2 WHERE id=$1`, id, creator); err != nil {
				return err
			}
			return audit.Log(ctx, tx, audit.Entry{ActorID: &creator, Action: "market.publish", EntityType: "market", EntityID: id.String(),
				Details: map[string]any{"via": "seed"}})
		})
		if err != nil {
			return created, err
		}
		created++
	}
	return created, nil
}

func seedUser(ctx context.Context, pool *pgxpool.Pool) (uuid.UUID, error) {
	var id uuid.UUID
	err := pool.QueryRow(ctx, `SELECT id FROM users WHERE email='seed@starz.local'`).Scan(&id)
	if err == nil {
		return id, nil
	}
	hash, err := auth.HashPassword(uuid.NewString()) // unusable random password
	if err != nil {
		return id, err
	}
	id = uuid.New()
	err = db.WithTx(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO users (id, email, password_hash, status) VALUES ($1,'seed@starz.local',$2,'suspended')`, id, hash); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO user_profiles (user_id, display_name) VALUES ($1,'Sample data')`, id)
		return err
	})
	return id, err
}
