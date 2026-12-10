// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
const TZ = "Africa/Lagos";
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
const fmtShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: TZ });
const fmtDateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TZ,
});
const fmtTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });

/** A bare YYYY-MM-DD is read at noon WAT so it never shifts a day; anything else is a full timestamp. */
function parse(iso: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00+01:00` : iso);
}

/** "28 Feb 2027" */
export function formatDate(iso: string): string {
  return fmt.format(parse(iso));
}

/** "28 Feb" */
export function formatDateShort(iso: string): string {
  return fmtShort.format(parse(iso));
}

/** "28 Feb, 23:59" (WAT) */
export function formatDateTime(iso: string): string {
  return fmtDateTime.format(parse(iso));
}

/** "23:59" (WAT) */
export function formatTime(iso: string): string {
  return fmtTime.format(parse(iso));
}
