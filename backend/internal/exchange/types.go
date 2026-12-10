// Package exchange implements order entry, the central limit order book matching
// engine, positions, and market settlement.
//
// # Single YES book
//
// Every order is mapped onto one YES-denominated book so that YES and NO orders
// interact consistently (S = settlement value, e.g. ₦1,000):
//
//	buy  YES @p  -> bid @p        sell YES @p -> ask @p
//	sell NO  @q  -> bid @(S-q)    buy  NO  @q -> ask @(S-q)
//
// A match between a bid and an ask at YES price P is one of four trade kinds:
//
//	bid=buy YES, ask=sell YES : transfer_yes  (YES moves seller -> buyer)
//	bid=buy YES, ask=buy NO   : mint          (a new YES/NO pair is created; S enters escrow)
//	bid=sell NO, ask=sell YES : burn          (a YES/NO pair is destroyed; S leaves escrow)
//	bid=sell NO, ask=buy NO   : transfer_no   (NO moves seller -> buyer)
//
// Cash always flows through the market escrow account: buyers pay their outcome
// price into escrow, sellers are paid their outcome price out of escrow. Hence
// escrow == S × outstanding pairs at all times (checked by ledger.Reconcile).
//
// # Matching
//
// Price-time priority; trades execute at the resting (maker) order's price.
// All matching for a market is serialised by a row lock on the market inside a
// single database transaction, so execution is atomic and deterministic.
package exchange

import (
	"time"

	"github.com/google/uuid"
)

type Order struct {
	ID              uuid.UUID  `json:"id"`
	Seq             int64      `json:"seq"`
	MarketID        uuid.UUID  `json:"marketId"`
	UserID          uuid.UUID  `json:"-"`
	ClientOrderID   string     `json:"clientOrderId"`
	Action          string     `json:"action"`
	Outcome         string     `json:"outcome"`
	Type            string     `json:"type"`
	LimitPriceKobo  int64      `json:"limitPriceKobo"`
	BookSide        string     `json:"-"`
	BookPriceKobo   int64      `json:"-"`
	Quantity        int        `json:"quantity"`
	FilledQuantity  int        `json:"filledQuantity"`
	ReservedKobo    int64      `json:"reservedKobo"`
	Status          string     `json:"status"`
	CancelReason    *string    `json:"cancelReason,omitempty"`
	ReplacesOrderID *uuid.UUID `json:"replacesOrderId,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

func (o *Order) Remaining() int { return o.Quantity - o.FilledQuantity }
func (o *Order) Active() bool   { return o.Status == "open" || o.Status == "partially_filled" }

type Fill struct {
	ID        uuid.UUID `json:"id"`
	OrderID   uuid.UUID `json:"orderId"`
	TradeID   uuid.UUID `json:"tradeId"`
	MarketID  uuid.UUID `json:"marketId"`
	Action    string    `json:"action"`
	Outcome   string    `json:"outcome"`
	PriceKobo int64     `json:"priceKobo"`
	Quantity  int       `json:"quantity"`
	FeeKobo   int64     `json:"feeKobo"`
	IsTaker   bool      `json:"isTaker"`
	CreatedAt time.Time `json:"createdAt"`
}

type PlaceOrderInput struct {
	ClientOrderID string `json:"clientOrderId"`
	Action        string `json:"action"`  // buy | sell
	Outcome       string `json:"outcome"` // yes | no
	Type          string `json:"type"`    // limit | market
	PriceKobo     int64  `json:"priceKobo"`
	Quantity      int    `json:"quantity"`
}

type PlaceOrderResult struct {
	Order     Order  `json:"order"`
	Fills     []Fill `json:"fills"`
	Duplicate bool   `json:"duplicate"`
}

type market struct {
	ID          uuid.UUID
	Slug        string
	Status      string
	OpensAt     time.Time
	ClosesAt    time.Time
	Settlement  int64
	Tick        int64
	FeeBps      int
	MaxPosition int
	CreatedBy   uuid.UUID
}

// FeeFor returns the fee on notional, rounded up to the next kobo.
func FeeFor(notional int64, bps int) int64 {
	if notional <= 0 || bps <= 0 {
		return 0
	}
	return (notional*int64(bps) + 9_999) / 10_000
}

// requiredReserve is the cash a buy order must hold for `remaining` contracts at
// limit L: notional + fee + 1 kobo per contract to absorb per-fill fee rounding.
func requiredReserve(limit int64, remaining int, bps int) int64 {
	n := limit * int64(remaining)
	return n + FeeFor(n, bps) + int64(remaining)
}

func bookPlacement(action, outcome string, price, settlement int64) (side string, bookPrice int64) {
	switch {
	case action == "buy" && outcome == "yes":
		return "bid", price
	case action == "sell" && outcome == "no":
		return "bid", settlement - price
	case action == "sell" && outcome == "yes":
		return "ask", price
	default: // buy no
		return "ask", settlement - price
	}
}

func tradeKind(bid, ask *Order) string {
	switch {
	case bid.Action == "buy" && ask.Action == "sell":
		if bid.Outcome == "yes" {
			return "transfer_yes"
		}
		return "transfer_no" // unreachable: a buy bid is always YES
	case bid.Action == "buy" && ask.Action == "buy":
		return "mint"
	case bid.Action == "sell" && ask.Action == "sell":
		return "burn"
	default: // sell NO bid vs buy NO ask
		return "transfer_no"
	}
}

// outcomePrice converts a YES book price into the price paid/received in o's outcome.
func outcomePrice(o *Order, yesPrice, settlement int64) int64 {
	if o.Outcome == "yes" {
		return yesPrice
	}
	return settlement - yesPrice
}
