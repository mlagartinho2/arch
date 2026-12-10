/* Background refresh (spec §5): when to check GitLab again and how to merge what changed. Pure: no I/O, no React. */
import type { GlIssue } from './gitlab';
import { toItem, type Item } from './model';

/** Choices offered in Settings, in minutes; 0 turns background refresh off. */
export const REFRESH_CHOICES = [5, 15, 0] as const;
export const DEFAULT_REFRESH_MINUTES = 5;
/** A full reload (every query, and topics.yml) at most this often; the ticks in between only ask what changed. */
export const FULL_RELOAD_MS = 30 * 60_000;
/** Longest wait after repeated failures. */
export const MAX_DELAY_MS = 30 * 60_000;
/** Coming back to the tab checks at once if the last check is older than this. */
export const ON_RETURN_MS = 60_000;
/** "Changed since" reaches back this much before the last check, so clocks that differ a little don't lose changes. */
export const OVERLAP_MS = 2 * 60_000;

/** Wait before the next check: the interval, doubled for each failure in a row, capped. null when refresh is off. */
export function refreshDelay(minutes: number, failures: number): number | null {
  if (!(minutes > 0)) return null;
  const base = minutes * 60_000;
  return Math.min(base * 2 ** Math.min(failures, 10), Math.max(base, MAX_DELAY_MS));
}

/** Value for GitLab's `updated_after` (an instant, not a calendar date). */
export function changedSince(lastCheck: Date): string {
  return new Date(lastCheck.getTime() - OVERLAP_MS).toISOString();
}

/**
 * Merges issues that changed in GitLab into the loaded items. An issue that is no longer an Arch item
 * (its kind label removed) leaves the list; a copy older than the one already loaded (a save that
 * finished while the check was running) is ignored.
 */
export function mergeChanged(items: Item[], changed: GlIssue[]): Item[] {
  if (!changed.length) return items;
  const byIid = new Map(items.map((i) => [i.iid, i]));
  for (const issue of changed) {
    const had = byIid.get(issue.iid);
    const it = toItem(issue);
    if (!it) {
      byIid.delete(issue.iid);
      continue;
    }
    if (had && newer(had.updatedAt, it.updatedAt)) continue;
    byIid.set(issue.iid, it);
  }
  return [...byIid.values()];
}

const newer = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/** "just now", "1 min ago", "12 min ago", then the time of day. */
export function updatedAgo(at: Date, now: Date): string {
  const min = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `at ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
