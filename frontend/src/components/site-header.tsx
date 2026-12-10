import { Suspense } from "react";
import { AccountMenu } from "./account-menu";
import { NavLinks } from "./nav-links";
import { StarzLogo } from "./starz-logo";
import { ThemeToggle } from "./theme-switcher";

/** NavLinks and AccountMenu read the URL, so they stream in behind Suspense on dynamic routes. */
export function SiteHeader() {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-6 py-2">
        <StarzLogo />
        <Suspense fallback={<nav aria-hidden="true" className="h-16 w-72" />}>
          <NavLinks />
        </Suspense>
        <div className="ml-auto flex items-center gap-4">
          <span className="hidden rounded-full bg-brand-tint px-2.5 py-1 text-xs font-semibold text-brand-deep sm:inline">
            Demo · virtual credits
          </span>
          <ThemeToggle />
          <Suspense fallback={<span aria-hidden="true" className="h-9 w-40 rounded-lg bg-sunken" />}>
            <AccountMenu />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
