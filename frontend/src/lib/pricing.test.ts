// Run with: npm test  (uses Node's built-in test runner and TypeScript type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteOrder, quoteMarketOrder, feeFor, complementPrice } from "./pricing.ts";
import { formatNaira, formatNairaCompact, naira } from "./money.ts";

test("spec example: 100 YES at ₦650 costs ₦65,000 before fees and pays ₦100,000", () => {
  const r = quoteOrder({ side: "buy", priceNaira: 650, contracts: 100, feeBps: 0 });
  assert.ok(r.ok);
  assert.equal(r.quote.notional, naira(65_000));
  assert.equal(r.quote.payoutIfWin, naira(100_000));
  assert.equal(r.quote.maxProfit, naira(35_000));
  assert.equal(r.quote.impliedProbabilityPct, 65);
});

test("1% fee is added to a buy and deducted from a sell", () => {
  const buy = quoteOrder({ side: "buy", priceNaira: 650, contracts: 100, feeBps: 100 });
  assert.ok(buy.ok);
  assert.equal(buy.quote.fee, naira(650));
  assert.equal(buy.quote.total, naira(65_650));
  assert.equal(formatNaira(buy.quote.total), "₦65,650.00");
  assert.equal(buy.quote.maxProfit, naira(34_350));

  const sell = quoteOrder({ side: "sell", priceNaira: 650, contracts: 100, feeBps: 100 });
  assert.ok(sell.ok);
  assert.equal(sell.quote.total, naira(64_350));
  assert.equal(sell.quote.payoutIfWin, 0n);
});

test("fees round up to the next kobo", () => {
  assert.equal(feeFor(1n, 100), 1n); // 0.01 kobo -> 1 kobo
  assert.equal(feeFor(10_000n, 100), 100n); // exact
  assert.equal(feeFor(10_001n, 100), 101n);
});

test("rejects invalid prices and quantities", () => {
  assert.equal(quoteOrder({ side: "buy", priceNaira: 0, contracts: 1 }).ok, false);
  assert.equal(quoteOrder({ side: "buy", priceNaira: 1000, contracts: 1 }).ok, false);
  assert.equal(quoteOrder({ side: "buy", priceNaira: 650.5, contracts: 1 }).ok, false);
  assert.equal(quoteOrder({ side: "buy", priceNaira: 650, contracts: 0 }).ok, false);
  assert.equal(quoteOrder({ side: "buy", priceNaira: 650, contracts: 1.5 }).ok, false);
});

test("YES and NO prices are complementary", () => {
  assert.equal(complementPrice(650), 350);
  assert.equal(complementPrice(1), 999);
});

test("formatNaira handles negatives and grouping", () => {
  assert.equal(formatNaira(naira(-1_234_567)), "−₦1,234,567.00");
  assert.equal(formatNaira(5n), "₦0.05");
});

test("market order walks the book and reports average and unfilled", () => {
  const levels = [
    { priceNaira: 650, contracts: 60 },
    { priceNaira: 660, contracts: 30 },
  ];
  const r = quoteMarketOrder({ side: "buy", levels, contracts: 100, feeBps: 0 });
  assert.ok(r.ok);
  assert.equal(r.filled, 90);
  assert.equal(r.unfilled, 10);
  assert.equal(r.quote.notional, naira(650 * 60 + 660 * 30));
  assert.equal(r.worstPriceNaira, 660);
  assert.equal(r.quote.payoutIfWin, naira(90_000));
});

test("market order on an empty book is rejected", () => {
  const r = quoteMarketOrder({ side: "buy", levels: [], contracts: 5 });
  assert.equal(r.ok, false);
});

test("compact naira formatting", () => {
  assert.equal(formatNairaCompact(naira(48_200_000)), "₦48.2M");
  assert.equal(formatNairaCompact(naira(843_000)), "₦843K");
  assert.equal(formatNairaCompact(naira(3_000_000)), "₦3M");
  assert.equal(formatNairaCompact(naira(950)), "₦950");
});
