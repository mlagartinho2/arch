/* Quarter Planning (v0.23), pure: the next increment per person, carry-over, open requests, the notes that move an
 * epic or hand an issue over, and the plan file committed at the end of the ceremony. */
import { parseDocument } from 'yaml';
import {
  INCREMENT_LABEL,
  isIncrement,
  personLoad,
  share,
  shiftIncrement,
  trackedAssignees,
  type CapacityConfig,
  type EarlyRequest,
  type Increment,
  type PersonLoad,
  type PlanIssue,
} from './capacity';

export interface QuarterPerson {
  username: string;
  /** Load in the planned increment (its own issues, unanswered requests included) */
  load: PersonLoad;
  /** Open issues of the increment before it (not done yet): they will likely run on */
  carry: PlanIssue[];
  carryDays: number;
  /** Team issues in the planned increment nobody answered yet (already counted in `load`) */
  requests: PlanIssue[];
  /** Early requests for the planned increment naming this person (or their domain), not answered or kept for planning */
  early: EarlyRequest[];
  earlyDays: number;
  /** Booked + carry-over (when counted) */
  planned: number;
  pct: number;
  unsized: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Everyone's picture for the planned increment `inc`. Carry-over = open issues (not started or in progress) of the
 * increment before `inc`, counted when `countCarry` is set. Early requests are shown, never counted.
 */
export function quarterPeople(cfg: CapacityConfig, inc: Increment, all: PlanIssue[], early: EarlyRequest[], countCarry: boolean): QuarterPerson[] {
  const prev = shiftIncrement(inc, -1);
  return cfg.people.map((p) => {
    const u = p.username;
    const load = personLoad(cfg, u, inc, all);
    const carry = all.filter((i) => i.epic.increment === prev && i.open && i.status !== 'done' && i.status !== 'dropped' && i.assignees.includes(u));
    const carryDays = round1(carry.reduce((n, i) => n + share(i, cfg), 0));
    const requests = load.issues.filter((i) => i.epic.team !== null && i.open && !i.labels.some((l) => l.startsWith('arch::')));
    const mine = early.filter((r) => r.form.increment === inc && r.answer !== 'accepted' && r.people.includes(u));
    const earlyDays = round1(mine.reduce((n, r) => n + (r.form.days ?? 0) / Math.max(r.people.length, 1), 0));
    const planned = round1(load.booked + (countCarry ? carryDays : 0));
    return {
      username: u,
      load,
      carry,
      carryDays,
      requests,
      early: mine,
      earlyDays,
      planned,
      pct: load.available > 0 ? Math.round((planned / load.available) * 100) : 0,
      unsized: load.unsized + (countCarry ? carry.filter((i) => i.weight === undefined).length : 0),
    };
  });
}

/** The note that moves one of our epics to another increment (GitLab applies the quick action; scoped labels swap). */
export function moveEpicNote(to: Increment, message: string): string {
  return ['<!-- arch:planning=move -->', message.trim(), '', `/label ~"${INCREMENT_LABEL}${to}"`].join('\n');
}

/** The note that hands an issue from some of our people to another. */
export function handoverNote(from: string[], to: string, message: string): string {
  return ['<!-- arch:planning=handover -->', message.trim(), '', `/assign @${to}`, ...from.filter((u) => u !== to).map((u) => `/unassign @${u}`)].join('\n');
}

/** Who an issue can go to: every tracked person but those already on it, least loaded after taking it first. */
export function handoverCandidates(cfg: CapacityConfig, issue: PlanIssue, people: QuarterPerson[]) {
  const on = trackedAssignees(issue, cfg);
  const days = issue.weight ?? 0;
  return people
    .filter((p) => !on.includes(p.username))
    .map((p) => ({
      username: p.username,
      pct: p.pct,
      after: p.load.available > 0 ? Math.round(((p.planned + days) / p.load.available) * 100) : 0,
    }))
    .sort((a, b) => a.after - b.after || a.username.localeCompare(b.username));
}

// ---------- the committed plan: plans/<year>.yml ----------

export interface PlanSnapshot {
  committed: string;
  available: number;
  planned: number;
  people: { username: string; available: number; own: number; teams: number; carry: number; planned: number }[];
  epics: { title: string; url: string; team: string | null; days: number }[];
}

/** What the team agreed for `inc`: per person and per epic, in days. */
export function planSnapshot(cfg: CapacityConfig, inc: Increment, people: QuarterPerson[], all: PlanIssue[], countCarry: boolean, today: string): PlanSnapshot {
  const epics = new Map<string, { title: string; url: string; team: string | null; days: number }>();
  const add = (i: PlanIssue) => {
    if (i.status === 'dropped') return;
    const d = share(i, cfg) * trackedAssignees(i, cfg).length;
    if (!d) return;
    const e = epics.get(i.epic.webUrl) ?? { title: i.epic.title, url: i.epic.webUrl, team: i.epic.team, days: 0 };
    e.days += d;
    epics.set(i.epic.webUrl, e);
  };
  const seen = new Set<string>();
  for (const i of all) if (i.epic.increment === inc && trackedAssignees(i, cfg).length && !seen.has(i.key)) (seen.add(i.key), add(i));
  if (countCarry) for (const p of people) for (const i of p.carry) if (!seen.has(i.key)) (seen.add(i.key), add(i));
  const ps = people.map((p) => ({
    username: p.username,
    available: p.load.available,
    own: p.load.own,
    teams: p.load.team,
    carry: countCarry ? p.carryDays : 0,
    planned: p.planned,
  }));
  return {
    committed: today,
    available: round1(ps.reduce((n, p) => n + p.available, 0)),
    planned: round1(ps.reduce((n, p) => n + p.planned, 0)),
    people: ps,
    epics: [...epics.values()].map((e) => ({ ...e, days: round1(e.days) })).sort((a, b) => b.days - a.days || a.title.localeCompare(b.title)),
  };
}

/** `plans/2027.yml` for an increment of 2027. */
export function planPath(inc: Increment): string {
  return `plans/20${inc.slice(0, 2)}.yml`;
}

/**
 * The year's plan file with `inc` set to the snapshot; other increments and comments in the file are kept. A file
 * that isn't valid YAML is started again (its text is kept as a comment).
 */
export function planYaml(existing: string | null, inc: Increment, snap: PlanSnapshot): string {
  if (!isIncrement(inc)) throw new Error(`not an increment: ${inc}`);
  const header = `# Quarter plans of the architecture team, committed by Arch at Quarter Planning (days are man-days).\n# Compare them with what happened; each increment is replaced when it is committed again.\n`;
  let doc = parseDocument(existing ?? '');
  if (existing && doc.errors.length) doc = parseDocument(`${existing.split('\n').map((l) => `# ${l}`).join('\n')}\n`);
  if (!existing?.trim()) doc = parseDocument(header);
  doc.set(inc, {
    committed: snap.committed,
    available: snap.available,
    planned: snap.planned,
    people: Object.fromEntries(snap.people.map((p) => [p.username, { available: p.available, own: p.own, teams: p.teams, carry: p.carry, planned: p.planned }])),
    epics: snap.epics.map((e) => ({ title: e.title, team: e.team ?? 'ours', days: e.days, url: e.url })),
  });
  return doc.toString({ lineWidth: 0 });
}
