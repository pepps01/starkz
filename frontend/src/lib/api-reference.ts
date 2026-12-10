/**
 * Content for the /developers API reference page. Mirrors backend/internal/api/router.go
 * and handlers.go; update both together.
 */

export type Method = "GET" | "POST" | "PUT" | "DELETE";

/** "public" = no token; "user" = any signed-in user; otherwise the permission required. */
export type Access = "public" | "user" | "trade" | "markets.manage" | "categories.manage" | "markets.resolve" | "risk.view" | "audit.view" | "roles.manage";

export interface Param {
  name: string;
  in: "path" | "query" | "body" | "header";
  type: string;
  required?: boolean;
  description: string;
}

export interface Endpoint {
  id: string;
  method: Method;
  path: string;
  access: Access;
  summary: string;
  description?: string;
  params?: Param[];
  request?: unknown;
  response?: unknown;
  status?: number;
  errors?: string[];
}

export interface Section {
  id: string;
  title: string;
  intro?: string;
  endpoints: Endpoint[];
}

const user = {
  id: "b5d3c88e-decf-4324-a04a-7ca189fe9362",
  email: "demo@starz.local",
  displayName: "Demo Trader",
  status: "active",
  roles: ["trader"],
  permissions: ["trade"],
  twoFactorEnabled: false,
  emailVerified: false,
  createdAt: "2026-12-07T06:46:35+01:00",
};

const session = { token: "stz_…", expiresAt: "2026-12-14T06:46:35+01:00", user };

const market = {
  id: "32e6e80a-d92e-4723-88d6-6814b492e5cb",
  slug: "cbn-mpr-cut-mar-2027",
  ticker: "CBN-MPR-CUT-MAR27",
  question: "Will the CBN reduce the Monetary Policy Rate before 1 March 2027?",
  description: "Tracks whether the Central Bank of Nigeria's Monetary Policy Committee lowers the MPR…",
  categoryId: "economics",
  status: "open",
  opensAt: "2026-11-29T15:36:26+01:00",
  closesAt: "2027-02-28T23:59:00+01:00",
  resolvesBy: "2027-03-03T23:59:00+01:00",
  settlementValueKobo: 100000,
  tickKobo: 100,
  feeBps: 100,
  maxPosition: 100000,
  lastPriceKobo: 65500,
  yesRule: "The CBN MPC announces a reduction of the MPR, effective on or before 28 February 2027…",
  noRule: "The MPR is held or increased at every MPC meeting up to and including 28 February 2027…",
  sources: [{ label: "CBN — MPC communiqués", url: "https://www.cbn.gov.ng/MonetaryPolicy/" }],
  volumeContracts: 120,
  volumeKobo: 7810000,
  traders: 4,
  openInterest: 120,
  change24hKobo: 500,
  yesAskKobo: 65500,
  noAskKobo: 35500,
  createdAt: "2026-11-29T16:36:26+01:00",
};

const book = {
  yesBids: [
    { priceKobo: 64500, contracts: 179 },
    { priceKobo: 64000, contracts: 282 },
  ],
  noBids: [
    { priceKobo: 34500, contracts: 245 },
    { priceKobo: 34000, contracts: 264 },
  ],
};

const order = {
  id: "0b9e…",
  seq: 1042,
  marketId: market.id,
  clientOrderId: "web-7f3c…",
  action: "buy",
  outcome: "yes",
  type: "limit",
  limitPriceKobo: 65500,
  quantity: 10,
  filledQuantity: 10,
  reservedKobo: 0,
  status: "filled",
  createdAt: "2026-12-07T09:12:03+01:00",
  updatedAt: "2026-12-07T09:12:03+01:00",
};

const fill = {
  id: "5d1a…",
  orderId: order.id,
  tradeId: "c4f2…",
  marketId: market.id,
  action: "buy",
  outcome: "yes",
  priceKobo: 65500,
  quantity: 10,
  feeKobo: 6550,
  isTaker: true,
  createdAt: "2026-12-07T09:12:03+01:00",
};

