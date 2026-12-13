// Capacity planning for the architecture team (v0.19): who is tracked, their days per increment, and the load read
// from the teams' epics. Pure: no I/O, no React. The GitLab side (GraphQL) lives in service.ts.
//
// Conventions read from GitLab (spec §8.12):
// - An increment is a calendar quarter, written YYQn (27Q1 = January to March 2027). An epic carries it as the scoped
//   label `Increment::27Q1`.
// - Work is the child issues of those epics, in each team group (usually in its Commons subgroup) and in the
//   architecture team's own group. An issue counts for a tracked person when they are one of its assignees.
// - The weight is the effort in man-days. Status: closed with `status::Done` = done, closed without it = dropped,
//   open with `status::In Progress` = in progress, anything else = not started (each team's own steps in between).
import { fromIso } from './dates';

/** "27Q1" */
export type Increment = string;

export interface CapacityPerson {
  username: string;
  /** Working days per increment, before the reserve */
  days: number;
  /** Share kept back for routine work (rounds, reviews, meetings), 0 to 1; undefined = the team default */
  reserve?: number;
}

export interface CapacityConfig {
  /** Full path of the architecture team's own group: its epics are "our initiatives" */
  group?: string;
  /** Team default reserve, 0 to 1 (default 0.3) */
  reserve: number;
  people: CapacityPerson[];
}

export const DEFAULT_RESERVE = 0.3;
export const INCREMENT_LABEL = 'Increment::';
export const STATUS_IN_PROGRESS = 'status::In Progress';
export const STATUS_DONE = 'status::Done';

export type PlanStatus = 'not-started' | 'in-progress' | 'done' | 'dropped';
export const STATUSES: PlanStatus[] = ['not-started', 'in-progress', 'done', 'dropped'];
export const STATUS_LABEL: Record<PlanStatus, string> = {
  'not-started': 'Not started',
  'in-progress': 'In progress',
  done: 'Done',
  dropped: 'Dropped',
};

export interface PlanEpic {
  iid: number;
  title: string;
  webUrl: string;
  /** Full path of the group the epic is in */
  group: string;
  increment: Increment;
  /** Team name from topics.yml, or null for the architecture team's own epics */
  team: string | null;
}

export interface PlanIssue {
  /** Unique across projects: the web URL */
  key: string;
  iid: number;
  title: string;
  webUrl: string;
  /** Full path of the project or group the issue lives in */
  path: string;
  open: boolean;
  labels: string[];
  assignees: string[];
  /** Man-days; undefined when not set */
  weight?: number;
  status: PlanStatus;
  epic: PlanEpic;
}

// ---------- increments ----------

const INC = /^(\d{2})Q([1-4])$/;

export function isIncrement(s: string): boolean {
  return INC.test(s);
}

/** The increment a date (YYYY-MM-DD) falls in. */
export function incrementOf(iso: string): Increment {
  const d = fromIso(iso);
  return `${String(d.getFullYear() % 100).padStart(2, '0')}Q${Math.floor(d.getMonth() / 3) + 1}`;
}

/** The increment `n` quarters after (or before, when negative) `inc`. */
export function shiftIncrement(inc: Increment, n: number): Increment {
  const m = inc.match(INC);
  if (!m) return inc;
  const q = Number(m[1]) * 4 + (Number(m[2]) - 1) + n;
  return `${String(Math.floor(q / 4)).padStart(2, '0')}Q${(q % 4) + 1}`;
}

/** First and last day of an increment (calendar quarters). */
export function incrementDates(inc: Increment): { start: string; end: string } {
  const m = inc.match(INC);
  if (!m) return { start: '', end: '' };
  const y = 2000 + Number(m[1]);
  const q = Number(m[2]);
  const lastDay = [31, 30, 30, 31][q - 1];
  const p = (n: number) => String(n).padStart(2, '0');
  return { start: `${y}-${p((q - 1) * 3 + 1)}-01`, end: `${y}-${p(q * 3)}-${lastDay}` };
}

