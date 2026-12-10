import { test } from "node:test";
import assert from "node:assert/strict";
import type { ApiMarket } from "./api-types.ts";
import { change24hPts, historyToPoints, impliedPct, isTradable, toMarket } from "./markets.ts";

const base: ApiMarket = {
  id: "m1",
  slug: "s",
  ticker: "T",
  question: "Q?",
  description: "",
  categoryId: "economics",
  status: "open",
  opensAt: "2026-01-01T00:00:00Z",
  closesAt: "2999-01-01T00:00:00Z",
  resolvesBy: "2999-01-02T00:00:00Z",
  settlementValueKobo: 100_000,
  tickKobo: 100,
  feeBps: 100,
  maxPosition: 100_000,
  lastPriceKobo: 65_000,
  yesRule: "",
  noRule: "",
  sources: [],
  volumeContracts: 10,
  volumeKobo: 650_000,
  traders: 2,
  openInterest: 10,
  change24hKobo: 4_200,
  yesAskKobo: 65_500,
  noAskKobo: 35_500,
  createdAt: "2026-01-01T00:00:00Z",
  orderBook: { yesBids: [{ priceKobo: 64_500, contracts: 7 }], noBids: [{ priceKobo: 34_500, contracts: 9 }] },
};

test("toMarket converts kobo prices to whole naira and keeps money in bigint kobo", () => {
  const m = toMarket(base);
  assert.equal(m.lastPriceNaira, 650);
  assert.equal(m.yesAskNaira, 655);
  assert.equal(m.noAskNaira, 355);
  assert.equal(m.settlementNaira, 1000);
  assert.equal(m.volumeKobo, 650_000n);
  assert.deepEqual(m.yesBids, [{ priceNaira: 645, contracts: 7 }]);
  assert.deepEqual(m.noBids, [{ priceNaira: 345, contracts: 9 }]);
});

test("list responses without a book map to empty ladders", () => {
  const m = toMarket({ ...base, orderBook: undefined });
  assert.deepEqual(m.yesBids, []);
  assert.deepEqual(m.noBids, []);
});

test("impliedPct uses last trade, then book midpoint, then 50", () => {
  assert.equal(impliedPct(toMarket(base)), 65);
  // No trades: best YES bid = 1000 − 355 = 645, ask 655 → mid 650 → 65%.
  assert.equal(impliedPct(toMarket({ ...base, lastPriceKobo: null })), 65);
  assert.equal(impliedPct(toMarket({ ...base, lastPriceKobo: null, yesAskKobo: null })), 50);
});

test("change24hPts is in probability points and 0 when unknown", () => {
  assert.equal(change24hPts(toMarket(base)), 4.2);
  assert.equal(change24hPts(toMarket({ ...base, change24hKobo: null })), 0);
});

test("isTradable needs an open market before its close time", () => {
  assert.equal(isTradable(toMarket(base)), true);
  assert.equal(isTradable(toMarket({ ...base, status: "paused" })), false);
  assert.equal(isTradable(toMarket({ ...base, closesAt: "2000-01-01T00:00:00Z" })), false);
});

test("historyToPoints sorts out duplicate times and extends a single trade to now", () => {
  const m = toMarket(base);
  const t0 = Date.parse("2026-12-01T10:00:00Z") / 1000;
  const pts = historyToPoints(
    [
      { time: "2026-12-01T10:00:00Z", yesPriceKobo: 60_000 },
      { time: "2026-12-01T10:00:00Z", yesPriceKobo: 61_000 },
    ],
    m,
    t0 + 7200,
  );
  assert.deepEqual(pts, [
    { time: t0, pct: 61 },
    { time: t0 + 7200, pct: 65 },
  ]);
  assert.deepEqual(historyToPoints([], m, t0), []);
});