const orderParams: Param[] = [
  { name: "clientOrderId", in: "body", type: "string", required: true, description: "Your unique key for this order. Repeating it returns the original order (HTTP 200, duplicate: true) instead of placing a second one." },
  { name: "action", in: "body", type: '"buy" | "sell"', required: true, description: "Sell only contracts you hold." },
  { name: "outcome", in: "body", type: '"yes" | "no"', required: true, description: "Which side of the market." },
  { name: "type", in: "body", type: '"limit" | "market"', required: true, description: "Market orders are immediate-or-cancel: any unfilled remainder is cancelled." },
  { name: "priceKobo", in: "body", type: "integer", description: "Limit price per contract in kobo, a multiple of tickKobo, between 1 tick and settlement − 1 tick. Ignored for market orders." },
  { name: "quantity", in: "body", type: "integer", required: true, description: "Number of contracts (≥ 1). Your total position is capped at the market's maxPosition." },
  { name: "Idempotency-Key", in: "header", type: "string", description: "Overrides clientOrderId when present." },
];

const limit = (def: number, max: number): Param => ({ name: "limit", in: "query", type: "integer", description: `Rows to return (default ${def}, max ${max}).` });
const idParam = (what: string): Param => ({ name: "id", in: "path", type: "uuid", required: true, description: `${what} ID.` });