/** The increments shown by default: the previous one, the current one and the next three. */
export function incrementWindow(today: string): Increment[] {
  const cur = incrementOf(today);
  return [-1, 0, 1, 2, 3].map((n) => shiftIncrement(cur, n));
}

/** "Increment::27Q1" → "27Q1"; the first such label of an epic. */
export function incrementFromLabels(labels: string[]): Increment | undefined {
  for (const l of labels) {
    if (!l.startsWith(INCREMENT_LABEL)) continue;
    const v = l.slice(INCREMENT_LABEL.length).trim().toUpperCase();
    if (isIncrement(v)) return v;
  }
  return undefined;
}

// ---------- scope: one or several increments, or "now" (v0.19.2) ----------

/**
 * What a screen shows: some increments, plus (`inProgress`) every issue in progress in other increments, e.g. work
 * started early on next quarter's epic. "Now" is the current increment with `inProgress`.
 */
export interface Scope {
  incs: Increment[];
  inProgress?: boolean;
}

/** From the route: "now", "26Q4+27Q1" or "27Q1"; anything else is the current increment. */
export function parseScope(part: string | undefined, today: string): Scope {
  const cur = incrementOf(today);
  if ((part ?? '').toLowerCase() === 'now') return { incs: [cur], inProgress: true };
  const incs = [...new Set((part ?? '').toUpperCase().split('+').filter(isIncrement))].sort();
  return { incs: incs.length ? incs : [cur] };
}

/** The route part for a scope: "now" when it is the current increment with work in progress, else "26Q4+27Q1". */
export function scopeKey(s: Scope, today: string): string {
  return s.inProgress && s.incs.length === 1 && s.incs[0] === incrementOf(today) ? 'now' : s.incs.join('+');
}

export function scopeLabel(s: Scope, today: string): string {
  if (scopeKey(s, today) === 'now') return `Now (${s.incs[0]} and work in progress)`;
  return s.incs.join(' + ') + (s.inProgress ? ' and work in progress' : '');
}

/** Click on an increment: only that one; with Ctrl, ⌘ or Shift: add it, or take it out (one always stays). */
export function toggleScope(s: Scope, inc: Increment, add: boolean): Scope {
  if (!add) return { incs: [inc] };
  const has = s.incs.includes(inc);
  const incs = has ? s.incs.filter((i) => i !== inc) : [...s.incs, inc].sort();
  return { incs: incs.length ? incs : s.incs, inProgress: s.inProgress };
}

export function inScope(i: PlanIssue, s: Scope): boolean {
  return s.incs.includes(i.epic.increment) || (!!s.inProgress && i.status === 'in-progress');
}

/** The increments to read for a scope: its own, and with `inProgress` the whole window around today. */
export function scopeIncrements(s: Scope, today: string): Increment[] {
  return [...new Set([...s.incs, ...(s.inProgress ? incrementWindow(today) : [])])].sort();
}

const asScope = (s: Increment | Scope): Scope => (typeof s === 'string' ? { incs: [s] } : s);
const scopeName = (s: Scope) => s.incs.join(' + ') + (s.inProgress ? ' + in progress' : '');

// ---------- topics.yml: the capacity block ----------

/**
 * A group's full path as GraphQL wants it: "acme/architecture". Also accepts what people paste: the group's URL
 * (https://gitlab.example.com/groups/acme/architecture/-/epics), a leading "groups/", "@" or slashes.
 */
