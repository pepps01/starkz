export function ProbabilityBar({ pct, className = "h-2" }: { pct: number; className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-full bg-line-strong ${className}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={`${pct}% chance of Yes`}
    >
      <div className="h-full bg-yes" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ChangeText({ pts, className = "" }: { pts: number; className?: string }) {
  const up = pts > 0;
  const flat = pts === 0;
  return (
    <span className={`num font-medium ${flat ? "text-muted" : up ? "text-yes-ink" : "text-muted"} ${className}`}>
      {flat ? "0.0" : `${up ? "+" : "−"}${Math.abs(pts).toFixed(1)}`}
      <span className="sr-only"> percentage points in 24 hours</span>
    </span>
  );
}
