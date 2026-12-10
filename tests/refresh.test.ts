import { describe, expect, it } from 'vitest';
import { GitLab, type GlIssue } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { changedSince, MAX_DELAY_MS, mergeChanged, refreshDelay, updatedAgo } from '../src/lib/refresh';

const today = '2026-12-10';

describe('background refresh: timing', () => {
  it('waits the interval, doubles it after each failure, caps it, and is off at 0', () => {
    expect(refreshDelay(5, 0)).toBe(5 * 60_000);
    expect(refreshDelay(5, 1)).toBe(10 * 60_000);
    expect(refreshDelay(5, 2)).toBe(20 * 60_000);
    expect(refreshDelay(5, 3)).toBe(MAX_DELAY_MS);
    expect(refreshDelay(5, 50)).toBe(MAX_DELAY_MS);
    expect(refreshDelay(15, 0)).toBe(15 * 60_000);
    expect(refreshDelay(0, 0)).toBeNull();
    expect(refreshDelay(NaN, 0)).toBeNull();
  });
  it('asks for changes from a little before the last check', () => {
    expect(changedSince(new Date('2026-12-10T10:00:00Z'))).toBe('2026-12-10T09:58:00.000Z');
  });
  it('says how long ago', () => {
    const at = new Date('2026-12-10T10:00:00Z');
    expect(updatedAgo(at, new Date('2026-12-10T10:00:40Z'))).toBe('just now');
    expect(updatedAgo(at, new Date('2026-12-10T10:01:00Z'))).toBe('1 min ago');
    expect(updatedAgo(at, new Date('2026-12-10T10:42:00Z'))).toBe('42 min ago');
    expect(updatedAgo(at, new Date('2026-12-10T12:00:00Z'))).toMatch(/^at /);
  });
});

describe('background refresh against fake GitLab', () => {
  async function setup() {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    const items = await svc.loadItems();
    const issue = (iid: number) => fake.db.issues.find((i) => i.project_id === svc.project.id && i.iid === iid) as GlIssue;
    return { fake, svc, items, issue };
  }

  it('fetches only what changed and merges it: a close, a new item, a label removed', async () => {
    const { svc, items, issue, fake } = await setup();
    const open = items.filter((i) => i.open && i.kind === 'action');
    const [closed, unlabelled] = open;
    const before = '2026-12-10T10:00:00.000Z';
    for (const i of fake.db.issues) if (i.updated_at > before) i.updated_at = '2026-12-01T00:00:00.000Z';
    expect(await svc.changedIssues(before)).toEqual([]);

    const later = '2026-12-10T10:05:00.000Z';
    Object.assign(issue(closed.iid), { state: 'closed', closed_at: later, updated_at: later });
    const gone = issue(unlabelled.iid);
    Object.assign(gone, { labels: gone.labels.filter((l) => !l.startsWith('fu::')), updated_at: later });
    const fresh: GlIssue = { ...issue(closed.iid), id: 99999, iid: 9999, title: 'Made in GitLab', state: 'opened', closed_at: null };
    fake.db.issues.push(fresh);

    const changed = await svc.changedIssues(before);
    expect(changed.map((i) => i.iid).sort()).toEqual([closed.iid, unlabelled.iid, 9999].sort());
    const merged = mergeChanged(items, changed);
    expect(merged.find((i) => i.iid === closed.iid)?.open).toBe(false);
    expect(merged.some((i) => i.iid === unlabelled.iid)).toBe(false);
    expect(merged.find((i) => i.iid === 9999)?.title).toBe('Made in GitLab');
    expect(merged).toHaveLength(items.length);
  });

  it('keeps a copy that is newer than what the check saw (a save landed meanwhile)', async () => {
    const { items, issue } = await setup();
    const it0 = items.find((i) => i.open)!;
    const local = { ...it0, title: 'Saved just now', updatedAt: '2026-12-10T10:06:00.000Z' };
    const list = items.map((i) => (i.iid === it0.iid ? local : i));
    const stale = { ...issue(it0.iid), title: 'Older copy', updated_at: '2026-12-10T10:05:00.000Z' };
    expect(mergeChanged(list, [stale]).find((i) => i.iid === it0.iid)?.title).toBe('Saved just now');
    expect(mergeChanged(list, [])).toBe(list);
  });
});
