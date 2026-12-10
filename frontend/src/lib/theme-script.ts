export const THEME_STORAGE_KEY = "starz-theme";

/**
 * Runs in <head> before first paint so the page never flashes the wrong theme.
 * Kept in sync with readPreference/resolve in theme.ts. Server-safe: no "use client".
 */
export const themeInitScript = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");}catch(e){}var d=p==="dark"||(p!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";})();`;