export const SECTIONS: Section[] = [
  {
    id: "auth",
    title: "Authentication",
    intro: "Register or log in to get a bearer token, then send it on every signed-in request as Authorization: Bearer <token>. Tokens last 7 days.",
    endpoints: [
      {
        id: "register",
        method: "POST",
        path: "/auth/register",
        access: "public",
        summary: "Create an account",
        description: "Creates a trader account, grants the demo virtual credits (₦250,000) and returns a session.",
        params: [
          { name: "email", in: "body", type: "string", required: true, description: "Login email (case-insensitive)." },
          { name: "password", in: "body", type: "string", required: true, description: "10–128 characters." },
          { name: "displayName", in: "body", type: "string", required: true, description: "Name shown in the apps." },
        ],
        request: { email: "demo@starz.local", password: "••••••••••", displayName: "Demo Trader" },
        status: 201,
        response: session,
        errors: ["email_taken", "invalid_request", "rate_limited"],
      },
      {
        id: "login",
        method: "POST",
        path: "/auth/login",
        access: "public",
        summary: "Log in",
        description: "If two-factor authentication is on, the first attempt without totpCode fails with totp_required; repeat it with the 6-digit code.",
        params: [
          { name: "email", in: "body", type: "string", required: true, description: "Account email." },
          { name: "password", in: "body", type: "string", required: true, description: "Account password." },
          { name: "totpCode", in: "body", type: "string", description: "Authenticator code, when two-factor is on." },
        ],
        request: { email: "demo@starz.local", password: "••••••••••" },
        response: session,
        errors: ["unauthorized", "totp_required", "totp_invalid", "rate_limited"],
      },
      { id: "logout", method: "POST", path: "/auth/logout", access: "user", summary: "Log out", description: "Revokes the current token.", response: { ok: true } },
      { id: "me", method: "GET", path: "/me", access: "user", summary: "Current user", response: user },
      {
        id: "2fa-setup",
        method: "POST",
        path: "/me/2fa/setup",
        access: "user",
        summary: "Start two-factor setup",
        description: "Returns a new TOTP secret. Add it to an authenticator app, then confirm with /me/2fa/enable.",
        response: { secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/Starz:demo%40starz.local?secret=…&issuer=Starz" },
        errors: ["totp_already_enabled"],
      },
      {
        id: "2fa-enable",
        method: "POST",
        path: "/me/2fa/enable",
        access: "user",
        summary: "Turn on two-factor",
        params: [{ name: "code", in: "body", type: "string", required: true, description: "Current 6-digit code." }],
        request: { code: "123456" },
        response: { twoFactorEnabled: true },
        errors: ["totp_not_started", "totp_invalid"],
      },
      {
        id: "2fa-disable",
        method: "POST",
        path: "/me/2fa/disable",
        access: "user",
        summary: "Turn off two-factor",
        params: [{ name: "code", in: "body", type: "string", required: true, description: "Current 6-digit code." }],
        request: { code: "123456" },
        response: { twoFactorEnabled: false },
        errors: ["totp_invalid"],
      },
    ],
  },
  {
    id: "markets",
    title: "Market data",
    intro: "Public, no token needed. Prices are the YES price in kobo; the NO price is settlementValueKobo − YES price.",
    endpoints: [
      {
        id: "categories",
        method: "GET",
        path: "/categories",
        access: "public",
        summary: "List categories",
        response: { categories: [{ id: "economics", name: "Economics", marketCount: 3 }] },
      },
      {
        id: "list-markets",
        method: "GET",
        path: "/markets",
        access: "public",
        summary: "List markets",
        params: [
          { name: "category", in: "query", type: "string", description: "Category ID, e.g. economics." },
          { name: "status", in: "query", type: "string", description: "Filter by status, e.g. open." },
          { name: "q", in: "query", type: "string", description: "Search the question and ticker." },
        ],
        response: { markets: [market] },
      },
      {
        id: "get-market",
        method: "GET",
        path: "/markets/:slug",
        access: "public",
        summary: "Get one market",
        description: "Includes the top of the order book.",
        params: [{ name: "slug", in: "path", type: "string", required: true, description: "Market slug." }],
        response: { ...market, orderBook: book },
        errors: ["not_found"],
      },
      {
        id: "orderbook",
        method: "GET",
        path: "/markets/:slug/orderbook",
        access: "public",
        summary: "Order book",
        description: "Resting bids for YES and for NO, best price first. A NO bid at p is a YES ask at settlement − p.",
        params: [{ name: "slug", in: "path", type: "string", required: true, description: "Market slug." }, limit(20, 100)],
        response: book,
      },
      {
        id: "trades",
        method: "GET",
        path: "/markets/:slug/trades",
        access: "public",
        summary: "Recent trades",
        params: [{ name: "slug", in: "path", type: "string", required: true, description: "Market slug." }, limit(50, 200)],
        response: { trades: [{ yesPriceKobo: 65500, quantity: 20, takerSide: "buy yes", createdAt: "2026-12-07T02:41:11+01:00" }] },
      },
      {
        id: "history",
        method: "GET",
        path: "/markets/:slug/history",
        access: "public",
        summary: "Price history",
        description: "Hourly closing YES price, from real trades only.",
        params: [{ name: "slug", in: "path", type: "string", required: true, description: "Market slug." }],
        response: { history: [{ time: "2026-12-07T02:00:00+01:00", yesPriceKobo: 65500 }] },
      },
    ],
  },
  {
    id: "trading",
    title: "Trading",
    intro: "Requires the trade permission (every trader account has it). Orders are matched by price, then time; trades execute at the resting order's price.",
    endpoints: [
      {
        id: "place-order",
        method: "POST",
        path: "/markets/:slug/orders",
        access: "trade",
        summary: "Place an order",
        description:
          "Reserves funds (buy: limit × quantity + fee + 1 kobo per contract) or contracts (sell), matches against the book and rests any limit remainder — all in one transaction. Unused reservation is released as the order fills or is cancelled.",
        params: [{ name: "slug", in: "path", type: "string", required: true, description: "Market slug." }, ...orderParams],
        request: { clientOrderId: "web-7f3c…", action: "buy", outcome: "yes", type: "limit", priceKobo: 65500, quantity: 10 },
        status: 201,
        response: { order, fills: [fill], duplicate: false },
        errors: ["insufficient_funds", "insufficient_contracts", "position_limit", "market_not_open", "idempotency_key_reused", "rate_limited"],
      },
      {
        id: "replace-order",
        method: "POST",
        path: "/orders/:id/replace",
        access: "trade",
        summary: "Replace an order",
        description: "Cancels a resting order and places a new one atomically. The new order loses time priority.",
        params: [idParam("Order to replace"), ...orderParams],
        request: { clientOrderId: "web-91aa…", action: "buy", outcome: "yes", type: "limit", priceKobo: 66000, quantity: 10 },
        status: 201,
        response: { order: { ...order, replacesOrderId: "0b9e…", status: "open", filledQuantity: 0 }, fills: [], duplicate: false },
        errors: ["order_not_open", "not_found"],
      },
      {
        id: "cancel-order",
        method: "DELETE",
        path: "/orders/:id",
        access: "trade",
        summary: "Cancel an order",
        description: "Releases the remaining reservation back to your available balance.",
        params: [idParam("Order")],
        response: { ...order, status: "cancelled", filledQuantity: 0, cancelReason: "cancelled by user" },
        errors: ["order_not_open", "not_found"],
      },
    ],
  },
  {
    id: "account",
    title: "Portfolio and wallet",
    intro: "Everything here belongs to the signed-in user. Amounts are kobo.",
    endpoints: [
      {
        id: "wallet",
        method: "GET",
        path: "/me/wallet",
        access: "user",
        summary: "Balances",
        description: "available can be spent; reserved is held by open buy orders.",
        response: { mode: "virtual", availableKobo: 21338740, reservedKobo: 732260, note: "Virtual credits only. Real-money deposits and withdrawals are disabled pending regulatory approval." },
      },
      {
        id: "wallet-txns",
        method: "GET",
        path: "/me/wallet/transactions",
        access: "user",
        summary: "Wallet history",
        description: "Every ledger movement on your account: demo_grant, order_reserve, order_release, sale_proceeds, settlement.",
        params: [limit(100, 500)],
        response: { transactions: [{ id: "…", kind: "demo_grant", amountKobo: 25000000, description: "Welcome demo credits", createdAt: "2026-12-07T06:46:35+01:00" }] },
      },
      {
        id: "orders",
        method: "GET",
        path: "/me/orders",
        access: "user",
        summary: "Your orders",
        params: [{ name: "status", in: "query", type: '"open"', description: "Only open and partially filled orders." }, limit(100, 500)],
        response: { orders: [order] },
      },
      { id: "fills", method: "GET", path: "/me/fills", access: "user", summary: "Your fills", params: [limit(100, 500)], response: { fills: [fill] } },
      {
        id: "positions",
        method: "GET",
        path: "/me/positions",
        access: "user",
        summary: "Positions and P&L",
        description: "Open positions are marked at the last traded price; settled markets show realised P&L.",
        response: {
          open: [
            {
              marketId: market.id,
              slug: market.slug,
              question: market.question,
              marketStatus: "open",
              outcome: "yes",
              quantity: 10,
              reservedForSale: 0,
              costKobo: 655000,
              avgPriceKobo: 65500,
              markPriceKobo: 65500,
              marketValueKobo: 655000,
              unrealizedPnlKobo: 0,
            },
          ],
          realizedPnlKobo: 0,
          settled: [],
        },
      },
      {
        id: "notifications",
        method: "GET",
        path: "/me/notifications",
        access: "user",
        summary: "Notifications",
        params: [limit(50, 200)],
        response: { notifications: [{ id: "…", kind: "order_fill", title: "Order filled", body: "Buy 10 YES at ₦655 on cbn-mpr-cut-mar-2027", readAt: null, createdAt: "2026-12-07T09:12:03+01:00" }] },
      },
      { id: "notifications-read", method: "POST", path: "/me/notifications/read", access: "user", summary: "Mark all notifications read", response: { marked: 3 } },
      {
        id: "dispute",
        method: "POST",
        path: "/markets/:slug/disputes",
        access: "user",
        summary: "Dispute a proposed result",
        description: "Only while the market is under review, and only by someone who traded in it. Any open dispute blocks approval of the result.",
        params: [
          { name: "slug", in: "path", type: "string", required: true, description: "Market slug." },
          { name: "reason", in: "body", type: "string", required: true, description: "10–2000 characters." },
        ],
        request: { reason: "The MPC communiqué says the rate was held, not cut." },
        status: 201,
        response: { id: "…" },
        errors: ["not_under_review", "forbidden"],
      },
    ],
  },
  {
    id: "admin-markets",
    title: "Admin: markets",
    intro: "Market lifecycle: draft → pending_approval → open ⇄ paused → closed → under_review → resolved_yes | resolved_no, or cancelled. Markets close automatically at closesAt.",
    endpoints: [
      {
        id: "admin-list-markets",
        method: "GET",
        path: "/admin/markets",
        access: "markets.manage",
        summary: "List all markets",
        description: "Same filters as /markets, including drafts and other non-public statuses.",
        params: [
          { name: "category", in: "query", type: "string", description: "Category ID." },
          { name: "status", in: "query", type: "string", description: "Status." },
          { name: "q", in: "query", type: "string", description: "Search text." },
        ],
        response: { markets: [market] },
      },
      {
        id: "admin-create-market",
        method: "POST",
        path: "/admin/markets",
        access: "markets.manage",
        summary: "Create a market (draft)",
        params: [
          { name: "slug", in: "body", type: "string", required: true, description: "3–80 of a–z, 0–9 and -." },
          { name: "ticker", in: "body", type: "string", required: true, description: "3–40 of A–Z, 0–9 and -." },
          { name: "question", in: "body", type: "string", required: true, description: "The yes/no question." },
          { name: "description", in: "body", type: "string", description: "Longer context." },
          { name: "categoryId", in: "body", type: "string", required: true, description: "Existing category ID." },
          { name: "opensAt / closesAt / resolvesBy", in: "body", type: "RFC 3339 time", required: true, description: "Trading window and the deadline for resolving." },
          { name: "yesRule / noRule", in: "body", type: "string", required: true, description: "Exactly what makes the market resolve each way." },
          { name: "sources", in: "body", type: "{label, url}[]", required: true, description: "Where the result will be checked." },
          { name: "feeBps", in: "body", type: "integer", description: "Fee in basis points, 0–1000 (default 100 = 1%)." },
          { name: "maxPosition", in: "body", type: "integer", description: "Per-user contract cap (default 100,000)." },
        ],
        request: {
          slug: "afcon-2027-winner-nigeria",
          ticker: "AFCON27-NGA",
          question: "Will Nigeria win AFCON 2027?",
          categoryId: "sports",
          opensAt: "2027-01-01T00:00:00Z",
          closesAt: "2027-06-30T18:00:00Z",
          resolvesBy: "2027-07-03T18:00:00Z",
          yesRule: "Nigeria wins the AFCON 2027 final.",
          noRule: "Any other team wins, or the tournament is not completed.",
          sources: [{ label: "CAF", url: "https://www.cafonline.com/" }],
        },
        status: 201,
        response: { id: "…", status: "draft" },
        errors: ["market_exists", "invalid_request"],
      },
      { id: "admin-update-market", method: "PUT", path: "/admin/markets/:id", access: "markets.manage", summary: "Edit a market", description: "Same body as create.", params: [idParam("Market")], response: { ok: true }, errors: ["invalid_transition"] },
      {
        id: "admin-market-actions",
        method: "POST",
        path: "/admin/markets/:id/{submit|publish|reject|pause|resume|close|cancel}",
        access: "markets.manage",
        summary: "Move a market through its lifecycle",
        description: "close cancels every resting order. cancel needs {\"reason\": \"…\"} and only works before the first trade.",
        params: [idParam("Market")],
        response: { status: "open" },
        errors: ["invalid_transition", "market_has_trades"],
      },
      {
        id: "admin-category",
        method: "POST",
        path: "/admin/categories",
        access: "categories.manage",
        summary: "Create a category",
        request: { id: "tech", name: "Technology" },
        status: 201,
        response: { id: "tech" },
        errors: ["category_exists"],
      },
    ],
  },
  {
    id: "admin-resolution",
    title: "Admin: resolution and disputes",
    intro: "Two-person rule: the person approving a result must be neither the person who proposed it nor the market's creator. Approval pays every winning contract out of escrow in one transaction.",
    endpoints: [
      {
        id: "propose",
        method: "POST",
        path: "/admin/markets/:id/resolution",
        access: "markets.resolve",
        summary: "Propose a result",
        description: "Closes trading if still open and moves the market to under_review.",
        params: [
          idParam("Market"),
          { name: "outcome", in: "body", type: '"yes" | "no"', required: true, description: "Proposed result." },
          { name: "evidenceUrl", in: "body", type: "https URL", description: "Link to the source showing the result." },
          { name: "notes", in: "body", type: "string", description: "Reasoning for the reviewer." },
        ],
        request: { outcome: "no", evidenceUrl: "https://www.cbn.gov.ng/…", notes: "MPR held at the February meeting." },
        status: 201,
        response: { resolutionId: "…", status: "under_review" },
        errors: ["resolution_pending", "invalid_transition"],
      },
      {
        id: "approve",
        method: "POST",
        path: "/admin/markets/:id/resolution/approve",
        access: "markets.resolve",
        summary: "Approve and settle",
        description: "Pays settlementValueKobo per winning contract, zeroes positions, records realised P&L and checks escrow ends at exactly zero. Final.",
        params: [idParam("Market"), { name: "note", in: "body", type: "string", description: "Approval note." }],
        request: { note: "Checked against the communiqué." },
        response: { marketId: market.id, outcome: "no", winningContracts: 120, totalPaidKobo: 12000000, holders: 3 },
        errors: ["forbidden", "open_disputes", "no_proposal", "already_settled"],
      },
      {
        id: "reject",
        method: "POST",
        path: "/admin/markets/:id/resolution/reject",
        access: "markets.resolve",
        summary: "Reject a proposed result",
        description: "Returns the market to closed so a new result can be proposed.",
        params: [idParam("Market"), { name: "note", in: "body", type: "string", description: "Why." }],
        request: { note: "Evidence link is for the wrong meeting." },
        response: { status: "closed" },
      },
      {
        id: "disputes",
        method: "GET",
        path: "/admin/disputes",
        access: "markets.resolve",
        summary: "List disputes",
        params: [{ name: "status", in: "query", type: '"open" | "upheld" | "dismissed"', description: "Filter." }, limit(100, 500)],
        response: { disputes: [] },
      },
      {
        id: "review-dispute",
        method: "POST",
        path: "/admin/disputes/:id/review",
        access: "markets.resolve",
        summary: "Uphold or dismiss a dispute",
        description: "Upholding rejects the pending result and returns the market to closed.",
        params: [idParam("Dispute"), { name: "uphold", in: "body", type: "boolean", required: true, description: "true to uphold." }, { name: "note", in: "body", type: "string", description: "Reviewer note." }],
        request: { uphold: false, note: "Communiqué confirms the hold." },
        response: { ok: true },
        errors: ["dispute_closed"],
      },
    ],
  },
  {
    id: "admin-oversight",
    title: "Admin: users, risk and finance",
    endpoints: [
      { id: "admin-users", method: "GET", path: "/admin/users", access: "risk.view", summary: "Search users", params: [{ name: "q", in: "query", type: "string", description: "Email or name." }, limit(100, 500)], response: { users: [user] } },
      {
        id: "admin-user-status",
        method: "POST",
        path: "/admin/users/:id/status",
        access: "risk.view",
        summary: "Suspend or reactivate a user",
        params: [idParam("User"), { name: "status", in: "body", type: "string", required: true, description: '"active" or "suspended" (suspending revokes their sessions).' }, { name: "reason", in: "body", type: "string", description: "Recorded in the audit log." }],
        request: { status: "suspended", reason: "Under investigation" },
        response: { status: "suspended" },
      },
      { id: "admin-risk", method: "GET", path: "/admin/risk-alerts", access: "risk.view", summary: "Risk alerts", description: "e.g. self_trade_prevented.", params: [{ name: "status", in: "query", type: "string", description: "Filter." }, limit(100, 500)], response: { alerts: [] } },
      { id: "admin-risk-review", method: "POST", path: "/admin/risk-alerts/:id/review", access: "risk.view", summary: "Review a risk alert", params: [idParam("Alert"), { name: "status", in: "body", type: '"reviewed" | "dismissed"', required: true, description: "Outcome of the review." }], response: { status: "reviewed" } },
      { id: "admin-ledger", method: "GET", path: "/admin/ledger/transactions", access: "risk.view", summary: "Ledger transactions", params: [{ name: "kind", in: "query", type: "string", description: "e.g. trade, settlement." }, limit(100, 500)], response: { transactions: [] } },
      { id: "admin-settlements", method: "GET", path: "/admin/settlements", access: "risk.view", summary: "Settlements", params: [limit(100, 500)], response: { settlements: [] } },
      { id: "admin-analytics", method: "GET", path: "/admin/analytics", access: "risk.view", summary: "Exchange analytics", response: { "…": "volume, users, fees" } },
      {
        id: "admin-reconcile",
        method: "GET",
        path: "/admin/reconciliation",
        access: "risk.view",
        summary: "Reconcile the ledger",
        description:
          "Checks that cached balances equal the ledger, the ledger nets to zero, each user's reserved balance equals their open orders' reservations, and each market's escrow equals settlement value × outstanding YES/NO pairs.",
        response: { ok: true, accountsChecked: 42, ledgerNetKobo: 0, balanceMismatches: [], reservedMismatches: [], escrowMismatches: [], positionPairMismatches: [] },
      },
      { id: "admin-audit", method: "GET", path: "/admin/audit-logs", access: "audit.view", summary: "Audit log", params: [{ name: "entityType", in: "query", type: "string", description: "e.g. market." }, { name: "entityId", in: "query", type: "string", description: "ID." }, limit(100, 500)], response: { auditLogs: [] } },
      { id: "admin-roles", method: "POST", path: "/admin/users/:id/roles", access: "roles.manage", summary: "Grant a role", params: [idParam("User"), { name: "role", in: "body", type: "string", required: true, description: "Role name." }], request: { role: "market_ops" }, response: { ok: true } },
    ],
  },
];

export const ERRORS: { code: string; status: number; meaning: string }[] = [
  { code: "invalid_request", status: 422, meaning: "A field is missing or invalid, or the JSON has unknown fields." },
  { code: "unauthorized", status: 401, meaning: "No token, an expired token, or wrong email/password." },
  { code: "totp_required", status: 401, meaning: "Two-factor is on: send totpCode." },
  { code: "totp_invalid", status: 401, meaning: "Wrong two-factor code." },
  { code: "forbidden", status: 403, meaning: "Missing permission, or blocked by a rule such as the two-person rule." },
  { code: "not_found", status: 404, meaning: "No such market, order or route." },
  { code: "insufficient_funds", status: 422, meaning: "Available balance does not cover the reservation." },
  { code: "insufficient_contracts", status: 422, meaning: "Selling more contracts than you hold (and haven't already offered)." },
  { code: "position_limit", status: 422, meaning: "The order would take you past the market's maxPosition." },
  { code: "market_not_open", status: 409, meaning: "The market isn't trading." },
  { code: "idempotency_key_reused", status: 409, meaning: "clientOrderId was used for a different order." },
  { code: "invalid_transition", status: 409, meaning: "That lifecycle step isn't allowed from the current status." },
  { code: "too_large", status: 413, meaning: "Request body over 64 KB." },
  { code: "rate_limited", status: 429, meaning: "Too many requests; wait for Retry-After seconds." },
];
