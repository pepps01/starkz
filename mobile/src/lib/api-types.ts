// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
/**
 * JSON shapes returned by the Starz exchange API (backend/internal/...). All money is
 * integer kobo; prices are kobo too, in whole-naira steps (tickKobo = 100).
 */

export interface ApiSource {
  label: string;
  url: string;
}

export interface ApiBookLevel {
  priceKobo: number;
  contracts: number;
}

export interface ApiOrderBook {
  /** Resting bids to buy YES, best (highest) first. */
  yesBids: ApiBookLevel[];
  /** Resting bids to buy NO, best (highest) first. */
  noBids: ApiBookLevel[];
}

export type ApiMarketStatus =
  | "draft"
  | "pending_approval"
  | "open"
  | "paused"
  | "closed"
  | "under_review"
  | "resolved_yes"
  | "resolved_no"
  | "cancelled";

export interface ApiMarket {
  id: string;
  slug: string;
  ticker: string;
  question: string;
  description: string;
  categoryId: string;
  status: ApiMarketStatus;
  opensAt: string;
  closesAt: string;
  resolvesBy: string;
  settlementValueKobo: number;
  tickKobo: number;
  feeBps: number;
  maxPosition: number;
  lastPriceKobo: number | null;
  yesRule: string;
  noRule: string;
  sources: ApiSource[];
  volumeContracts: number;
  volumeKobo: number;
  traders: number;
  openInterest: number;
  change24hKobo: number | null;
  yesAskKobo: number | null;
  noAskKobo: number | null;
  createdAt: string;
  /** Only on GET /markets/:slug. */
  orderBook?: ApiOrderBook;
}

export interface ApiCategory {
  id: string;
  name: string;
  marketCount: number;
}

export interface ApiPricePoint {
  time: string;
  yesPriceKobo: number;
}

export interface ApiPublicTrade {
  yesPriceKobo: number;
  quantity: number;
  takerSide: string;
  createdAt: string;
}

export interface ApiUser {
  id: string;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
  permissions: string[];
  twoFactorEnabled: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface ApiSession {
  token: string;
  expiresAt: string;
  user: ApiUser;
}

export type ApiOrderStatus = "open" | "partially_filled" | "filled" | "cancelled";

export interface ApiOrder {
  id: string;
  seq: number;
  marketId: string;
  clientOrderId: string;
  action: "buy" | "sell";
  outcome: "yes" | "no";
  type: "limit" | "market";
  limitPriceKobo: number;
  quantity: number;
  filledQuantity: number;
  reservedKobo: number;
  status: ApiOrderStatus | string;
  cancelReason?: string;
  replacesOrderId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiFill {
  id: string;
  orderId: string;
  tradeId: string;
  marketId: string;
  action: "buy" | "sell";
  outcome: "yes" | "no";
  priceKobo: number;
  quantity: number;
  feeKobo: number;
  isTaker: boolean;
  createdAt: string;
}

export interface ApiPlaceOrderInput {
  clientOrderId: string;
  action: "buy" | "sell";
  outcome: "yes" | "no";
  type: "limit" | "market";
  /** Limit price in kobo (whole naira). Ignored for market orders. */
  priceKobo: number;
  quantity: number;
}

export interface ApiPlaceOrderResult {
  order: ApiOrder;
  fills: ApiFill[];
  duplicate: boolean;
}

export interface ApiPosition {
  marketId: string;
  slug: string;
  question: string;
  marketStatus: ApiMarketStatus;
  outcome: "yes" | "no";
  quantity: number;
  reservedForSale: number;
  costKobo: number;
  avgPriceKobo: number;
  markPriceKobo: number | null;
  marketValueKobo: number | null;
  unrealizedPnlKobo: number | null;
}

export interface ApiSettledPosition {
  marketId: string;
  slug: string;
  question: string;
  status: ApiMarketStatus;
  realizedPnlKobo: number;
}

export interface ApiPositionSummary {
  open: ApiPosition[];
  realizedPnlKobo: number;
  settled: ApiSettledPosition[];
}

export interface ApiWallet {
  mode: "virtual";
  availableKobo: number;
  reservedKobo: number;
  note: string;
}

export interface ApiWalletTxn {
  id: string;
  kind: string;
  amountKobo: number;
  description: string;
  createdAt: string;
}

export interface ApiNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ApiTotpSetup {
  secret: string;
  otpauthUri: string;
}
