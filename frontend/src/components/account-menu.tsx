"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";
import { formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";

export function AccountMenu() {
  const { status, user, token, version } = useSession();
  const pathname = usePathname();
  const wallet = usePoll(token ? `wallet:${token}` : null, () => api.wallet(token!), { intervalMs: 15_000, refresh: version });

  if (status === "loading") return <span aria-hidden="true" className="h-9 w-40 animate-pulse rounded-lg bg-sunken" />;

  if (status === "signedOut") {
    const next = pathname && pathname !== "/login" ? `?next=${encodeURIComponent(pathname)}` : "";
    return (
      <div className="flex items-center gap-2">
        <Link href={`/login${next}`} className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-canvas">
          Log in
        </Link>
        <Link href={`/login?mode=register${next ? `&${next.slice(1)}` : ""}`} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink hover:bg-ink-hover">
          Sign up
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <Link href="/wallet" className="num rounded-lg border border-line px-3 py-1.5 text-right leading-tight hover:border-line-strong">
        <span className="block text-[11px] text-muted">Available</span>
        <span className="font-semibold">
          {wallet.data ? formatNaira(BigInt(wallet.data.availableKobo)) : "…"}
        </span>
      </Link>
      <Link
        href="/account"
        aria-label={`Account: ${user?.displayName ?? ""}`}
        className="grid size-9 place-items-center rounded-full bg-ink font-display text-sm font-semibold text-on-ink hover:bg-ink-hover"
      >
        {(user?.displayName ?? "?").trim().charAt(0).toUpperCase()}
      </Link>
    </div>
  );
}
