// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
/**
 * Money helpers. All amounts are integer kobo (₦1 = 100 kobo) held in bigint,
 * so no floating-point arithmetic ever touches a monetary value.
 */
export type Kobo = bigint;

export const KOBO_PER_NAIRA = 100n;

export function naira(amount: number | bigint): Kobo {
  if (typeof amount === "number" && !Number.isInteger(amount)) {
    throw new Error(`naira() expects a whole-naira integer, got ${amount}`);
  }
  return BigInt(amount) * KOBO_PER_NAIRA;
}

const groupFmt = new Intl.NumberFormat("en-NG");

/** ₦65,650.00 — always two decimals. */
export function formatNaira(value: Kobo, opts: { decimals?: boolean } = {}): string {
  const { decimals = true } = opts;
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / KOBO_PER_NAIRA;
  const frac = abs % KOBO_PER_NAIRA;
  const body = groupFmt.format(whole) + (decimals ? "." + frac.toString().padStart(2, "0") : "");
  return `${negative ? "−" : ""}₦${body}`;
}

/** Compact display for volumes: ₦48.2M, ₦843K. Display only, never used in calculations. */
export function formatNairaCompact(value: Kobo): string {
  const n = Number(value / KOBO_PER_NAIRA);
  const units: [number, string][] = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, suffix] of units) {
    if (Math.abs(n) >= size) {
      const v = Math.round((n / size) * 10) / 10;
      return `₦${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}${suffix}`;
    }
  }
  return `₦${n}`;
}

export function formatCount(n: number): string {
  return groupFmt.format(n);
}