export function normalizeGroupPath(v: string): string {
  let s = v.trim().replace(/^@/, '');
  s = s.replace(/^https?:\/\/[^/]+/i, '');
  s = s.replace(/\/-\/.*$/, '');
  s = s.replace(/^\/+|\/+$/g, '');
  s = s.replace(/^groups\//, '');
  return s;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** "30%", "30" or "0.3" → 0.3. Undefined when empty or not a share between 0 and 100%. */
export function parseShare(v: unknown): number | undefined {
  const s = str(v).replace(/\s+/g, '');
  if (!s) return undefined;
  const pct = s.endsWith('%');
  const n = Number(pct ? s.slice(0, -1) : s);
  if (!Number.isFinite(n) || n < 0) return undefined;
  const share = pct || n > 1 ? n / 100 : n;
  return share <= 1 ? share : undefined;
}

/**
 * Reads the `capacity:` block of topics.yml (failsafe schema: every value is text). Never throws: problems go to
 * `problems`. Undefined when the block is absent.
 */
export function parseCapacity(raw: unknown, problems: string[]): CapacityConfig | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push('capacity: must be a block with group, reserve and people');
    return undefined;
  }
  const c = raw as Record<string, unknown>;
  let reserve = DEFAULT_RESERVE;
  if (c.reserve !== undefined) {
    const r = parseShare(c.reserve);
    if (r === undefined) problems.push(`capacity: reserve "${str(c.reserve)}" must be a share such as 30%`);
    else reserve = r;
  }
  const people: CapacityPerson[] = [];
  for (const [n, p] of (Array.isArray(c.people) ? c.people : []).entries()) {
    const o = (p && typeof p === 'object' ? p : { user: p }) as Record<string, unknown>;
    const username = str(o.user ?? o.username).replace(/^@/, '');
    if (!username) {
      problems.push(`capacity: person ${n + 1} has no user`);
      continue;
    }
    if (people.some((x) => x.username === username)) {
      problems.push(`capacity: ${username} is listed twice`);
      continue;
    }
    const days = Number(str(o.days));
    if (!Number.isFinite(days) || days <= 0) problems.push(`capacity: ${username} needs days per increment (e.g. days: 60)`);
    let own: number | undefined;
    if (o.reserve !== undefined) {
      own = parseShare(o.reserve);
      if (own === undefined) problems.push(`capacity: ${username}'s reserve "${str(o.reserve)}" must be a share such as 30%`);
    }
    people.push({ username, days: Number.isFinite(days) && days > 0 ? days : 0, reserve: own });
  }
  if (!people.length) problems.push('capacity: lists no people');
  return { group: normalizeGroupPath(str(c.group)) || undefined, reserve, people };
}

// ---------- issues ----------

/** Where an issue stands, from what every team shares: closed, status::Done and status::In Progress. */
export function issueStatus(open: boolean, labels: string[]): PlanStatus {
  const has = (l: string) => labels.some((x) => x.toLowerCase() === l.toLowerCase());
  if (!open) return has(STATUS_DONE) ? 'done' : 'dropped';
  return has(STATUS_IN_PROGRESS) ? 'in-progress' : 'not-started';
}

/** The tracked people among an issue's assignees. */
export function trackedAssignees(issue: PlanIssue, cfg: CapacityConfig): string[] {
  return issue.assignees.filter((a) => cfg.people.some((p) => p.username === a));
}

/** Days an issue books for one person: its weight, shared equally when several tracked people are assigned. */
export function share(issue: PlanIssue, cfg: CapacityConfig): number {
  const n = trackedAssignees(issue, cfg).length;
  return issue.weight !== undefined && n ? issue.weight / n : 0;
}

// ---------- load ----------

