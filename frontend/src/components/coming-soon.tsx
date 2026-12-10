import Link from "next/link";

export function ComingSoon({ title, phase, children }: { title: string; phase: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-16">
      <div className="rounded-2xl border border-line bg-surface p-8">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-brand">{phase}</p>
        <h1 className="mb-3 font-display text-3xl font-semibold tracking-tight">{title}</h1>
        <div className="mb-6 leading-relaxed text-muted">{children}</div>
        <Link href="/" className="inline-block rounded-xl bg-ink px-4 py-2.5 font-semibold text-on-ink hover:bg-ink-hover">
          Browse markets
        </Link>
      </div>
    </main>
  );
}
