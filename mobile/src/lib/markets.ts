// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
/**
 * UI market model, mapped from the exchange API (see api-types.ts).
 * Prices are shown in whole naira; money totals stay in integer kobo (bigint).
 */
import type { ApiBookLevel, ApiMarket, ApiMarketStatus, ApiPricePoint } from "./api-types";
import type { Kobo } from "./money";

export type CategoryId =
  | "politics"
  | "economics"
  | "sports"
  | "entertainment"
  | "technology"
  | "business"
  | "crypto"
  | "global";

export interface Category {
  id: CategoryId;
  name: string;
  /** SVG path data for a 24×24 stroke icon. */
  icon: string;
}

export type MarketStatus = ApiMarketStatus;

export interface BookLevel {
  priceNaira: number;
  contracts: number;
}

export interface PricePoint {
  /** Unix seconds (UTC). */
  time: number;
  /** YES implied probability, 0–100. */
  pct: number;
}

export interface Market {
  id: string;
  slug: string;
  ticker: string;
  question: string;
  description: string;
  categoryId: string;
  status: MarketStatus;
  opensAt: string; // ISO timestamp
  closesAt: string;
  resolvesBy: string;
  yesRule: string;
  noRule: string;
  sources: { label: string; url: string }[];
  settlementNaira: number;
  feeBps: number;
  maxPosition: number;
  /** Last traded YES price, or null before the first trade. */
  lastPriceNaira: number | null;
  /** Change in the YES price over 24h, in naira, or null if unknown. */
  change24hNaira: number | null;
  volumeKobo: Kobo;
  volumeContracts: number;
  traders: number;
  openInterest: number;
  /** Best price to BUY each outcome now, or null with no liquidity. */
  yesAskNaira: number | null;
  noAskNaira: number | null;
  /** Resting bids to buy YES / NO, best first. Empty on list responses. */
  yesBids: BookLevel[];
  noBids: BookLevel[];
}

export const CATEGORIES: Category[] = [
  { id: "politics", name: "Politics & Governance", icon: "M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-6 10 6" },
  { id: "economics", name: "Economics & Finance", icon: "M3 17l6-6 4 4 8-8M15 7h6v6" },
  { id: "sports", name: "Sports", icon: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7l4 3-1.5 5h-5L8 10z" },
  { id: "entertainment", name: "Entertainment", icon: "M9 18V5l12-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM21 16a3 3 0 11-6 0 3 3 0 016 0z" },
  { id: "technology", name: "Technology", icon: "M4 5h16v11H4zM8 20h8M12 16v4" },
  { id: "business", name: "Business", icon: "M3 7h18v13H3zM8 7V4h8v3" },
  { id: "crypto", name: "Crypto & Digital Assets", icon: "M12 2l9 5v10l-9 5-9-5V7z" },
  { id: "global", name: "Global Events", icon: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" },
];

export function categoryName(id: string): string {
  return CATEGORIES.find((c) => c.id === id)?.name ?? id;
}

// ---- mapping -------------------------------------------------------------------

const toNaira = (kobo: number) => Math.round(kobo / 100);
const nullableNaira = (kobo: number | null | undefined) => (kobo == null ? null : toNaira(kobo));
const levels = (l: ApiBookLevel[] | undefined): BookLevel[] =>
  (l ?? []).map((x) => ({ priceNaira: toNaira(x.priceKobo), contracts: x.contracts }));

export function toMarket(a: ApiMarket): Market {
  return {
    id: a.id,
    slug: a.slug,
    ticker: a.ticker,
    question: a.question,
    description: a.description,
    categoryId: a.categoryId,
    status: a.status,
    opensAt: a.opensAt,
    closesAt: a.closesAt,
    resolvesBy: a.resolvesBy,
    yesRule: a.yesRule,
    noRule: a.noRule,
    sources: a.sources ?? [],
    settlementNaira: toNaira(a.settlementValueKobo),
    feeBps: a.feeBps,
    maxPosition: a.maxPosition,
    lastPriceNaira: nullableNaira(a.lastPriceKobo),
    change24hNaira: nullableNaira(a.change24hKobo),
    volumeKobo: BigInt(a.volumeKobo),
    volumeContracts: a.volumeContracts,
    traders: a.traders,
    openInterest: a.openInterest,
    yesAskNaira: nullableNaira(a.yesAskKobo),
    noAskNaira: nullableNaira(a.noAskKobo),
    yesBids: levels(a.orderBook?.yesBids),
    noBids: levels(a.orderBook?.noBids),
  };
}

// ---- derived values ------------------------------------------------------------

export function bestYesAsk(m: Market): number | null {
  return m.yesAskNaira;
}
export function bestNoAsk(m: Market): number | null {
  return m.noAskNaira;
}

/** YES probability (0–100): last trade, else the book midpoint, else 50. */
export function impliedPct(m: Market): number {
  if (m.lastPriceNaira !== null) return Math.round((m.lastPriceNaira / m.settlementNaira) * 100);
  const bid = m.noAskNaira !== null ? m.settlementNaira - m.noAskNaira : null; // best YES bid
  if (m.yesAskNaira !== null && bid !== null) return Math.round(((m.yesAskNaira + bid) / 2 / m.settlementNaira) * 100);
  return 50;
}

/** 24h change in YES probability points (0 when unknown). */
export function change24hPts(m: Market): number {
  if (m.change24hNaira === null) return 0;
  return Math.round((m.change24hNaira / m.settlementNaira) * 1000) / 10;
}

export function isTradable(m: Market): boolean {
  return m.status === "open" && Date.parse(m.closesAt) > Date.now();
}

export const STATUS_TEXT: Record<MarketStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  open: "Open for trading",
  paused: "Trading paused",
  closed: "Trading closed",
  under_review: "Under review",
  resolved_yes: "Resolved Yes",
  resolved_no: "Resolved No",
  cancelled: "Cancelled",
};

/**
 * Chart points from hourly trade history. The series is extended to `nowSec` at the
 * latest probability so a market with a single trade still draws a line.
 */
export function historyToPoints(history: ApiPricePoint[], m: Market, nowSec = Math.floor(Date.now() / 1000)): PricePoint[] {
  const pts: PricePoint[] = [];
  for (const h of history) {
    const time = Math.floor(Date.parse(h.time) / 1000);
    const pct = Math.round((h.yesPriceKobo / 100 / m.settlementNaira) * 1000) / 10;
    if (pts.length && pts[pts.length - 1].time >= time) pts[pts.length - 1] = { time: pts[pts.length - 1].time, pct };
    else pts.push({ time, pct });
  }
  if (pts.length && nowSec > pts[pts.length - 1].time) {
    pts.push({ time: nowSec, pct: m.lastPriceNaira !== null ? (m.lastPriceNaira / m.settlementNaira) * 100 : pts[pts.length - 1].pct });
  }
  return pts;
}
