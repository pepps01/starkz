"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { errorMessage, isApiError } from "@/lib/api-client";
import type { MarketStatus } from "@/lib/markets";
import { STATUS_TEXT } from "@/lib/markets";
import { formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";

export function Panel({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface p-6 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          {title && <h2 className="font-display text-lg font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{children}</h1>
      {sub && <p className="mt-2 max-w-2xl leading-relaxed text-muted">{sub}</p>}
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "pos" | "neg" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className={`num mt-1 font-display text-2xl font-semibold ${tone === "pos" ? "text-ok" : tone === "neg" ? "text-brand-deep" : ""}`}>
        {value}
      </div>
    </div>
  );
}

/** Signed P&L: green when positive, red when negative. */
export function Pnl({ kobo }: { kobo: number | null | undefined }) {
  if (kobo == null) return <span className="text-muted">—</span>;
  const cls = kobo > 0 ? "text-ok" : kobo < 0 ? "text-brand-deep" : "text-muted";
  return <span className={`num font-medium ${cls}`}>{kobo > 0 ? "+" : ""}{formatNaira(BigInt(kobo))}</span>;
}

const STATUS_CLS: Record<MarketStatus, string> = {
  draft: "bg-sunken text-muted",
  pending_approval: "bg-sunken text-muted",
  open: "bg-ok-tint text-ok",
  paused: "bg-brand-tint text-brand-deep",
  closed: "bg-sunken text-ink",
  under_review: "bg-sunken text-ink",
  resolved_yes: "bg-yes-tint text-yes-ink",
  resolved_no: "bg-no-tint text-no",
  cancelled: "bg-brand-tint text-brand-deep",
};

export function StatusPill({ status }: { status: MarketStatus }) {
  return <span className={`rounded-full px-2.5 py-1 text-[13px] font-semibold ${STATUS_CLS[status]}`}>● {STATUS_TEXT[status]}</span>;
}

/** Inline error panel; network errors explain how to start the API locally. */
export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const offline = isApiError(error, "network_error");
  return (
    <div role="alert" className="rounded-2xl border border-brand/20 bg-brand-tint p-5 text-brand-deep">
      <p className="font-semibold">{offline ? "Can’t reach the Starz exchange" : "Something went wrong"}</p>
      <p className="mt-1 text-sm leading-relaxed">
        {offline ? (
          <>
            The exchange API isn’t responding. If you’re running locally, start it with{" "}
            <code className="rounded bg-surface/60 px-1">go run ./cmd/starz serve</code> in <code className="rounded bg-surface/60 px-1">backend/</code>.
          </>
        ) : (
          errorMessage(error)
        )}
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-3 rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-deep">
          Try again
        </button>
      )}
    </div>
  );
}

/** Renders children only when signed in; otherwise a sign-in prompt. */
export function RequireSession({ title, children }: { title: string; children: ReactNode }) {
  const { status } = useSession();
  const pathname = usePathname();
  if (status === "loading") {
    return <div aria-hidden="true" className="h-64 animate-pulse rounded-2xl border border-line bg-surface" />;
  }
  if (status === "signedOut") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-8">
        <h2 className="mb-2 font-display text-2xl font-semibold">Log in to see your {title}</h2>
        <p className="mb-6 max-w-xl leading-relaxed text-muted">
          New accounts start with ₦250,000 of virtual credits to practise with. They have no cash value.
        </p>
        <div className="flex gap-2">
          <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="rounded-xl bg-ink px-4 py-2.5 font-semibold text-on-ink hover:bg-ink-hover">
            Log in
          </Link>
          <Link
            href={`/login?mode=register&next=${encodeURIComponent(pathname)}`}
            className="rounded-xl border border-line-strong px-4 py-2.5 font-semibold hover:border-ink"
          >
            Create account
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-canvas px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

export const inputCls =
  "h-12 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] outline-none focus:border-yes disabled:bg-canvas";
export const primaryBtn =
  "h-12 rounded-xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-40";
export const secondaryBtn =
  "h-11 rounded-xl border border-line-strong px-4 font-semibold hover:border-ink disabled:cursor-not-allowed disabled:opacity-40";
