import { createApiClient } from "./api-client.ts";

/**
 * Base URL of the exchange API. NEXT_PUBLIC_STARZ_API_URL is used by the browser;
 * STARZ_API_URL can point server-side rendering at an internal address instead.
 */
const PUBLIC_URL = process.env.NEXT_PUBLIC_STARZ_API_URL ?? "http://localhost:8080/api/v1";
export const API_URL = (typeof window === "undefined" ? process.env.STARZ_API_URL : undefined) ?? PUBLIC_URL;

export const api = createApiClient(API_URL);
