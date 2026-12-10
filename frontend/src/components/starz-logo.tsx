import Link from "next/link";

export function StarzMark({ size = 28 }: { size?: number }) {
  return (
    <span
      className="grid place-items-center rounded-[7px] bg-brand"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.57} height={size * 0.57} viewBox="0 0 24 24">
        <path d="M12 0L14.6 9.4 24 12 14.6 14.6 12 24 9.4 14.6 0 12 9.4 9.4Z" fill="#fff" />
      </svg>
    </span>
  );
}

export function StarzLogo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-display text-xl font-bold tracking-wide" aria-label="Starz home">
      <StarzMark />
      Starz
    </Link>
  );
}
