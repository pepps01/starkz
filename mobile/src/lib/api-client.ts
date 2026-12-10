// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
/**
 * Typed client for the Starz exchange REST API (/api/v1). Platform-neutral: the web
 * and mobile apps each create one with their own base URL.
 *
 * Authentication is a bearer token (never a cookie), passed per call.
 */
import type {
  ApiCategory,
  ApiFill,
  ApiMarket,
  ApiNotification,
  ApiOrder,
  ApiPlaceOrderInput,
  ApiPlaceOrderResult,
  ApiPositionSummary,
  ApiPricePoint,
  ApiPublicTrade,
  ApiSession,
  ApiTotpSetup,
  ApiUser,
  ApiWallet,
  ApiWalletTxn,
} from "./api-types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

/** A human-readable message for any thrown value. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return "Something went wrong. Please try again.";
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface RequestOptions {
  method?: Method;
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

/** A fresh idempotency key for an order (8–64 characters). */
export function newClientOrderId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  let s = "";
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

export function createApiClient(baseUrl: string) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

    let res: Response;
    try {
      res = await fetch(base + path, {
        method: opts.method ?? "GET",
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: opts.signal,
        cache: "no-store",
      });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") throw e;
      throw new ApiError(0, "network_error", "Can't reach the Starz exchange. Check your connection and try again.");
    }

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError(res.status, "bad_response", `Unexpected response from the exchange (HTTP ${res.status}).`);
      }
    }
    if (!res.ok) {
      const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(res.status, err?.code ?? "http_error", err?.message ?? `Request failed (HTTP ${res.status}).`);
    }
    return data as T;
  }

  const slugPath = (slug: string) => `/markets/${encodeURIComponent(slug)}`;

  return {
    request,

    // ---- public market data ----
    categories: () => request<{ categories: ApiCategory[] }>("/categories").then((r) => r.categories),
    markets: (filter: { category?: string; q?: string; status?: string } = {}) => {
      const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
      return request<{ markets: ApiMarket[] }>(`/markets${qs ? `?${qs}` : ""}`).then((r) => r.markets);
    },
    market: (slug: string) => request<ApiMarket>(slugPath(slug)),
    history: (slug: string) => request<{ history: ApiPricePoint[] }>(`${slugPath(slug)}/history`).then((r) => r.history),
    trades: (slug: string, limit = 50) =>
      request<{ trades: ApiPublicTrade[] }>(`${slugPath(slug)}/trades?limit=${limit}`).then((r) => r.trades),

    // ---- auth ----
    register: (input: { email: string; password: string; displayName: string }) =>
      request<ApiSession>("/auth/register", { method: "POST", body: input }),
    login: (input: { email: string; password: string; totpCode?: string }) =>
      request<ApiSession>("/auth/login", { method: "POST", body: { totpCode: "", ...input } }),
    logout: (token: string) => request<{ ok: boolean }>("/auth/logout", { method: "POST", token }),
    me: (token: string) => request<ApiUser>("/me", { token }),
    totpSetup: (token: string) => request<ApiTotpSetup>("/me/2fa/setup", { method: "POST", token }),
    totpEnable: (token: string, code: string) =>
      request<{ twoFactorEnabled: boolean }>("/me/2fa/enable", { method: "POST", token, body: { code } }),
    totpDisable: (token: string, code: string) =>
      request<{ twoFactorEnabled: boolean }>("/me/2fa/disable", { method: "POST", token, body: { code } }),

    // ---- wallet & history ----
    wallet: (token: string) => request<ApiWallet>("/me/wallet", { token }),
    walletTransactions: (token: string, limit = 100) =>
      request<{ transactions: ApiWalletTxn[] }>(`/me/wallet/transactions?limit=${limit}`, { token }).then((r) => r.transactions),
    orders: (token: string, opts: { openOnly?: boolean; limit?: number } = {}) =>
      request<{ orders: ApiOrder[] }>(`/me/orders?limit=${opts.limit ?? 100}${opts.openOnly ? "&status=open" : ""}`, { token }).then(
        (r) => r.orders,
      ),
    fills: (token: string, limit = 100) =>
      request<{ fills: ApiFill[] }>(`/me/fills?limit=${limit}`, { token }).then((r) => r.fills),
    positions: (token: string) => request<ApiPositionSummary>("/me/positions", { token }),
    notifications: (token: string, limit = 50) =>
      request<{ notifications: ApiNotification[] }>(`/me/notifications?limit=${limit}`, { token }).then((r) => r.notifications),
    markNotificationsRead: (token: string) => request<{ marked: number }>("/me/notifications/read", { method: "POST", token }),

    // ---- trading ----
    placeOrder: (token: string, slug: string, input: ApiPlaceOrderInput) =>
      request<ApiPlaceOrderResult>(`${slugPath(slug)}/orders`, { method: "POST", token, body: input }),
    cancelOrder: (token: string, orderId: string) =>
      request<ApiOrder>(`/orders/${encodeURIComponent(orderId)}`, { method: "DELETE", token }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
