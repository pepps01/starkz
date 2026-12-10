// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
import { naira, type Kobo } from "./money";

/**
 * Order-ticket quote maths for binary YES/NO contracts.
 *
 * This is the client-side *preview* only. The exchange backend must recompute
 * every figure authoritatively; the frontend is never trusted for confirmation.
 */

export type Outcome = "yes" | "no";
export type Side = "buy" | "sell";

export const SETTLEMENT_NAIRA = 1_000; // virtual settlement value per winning contract (configurable)
export const MIN_PRICE_NAIRA = 1;
export const MAX_PRICE_NAIRA = SETTLEMENT_NAIRA - 1;
export const DEFAULT_FEE_BPS = 100; // 1.00% placeholder until fees are configured in admin

export interface QuoteInput {
  side: Side;
  priceNaira: number; // whole naira per contract, 1..999
  contracts: number; // whole contracts, >= 1
  feeBps?: number; // basis points on notional
  settlementNaira?: number;
}

export interface Quote {
  notional: Kobo; // price × contracts
  fee: Kobo;
  /** Buy: what the user pays (notional + fee). Sell: what the user receives (notional − fee). */
  total: Kobo;
  /** Buy only: settlement value if the chosen outcome wins. */
  payoutIfWin: Kobo;
  /** Buy only: payout − total. */
  maxProfit: Kobo;
  impliedProbabilityPct: number; // display only
}

export type QuoteResult = { ok: true; quote: Quote } | { ok: false; error: string };

/** Fee rounded UP to the next kobo, so fees are never under-collected. */
export function feeFor(notional: Kobo, feeBps: number): Kobo {
  if (!Number.isInteger(feeBps) || feeBps < 0) throw new Error("feeBps must be a non-negative integer");
  const bps = BigInt(feeBps);
  return (notional * bps + 9_999n) / 10_000n;
}

export function quoteOrder(input: QuoteInput): QuoteResult {
  const { side, priceNaira, contracts } = input;
  const feeBps = input.feeBps ?? DEFAULT_FEE_BPS;
  const settlementNaira = input.settlementNaira ?? SETTLEMENT_NAIRA;

  if (!Number.isInteger(priceNaira) || priceNaira < MIN_PRICE_NAIRA || priceNaira > settlementNaira - 1) {
    return { ok: false, error: `Price must be a whole number from ₦${MIN_PRICE_NAIRA} to ₦${settlementNaira - 1}` };
  }
  if (!Number.isInteger(contracts) || contracts < 1) {
    return { ok: false, error: "Enter at least 1 whole contract" };
  }

  const qty = BigInt(contracts);
  const notional = naira(priceNaira) * qty;
  const fee = feeFor(notional, feeBps);
  const payoutIfWin = side === "buy" ? naira(settlementNaira) * qty : 0n;
  const total = side === "buy" ? notional + fee : notional - fee;
  const maxProfit = side === "buy" ? payoutIfWin - total : 0n;

  return {
    ok: true,
    quote: {
      notional,
      fee,
      total,
      payoutIfWin,
      maxProfit,
      impliedProbabilityPct: Math.round((priceNaira / settlementNaira) * 100),
    },
  };
}

/** In a binary market a YES bid at p is equivalent to a NO ask at (settlement − p). */
export function complementPrice(priceNaira: number, settlementNaira = SETTLEMENT_NAIRA): number {
  return settlementNaira - priceNaira;
}

export interface TakeLevel {
  priceNaira: number;
  contracts: number;
}

export type MarketQuoteResult =
  | { ok: true; quote: Quote; filled: number; unfilled: number; avgPriceKobo: Kobo; worstPriceNaira: number }
  | { ok: false; error: string };

/**
 * Estimate a marketable order by walking the opposite side of the book.
 * `levels` must be ordered best-first (lowest price for buys, highest for sells).
 * Contracts that cannot be filled from visible liquidity are reported as `unfilled`.
 */
export function quoteMarketOrder(input: {
  side: Side;
  levels: TakeLevel[];
  contracts: number;
  feeBps?: number;
  settlementNaira?: number;
}): MarketQuoteResult {
  const { side, levels, contracts } = input;
  const feeBps = input.feeBps ?? DEFAULT_FEE_BPS;
  const settlementNaira = input.settlementNaira ?? SETTLEMENT_NAIRA;
  if (!Number.isInteger(contracts) || contracts < 1) return { ok: false, error: "Enter at least 1 whole contract" };
  if (levels.length === 0) return { ok: false, error: "No liquidity on the book right now — use a limit order" };

  let remaining = contracts;
  let notional = 0n;
  let worst = levels[0].priceNaira;
  for (const lvl of levels) {
    if (remaining === 0) break;
    const take = Math.min(remaining, lvl.contracts);
    notional += naira(lvl.priceNaira) * BigInt(take);
    remaining -= take;
    worst = lvl.priceNaira;
  }
  const filled = contracts - remaining;
  if (filled === 0) return { ok: false, error: "No liquidity on the book right now — use a limit order" };

  const qty = BigInt(filled);
  const fee = feeFor(notional, feeBps);
  const payoutIfWin = side === "buy" ? naira(settlementNaira) * qty : 0n;
  const total = side === "buy" ? notional + fee : notional - fee;
  const avgPriceKobo = notional / qty;
  return {
    ok: true,
    filled,
    unfilled: remaining,
    avgPriceKobo,
    worstPriceNaira: worst,
    quote: {
      notional,
      fee,
      total,
      payoutIfWin,
      maxProfit: side === "buy" ? payoutIfWin - total : 0n,
      impliedProbabilityPct: Math.round(Number((avgPriceKobo * 100n) / naira(settlementNaira))),
    },
  };
}
