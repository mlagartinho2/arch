/* The weekly digest (backlog P1-1): a Markdown summary of the week, built from the loaded items. Pure: no I/O, no React. */
import { addDays, daysBetween, humanDue } from './dates';
import { isAdopted, isOverdue, isTrackable, isWaiting, type Item } from './model';

export interface DigestOptions {
  today: string;
  /** The signed-in user's username: "waiting on others" is everyone else */
  me: string;
  /** The follow-ups project's full path, so references work wherever the digest is pasted */
  project: string;
  /** Days the digest looks back for decisions, adoptions and closed actions (default 7) */
  days?: number;
}

export interface Digest {
  from: string;
  markdown: string;
  counts: { overdue: number; waiting: number; people: number; decisions: number; adoptionsOpen: number; adopted: number; closed: number };
}

const day = (iso?: string) => (iso ? iso.slice(0, 10) : '');

/** The digest for the week ending `today`. Sections with nothing to say are left out. */
export function buildDigest(items: Item[], o: DigestOptions): Digest {
  const from = addDays(o.today, -((o.days ?? 7) - 1));
  const ref = (i: Item) => `${o.project}#${i.iid}`;
  const who = (i: Item) => (i.assignee ? `@${i.assignee.username}` : 'nobody');
  const inWeek = (iso?: string) => Boolean(iso) && day(iso) >= from && day(iso) <= o.today;
  const out: string[] = [`## Weekly digest, ${from} to ${o.today}`, ''];

  const overdue = items.filter((i) => isTrackable(i) && isOverdue(i, o.today)).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  if (overdue.length) {
    out.push(`### Overdue (${overdue.length})`, '');
    for (const i of overdue) {
      const n = daysBetween(i.due!, o.today);
      out.push(`- ${ref(i)} ${i.title}, ${who(i)}, ${n} day${n === 1 ? '' : 's'} late`);
    }
    out.push('');
  }

  const waiting = items.filter((i) => isTrackable(i) && isWaiting(i, o.me));
  const byPerson = new Map<string, Item[]>();
  for (const i of waiting) byPerson.set(i.assignee!.username, [...(byPerson.get(i.assignee!.username) ?? []), i]);
  const people = [...byPerson.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  if (people.length) {
    out.push(`### Waiting on others (${waiting.length})`, '');
    for (const [u, list] of people) {
      out.push(`**@${u}** (${list.length})`, '');
      for (const i of list.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'))) out.push(`- ${ref(i)} ${i.title}${i.due ? `, ${humanDue(i.due, o.today)}` : ''}`);
      out.push('');
    }
  }

  const decisions = items.filter((i) => i.kind === 'decision' && inWeek(i.createdAt)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (decisions.length) {
    out.push(`### Decisions this week (${decisions.length})`, '');
    for (const i of decisions) out.push(`- ${ref(i)} ${i.title}${i.meetingIid ? ` (in #${i.meetingIid})` : ''}`);
    out.push('');
  }

  const adoptions = items.filter((i) => i.kind === 'adoption');
  const open = adoptions.filter((i) => i.open);
  const adopted = adoptions.filter((i) => isAdopted(i) && inWeek(i.closedAt));
  if (open.length || adopted.length) {
    out.push('### Standards adoption', '');
    const stds = [...new Set([...open, ...adopted].map((i) => `${i.adoption?.std ?? '?'} v${i.adoption?.version ?? '?'}`))].sort();
    for (const s of stds) {
      const mine = (l: Item[]) => l.filter((i) => `${i.adoption?.std ?? '?'} v${i.adoption?.version ?? '?'}` === s);
      const team = (i: Item) => i.adoption?.team ?? i.title;
      const parts = [
        ...mine(adopted).map((i) => `${team(i)} adopted`),
        ...mine(open).map((i) => `${team(i)} ${i.due && isOverdue(i, o.today) ? `late (due ${i.due})` : i.due ? `due ${i.due}` : 'open'}`),
      ];
      out.push(`- **${s}**: ${parts.join(', ')}`);
    }
    out.push('');
  }

  const closed = items.filter((i) => i.kind === 'action' && !i.open && inWeek(i.closedAt));
  if (closed.length) out.push(`${closed.length} action${closed.length === 1 ? ' was' : 's were'} closed this week.`, '');
  if (out.length === 2) out.push('Nothing overdue, nobody to chase, no decisions or adoptions this week.', '');

  return {
    from,
    markdown: out.join('\n').trimEnd() + '\n',
    counts: {
      overdue: overdue.length,
      waiting: waiting.length,
      people: people.length,
      decisions: decisions.length,
      adoptionsOpen: open.length,
      adopted: adopted.length,
      closed: closed.length,
    },
  };
}
