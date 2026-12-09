import { beforeEach, expect, it } from 'vitest';
import { isDark, loadTheme, parseTheme, setTheme } from '../src/lib/theme';

let attrs: Map<string, string>;
let osDark = false;
beforeEach(() => {
  const m = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
  attrs = new Map();
  (globalThis as any).document = {
    documentElement: {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
      removeAttribute: (k: string) => void attrs.delete(k),
    },
  };
  osDark = false;
  (globalThis as any).window = { matchMedia: () => ({ matches: osDark }) };
});

it('reads unknown or missing values as "system"', () => {
  expect(parseTheme(null)).toBe('system');
  expect(parseTheme('sepia')).toBe('system');
  expect(parseTheme('dark')).toBe('dark');
  expect(loadTheme()).toBe('system');
});

it('stores the choice and sets data-theme; system clears both', () => {
  setTheme('dark');
  expect(localStorage.getItem('arch.theme.v1')).toBe('dark');
  expect(attrs.get('data-theme')).toBe('dark');
  expect(loadTheme()).toBe('dark');
  setTheme('system');
  expect(localStorage.getItem('arch.theme.v1')).toBeNull();
  expect(attrs.has('data-theme')).toBe(false);
});

it('isDark: the choice wins over the computer, system follows it', () => {
  osDark = true;
  expect(isDark()).toBe(true);
  setTheme('light');
  expect(isDark()).toBe(false);
  osDark = false;
  setTheme('dark');
  expect(isDark()).toBe(true);
});
