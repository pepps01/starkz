package exchange

import "testing"

func TestFeeForRoundsUp(t *testing.T) {
	cases := []struct {
		notional int64
		bps      int
		want     int64
	}{
		{6_500_000, 100, 65_000}, // ₦65,000 @1% = ₦650
		{1, 100, 1},              // fractional kobo rounds up
		{10_001, 100, 101},
		{0, 100, 0},
		{5_000, 0, 0},
	}
	for _, c := range cases {
		if got := FeeFor(c.notional, c.bps); got != c.want {
			t.Errorf("FeeFor(%d,%d)=%d want %d", c.notional, c.bps, got, c.want)
		}
	}
}

func TestBookPlacementMapsOntoSingleYesBook(t *testing.T) {
	const S = 100_000
	cases := []struct {
		action, outcome string
		price           int64
		side            string
		book            int64
	}{
		{"buy", "yes", 65_000, "bid", 65_000},
		{"sell", "yes", 65_000, "ask", 65_000},
		{"buy", "no", 35_000, "ask", 65_000},
		{"sell", "no", 35_000, "bid", 65_000},
	}
	for _, c := range cases {
		side, book := bookPlacement(c.action, c.outcome, c.price, S)
		if side != c.side || book != c.book {
			t.Errorf("%s %s @%d -> %s @%d, want %s @%d", c.action, c.outcome, c.price, side, book, c.side, c.book)
		}
	}
}

func TestTradeKinds(t *testing.T) {
	o := func(action, outcome string) *Order { return &Order{Action: action, Outcome: outcome} }
	cases := []struct {
		bid, ask *Order
		want     string
	}{
		{o("buy", "yes"), o("sell", "yes"), "transfer_yes"},
		{o("buy", "yes"), o("buy", "no"), "mint"},
		{o("sell", "no"), o("sell", "yes"), "burn"},
		{o("sell", "no"), o("buy", "no"), "transfer_no"},
	}
	for _, c := range cases {
		if got := tradeKind(c.bid, c.ask); got != c.want {
			t.Errorf("bid %s %s vs ask %s %s = %s, want %s", c.bid.Action, c.bid.Outcome, c.ask.Action, c.ask.Outcome, got, c.want)
		}
	}
}

// The reservation held for the remainder of a buy order must always cover what fills can consume.
func TestRequiredReserveCoversFeeRounding(t *testing.T) {
	for _, limit := range []int64{100, 3_300, 65_000, 99_900} {
		for q := 1; q <= 50; q++ {
			reserved := requiredReserve(limit, q, 100)
			// Worst case: q fills of 1 contract each, all at the limit.
			var consumed int64
			for i := 0; i < q; i++ {
				consumed += limit + FeeFor(limit, 100)
			}
			if consumed > reserved {
				t.Fatalf("limit %d qty %d: consumed %d > reserved %d", limit, q, consumed, reserved)
			}
		}
	}
}