export interface PersonLoad {
  username: string;
  /** The increment, or the scope's name ("26Q4 + 27Q1", "26Q4 + in progress") */
  increment: string;
  /** Days in the scope's increments before the reserve (days per increment × increments) */
  days: number;
  /** The person's reserve share, 0 to 1 */
  reserve: number;
  reserveDays: number;
  /** Days left for planned work: days minus the reserve */
  available: number;
  /** Days booked on our own epics and on other teams' epics (dropped issues not counted) */
  own: number;
  team: number;
  booked: number;
  /** booked / available, in percent (0 when nothing is available) */
  pct: number;
  /** Issues without weight (dropped ones not counted) */
  unsized: number;
  /** Days per status, dropped included */
  byStatus: Record<PlanStatus, number>;
  issues: PlanIssue[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function personLoad(cfg: CapacityConfig, username: string, scope: Increment | Scope, all: PlanIssue[]): PersonLoad {
  const sc = asScope(scope);
  const person = cfg.people.find((p) => p.username === username);
  const days = (person?.days ?? 0) * sc.incs.length;
  const reserve = person?.reserve ?? cfg.reserve;
  const reserveDays = round1(days * reserve);
  const available = round1(days - reserveDays);
  const issues = all.filter((i) => inScope(i, sc) && i.assignees.includes(username));
  const byStatus: Record<PlanStatus, number> = { 'not-started': 0, 'in-progress': 0, done: 0, dropped: 0 };
  let own = 0;
  let team = 0;
  let unsized = 0;
  for (const i of issues) {
    const d = share(i, cfg);
    byStatus[i.status] += d;
    if (i.status === 'dropped') continue;
    if (i.weight === undefined) unsized++;
    if (i.epic.team === null) own += d;
    else team += d;
  }
  for (const s of STATUSES) byStatus[s] = round1(byStatus[s]);
  const booked = round1(own + team);
  return {
    username,
    increment: scopeName(sc),
    days,
    reserve,
    reserveDays,
    available,
    own: round1(own),
    team: round1(team),
    booked,
    pct: available > 0 ? Math.round((booked / available) * 100) : 0,
    unsized,
    byStatus,
    issues,
  };
}

export interface TeamLoad {
  increment: string;
  people: PersonLoad[];
  days: number;
  reserveDays: number;
  available: number;
  own: number;
  team: number;
  booked: number;
  pct: number;
  unsized: number;
  over: string[];
}

export function teamLoad(cfg: CapacityConfig, scope: Increment | Scope, all: PlanIssue[]): TeamLoad {
  const sc = asScope(scope);
  const people = cfg.people.map((p) => personLoad(cfg, p.username, sc, all));
  const sum = (f: (p: PersonLoad) => number) => round1(people.reduce((n, p) => n + f(p), 0));
  const available = sum((p) => p.available);
  const booked = sum((p) => p.booked);
  return {
    increment: scopeName(sc),
    people,
    days: sum((p) => p.days),
    reserveDays: sum((p) => p.reserveDays),
    available,
    own: sum((p) => p.own),
    team: sum((p) => p.team),
    booked,
    pct: available > 0 ? Math.round((booked / available) * 100) : 0,
    unsized: people.reduce((n, p) => n + p.unsized, 0),
    over: people.filter((p) => p.booked > p.available).map((p) => p.username),
  };
}

/** Booked days per team ("ours" for our own epics), largest first; dropped issues left out. */
export function daysByTeam(cfg: CapacityConfig, issues: PlanIssue[]): { team: string | null; days: number; issues: PlanIssue[] }[] {
  const map = new Map<string | null, { team: string | null; days: number; issues: PlanIssue[] }>();
  for (const i of issues) {
    const k = i.epic.team;
    const e = map.get(k) ?? { team: k, days: 0, issues: [] };
    e.issues.push(i);
    if (i.status !== 'dropped') e.days += share(i, cfg);
    map.set(k, e);
  }
  return [...map.values()]
    .map((e) => ({ ...e, days: round1(e.days) }))
    .sort((a, b) => (a.team === null ? -1 : b.team === null ? 1 : b.days - a.days || a.team.localeCompare(b.team)));
}

/** "Load" colour band: over (>100%), high (90 to 100%), ok. */
export function loadBand(pct: number): 'over' | 'high' | 'ok' {
  return pct > 100 ? 'over' : pct >= 90 ? 'high' : 'ok';
}

/** Days with at most one decimal, e.g. "7.5d". */
export function fmtDays(n: number): string {
  return `${round1(n)}d`;
}

/** Team load as a Markdown table, for pasting into a status report. */
export function loadMarkdown(t: TeamLoad, name: (u: string) => string): string {
  const rows = t.people.map(
    (p) => `| ${name(p.username)} | ${fmtDays(p.available)} | ${fmtDays(p.own)} | ${fmtDays(p.team)} | ${fmtDays(p.booked)} | ${p.pct}% | ${p.unsized || ''} |`,
  );
  return [
    `**Architecture team load, ${t.increment}**: ${fmtDays(t.booked)} of ${fmtDays(t.available)} booked (${t.pct}%), ${fmtDays(t.reserveDays)} kept as reserve.`,
    '',
    '| Person | Available | Our initiatives | Other teams | Booked | Load | Unsized |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...rows,
  ].join('\n');
}

// ---------- GitLab GraphQL (work items API: epics and their child issues) ----------

/**
 * One request per group for several increments: an aliased `workItems` field per increment (`i0`, `i1`…), each the
 * group's epics with that Increment label and their child issues. `after` pages a single increment.
 */
export function epicsQuery(incs: Increment[], paged = false): string {
  const fields = incs
    .map(
      (inc, n) => `    i${n}: workItems(types: [EPIC], labelName: ["${INCREMENT_LABEL}${inc}"], first: 50${paged ? ', after: $after' : ''}) {
      pageInfo { hasNextPage endCursor }
      nodes { ...ArchEpic }
    }`,
    )
    .join('\n');
  return `query ArchIncrementEpics($group: ID!${paged ? ', $after: String' : ''}) {
  currentUser { username }
  group(fullPath: $group) {
${fields}
  }
}
fragment ArchEpic on WorkItem {
  iid
  title
  webUrl
  widgets {
    ... on WorkItemWidgetLabels { labels { nodes { title } } }
    ... on WorkItemWidgetHierarchy {
      children(first: 100) {
        nodes {
          iid
          title
          webUrl
          state
          workItemType { name }
          namespace { fullPath }
          widgets {
            ... on WorkItemWidgetAssignees { assignees { nodes { username } } }
            ... on WorkItemWidgetWeight { weight }
            ... on WorkItemWidgetLabels { labels { nodes { title } } }
          }
        }
      }
    }
  }
}`;
}

/** The parts of a work item the query asks for. */
export interface GqlWorkItem {
  iid: string;
  title: string;
  webUrl: string;
  state?: 'OPEN' | 'CLOSED';
  workItemType?: { name: string };
  namespace?: { fullPath: string };
  widgets?: {
    labels?: { nodes: { title: string }[] };
    assignees?: { nodes: { username: string }[] };
    weight?: number | null;
    children?: { nodes: GqlWorkItem[] };
  }[];
}

export interface GqlEpicPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: GqlWorkItem[];
}

const widget = <K extends keyof NonNullable<GqlWorkItem['widgets']>[number]>(w: GqlWorkItem, k: K) =>
  w.widgets?.find((x) => x && x[k] !== undefined)?.[k];

/** Turns the epics of one group and increment into plan issues (each child issue once, under its epic). */
export function planIssuesFromEpics(epics: GqlWorkItem[], group: string, team: string | null, inc: Increment): PlanIssue[] {
  const out: PlanIssue[] = [];
  for (const e of epics) {
    const epicLabels = widget(e, 'labels')?.nodes.map((l) => l.title) ?? [];
    const epic: PlanEpic = {
      iid: Number(e.iid),
      title: e.title,
      webUrl: e.webUrl,
      group,
      increment: incrementFromLabels(epicLabels) ?? inc,
      team,
    };
    for (const c of widget(e, 'children')?.nodes ?? []) {
      if (c.workItemType?.name === 'Epic') continue; // a sub-epic: its own issues count under it, if it has the label
      const labels = widget(c, 'labels')?.nodes.map((l) => l.title) ?? [];
      const w = widget(c, 'weight');
      const open = c.state !== 'CLOSED';
      out.push({
        key: c.webUrl,
        iid: Number(c.iid),
        title: c.title,
        webUrl: c.webUrl,
        path: c.namespace?.fullPath ?? '',
        open,
        labels,
        assignees: widget(c, 'assignees')?.nodes.map((a) => a.username) ?? [],
        weight: typeof w === 'number' ? w : undefined,
        status: issueStatus(open, labels),
        epic,
      });
    }
  }
  return out;
}
