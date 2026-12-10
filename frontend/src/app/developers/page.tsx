import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PageTitle } from "@/components/ui";
import { ERRORS, SECTIONS, type Access, type Endpoint, type Method } from "@/lib/api-reference";

export const metadata: Metadata = {
  title: "API reference",
  description: "REST API for the Starz exchange: market data, trading, portfolio, and admin endpoints.",
};

const BASE_URL = process.env.NEXT_PUBLIC_STARZ_API_URL ?? "http://localhost:8080/api/v1";

const METHOD_CLS: Record<Method, string> = {
  GET: "bg-yes-tint text-yes-ink",
  POST: "bg-ok-tint text-ok",
  PUT: "bg-sunken text-ink",
  DELETE: "bg-brand-tint text-brand-deep",
};

export default function DevelopersPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-6 py-10">
      <PageTitle sub="JSON over HTTPS. Every app on Starz — web and mobile — uses exactly these endpoints.">API reference</PageTitle>
      <div className="flex items-start gap-10">
        <nav aria-label="API sections" className="sticky top-6 hidden w-56 shrink-0 lg:block">
          <ol className="flex flex-col gap-1 text-sm">
            <TocLink href="#overview">Overview</TocLink>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="block rounded-md px-2 py-1 font-semibold text-ink hover:bg-sunken">
                  {s.title}
                </a>
                <ol className="mb-2 ml-2 border-l border-line pl-2">
                  {s.endpoints.map((e) => (
                    <li key={e.id}>
                      <a href={`#${e.id}`} className="block truncate rounded-md px-2 py-0.5 text-muted hover:bg-sunken hover:text-ink">
                        {e.summary}
                      </a>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
            <TocLink href="#errors">Errors</TocLink>
          </ol>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-12">
          <Overview />
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-6">
              <h2 id={`${s.id}-title`} className="font-display text-2xl font-semibold">
                {s.title}
              </h2>
              {s.intro && <p className="mt-2 max-w-3xl leading-relaxed text-muted">{s.intro}</p>}
              <div className="mt-5 flex flex-col gap-5">
                {s.endpoints.map((e) => (
                  <EndpointCard key={e.id} e={e} />
                ))}
              </div>
            </section>
          ))}
          <ErrorTable />
        </div>
      </div>
    </main>
  );
}

function TocLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <a href={href} className="block rounded-md px-2 py-1 font-semibold text-ink hover:bg-sunken">
        {children}
      </a>
    </li>
  );
}

function Overview() {
  return (
    <section id="overview" aria-labelledby="overview-title" className="scroll-mt-6">
      <h2 id="overview-title" className="font-display text-2xl font-semibold">
        Overview
      </h2>
      <dl className="mt-4 grid gap-x-8 gap-y-4 rounded-2xl border border-line bg-surface p-6 leading-relaxed sm:grid-cols-[10rem_1fr]">
        <dt className="font-semibold">Base URL</dt>
        <dd>
          <Code>{BASE_URL}</Code>. All paths below are relative to it. <Code>GET /health</Code> (outside /api/v1) reports database status.
        </dd>
        <dt className="font-semibold">Authentication</dt>
        <dd>
          Send <Code>Authorization: Bearer &lt;token&gt;</Code> from <a href="#login" className="text-yes-ink underline">log in</a> or{" "}
          <a href="#register" className="text-yes-ink underline">register</a>. Admin endpoints also need the permission shown on each one.
        </dd>
        <dt className="font-semibold">Money</dt>
        <dd>
          Every amount is an integer number of <strong>kobo</strong> (₦1 = 100 kobo) — never a float. Prices move in whole-naira ticks (
          <Code>tickKobo: 100</Code>). A winning contract pays <Code>settlementValueKobo</Code> (₦1,000 on current markets), so a YES price of
          ₦655 means a 65.5% implied chance.
        </dd>
        <dt className="font-semibold">Fees</dt>
        <dd>
          <Code>feeBps</Code> of each side&rsquo;s notional (default 100 = 1%), rounded up to the next kobo. Buyers pay it on top of the price;
          sellers have it deducted from proceeds. No fee is charged on settlement payouts.
        </dd>
        <dt className="font-semibold">Requests</dt>
        <dd>
          JSON bodies are strict: unknown fields are rejected. Bodies are limited to 64 KB. Times are RFC 3339.
        </dd>
        <dt className="font-semibold">Rate limits</dt>
        <dd>
          Per user (or per IP when signed out): 600 requests/min overall, 120/min for order placement, 10/min for log in and register.
          Exceeding one returns <Code>429 rate_limited</Code> with <Code>Retry-After</Code>.
        </dd>
        <dt className="font-semibold">Real time</dt>
        <dd>There is no push feed yet. Poll market data (every 5 seconds is plenty).</dd>
        <dt className="font-semibold">Demo mode</dt>
        <dd>All balances are virtual credits with no cash value. There are no deposit or withdrawal endpoints.</dd>
      </dl>
    </section>
  );
}

