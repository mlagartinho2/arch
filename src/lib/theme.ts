/**
 * Light or dark: "system" follows the computer (the CSS media query), "light" and "dark" override it.
 * The choice lives in this browser only (`arch.theme.v1`) and is set as `data-theme` on <html>, which
 * styles.css reads. "system" removes the attribute, so the page needs no script to follow the OS.
 */
export type Theme = 'system' | 'light' | 'dark';

export const THEMES: Theme[] = ['system', 'light', 'dark'];
const KEY = 'arch.theme.v1';

/** Reads a stored value; anything unknown is "system". */
export function parseTheme(v: string | null | undefined): Theme {
  return v === 'light' || v === 'dark' ? v : 'system';
}

export function loadTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(KEY));
  } catch {
    return 'system';
  }
}

/** Saves the choice and applies it to the page. */
export function setTheme(t: Theme) {
  try {
    if (t === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    /* private mode: the choice lasts until reload */
  }
  applyTheme(t);
}

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', t);
}

/** Whether the page is dark right now, after the choice and the computer's setting. */
export function isDark(): boolean {
  const t = document.documentElement.getAttribute('data-theme');
  if (t === 'dark') return true;
  if (t === 'light') return false;
  return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}