function EndpointCard({ e }: { e: Endpoint }) {
  return (
    <article id={e.id} aria-labelledby={`${e.id}-title`} className="scroll-mt-6 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${METHOD_CLS[e.method]}`}>{e.method}</span>
        <code className="min-w-0 break-all font-mono text-sm font-semibold">{e.path}</code>
        <AccessChip access={e.access} />
      </div>
      <h3 id={`${e.id}-title`} className="mt-3 font-display text-lg font-semibold">
        {e.summary}
      </h3>
      {e.description && <p className="mt-1 max-w-3xl leading-relaxed text-body">{e.description}</p>}

      {e.params && e.params.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-4 font-semibold">Parameter</th>
                <th className="py-2 pr-4 font-semibold">In</th>
                <th className="py-2 pr-4 font-semibold">Type</th>
                <th className="py-2 font-semibold">Description</th>
              </tr>
            </thead>
            <tbody>
              {e.params.map((p) => (
                <tr key={`${p.in}-${p.name}`} className="border-b border-line-soft align-top last:border-0">
                  <td className="py-2 pr-4 font-mono text-[13px] font-semibold whitespace-nowrap">
                    {p.name}
                    {p.required && <span className="ml-1 font-sans text-xs font-normal text-brand-deep">required</span>}
                  </td>
                  <td className="py-2 pr-4 text-muted">{p.in}</td>
                  <td className="py-2 pr-4 font-mono text-[13px] text-muted">{p.type}</td>
                  <td className="py-2 leading-relaxed">{p.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(e.request !== undefined || e.response !== undefined) && (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {e.request !== undefined && <JsonBlock label="Request body" value={e.request} />}
          {e.response !== undefined && <JsonBlock label={`Response ${e.status ?? 200}`} value={e.response} />}
        </div>
      )}

      {e.errors && e.errors.length > 0 && (
        <p className="mt-3 text-sm text-muted">
          Errors:{" "}
          {e.errors.map((code, i) => (
            <span key={code}>
              {i > 0 && ", "}
              <a href="#errors" className="font-mono text-[13px] text-ink hover:underline">
                {code}
              </a>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}

function AccessChip({ access }: { access: Access }) {
  if (access === "public") return <span className="rounded-full bg-sunken px-2 py-0.5 text-xs text-muted">Public</span>;
  if (access === "user") return <span className="rounded-full bg-yes-tint px-2 py-0.5 text-xs font-semibold text-yes-ink">Signed in</span>;
  return (
    <span className="rounded-full bg-brand-tint px-2 py-0.5 text-xs font-semibold text-brand-deep">
      Permission: <span className="font-mono">{access}</span>
    </span>
  );
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-semibold text-muted">{label}</div>
      <pre className="max-h-96 overflow-auto rounded-xl bg-sunken p-3 font-mono text-[12.5px] leading-relaxed">
        <code>{JSON.stringify(value, null, 2)}</code>
      </pre>
    </div>
  );
}

function ErrorTable() {
  return (
    <section id="errors" aria-labelledby="errors-title" className="scroll-mt-6">
      <h2 id="errors-title" className="font-display text-2xl font-semibold">
        Errors
      </h2>
      <p className="mt-2 max-w-3xl leading-relaxed text-muted">
        Failures return a non-2xx status and <Code>{`{"error":{"code":"insufficient_funds","message":"…"}}`}</Code>. Branch on{" "}
        <Code>code</Code>; <Code>message</Code> is for people. Each response also carries an <Code>X-Request-Id</Code> header.
      </p>
      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-semibold">Code</th>
              <th className="px-4 py-2 font-semibold">HTTP</th>
              <th className="px-4 py-2 font-semibold">Meaning</th>
            </tr>
          </thead>
          <tbody>
            {ERRORS.map((err) => (
              <tr key={err.code} className="border-b border-line-soft last:border-0">
                <td className="px-4 py-2 font-mono text-[13px] font-semibold">{err.code}</td>
                <td className="num px-4 py-2 text-muted">{err.status}</td>
                <td className="px-4 py-2 leading-relaxed">{err.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-muted">
        Other conflict codes you may see: email_taken, duplicate_order, market_exists, category_exists, market_has_trades, order_not_open,
        resolution_pending, no_proposal, open_disputes, not_under_review, dispute_closed, already_settled, totp_already_enabled,
        totp_not_started (all 409).
      </p>
    </section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.9em]">{children}</code>;
}
