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
import { absenceDays, type Absence } from './absences';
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
  /** Absences from `plans/absences.yml` in the follow-ups project (v0.24); set by the service, not by topics.yml */
  absences?: Absence[];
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
  /** Global id (gid://gitlab/WorkItem/…), for notes with quick actions (v0.23) */
  gid?: string;
  iid: number;
  title: string;
  webUrl: string;
  /** Full path of the group the epic is in */
  group: string;
  increment: Increment;
  /** Team name from topics.yml, or null for the architecture team's own epics */
  team: string | null;
  /** The epic's health status, when set (GitLab Ultimate) */
  health?: Health;
}

export type Health = 'onTrack' | 'needsAttention' | 'atRisk';
export const HEALTH_LABEL: Record<Health, string> = { onTrack: 'On track', needsAttention: 'Needs attention', atRisk: 'At risk' };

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

// ---------- absences (v0.24) ----------

/** Working days `user` is away in the increments (calendar quarters). */
export function absentDays(absences: Absence[] | undefined, user: string, incs: Increment[]): number {
  let n = 0;
  for (const inc of incs) {
    const { start, end } = incrementDates(inc);
    for (const a of absences ?? []) if (a.user === user && a.end >= start && a.start <= end) n += absenceDays(a, start, end);
  }
  return Math.round(n * 10) / 10;
}

/** The absences of `user` that touch the increments, oldest first. */
export function absencesIn(absences: Absence[] | undefined, user: string, incs: Increment[]): Absence[] {
  const ranges = incs.map(incrementDates);
  return (absences ?? []).filter((a) => a.user === user && ranges.some((r) => a.end >= r.start && a.start <= r.end));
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
  /** Days in the scope's increments before absences and the reserve (days per increment × increments) */
  days: number;
  /** Working days away in the scope's increments (plans/absences.yml), at most `days` */
  absent: number;
  /** The person's reserve share, 0 to 1 */
  reserve: number;
  reserveDays: number;
  /** Days left for planned work: days minus absences, minus the reserve of what is left */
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
  const absent = Math.min(absentDays(cfg.absences, username, sc.incs), days);
  const reserve = person?.reserve ?? cfg.reserve;
  const reserveDays = round1((days - absent) * reserve);
  const available = round1(days - absent - reserveDays);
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
    absent,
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
  absent: number;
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
    absent: sum((p) => p.absent),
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

// ---------- capacity overview (for management, v0.20) ----------

export interface InitiativeProgress {
  epic: PlanEpic;
  /** Weight of the epic's child issues in the scope, dropped ones left out (everyone's, not only tracked people's) */
  planned: number;
  /** Weight of the done ones */
  done: number;
  /** done / planned in percent */
  pct: number;
  /** Tracked people on it */
  people: string[];
  unsized: number;
}

export interface CapacityOverview {
  load: TeamLoad;
  /** Available days nobody has booked yet (per person, so one person's overload doesn't hide another's free days) */
  free: number;
  /** Days booked beyond what people have available */
  overBy: number;
  /** Share of booked days that goes to other teams, in percent */
  teamPct: number;
  /** Booked days by the domains of each person (their SME domains, else deputy domains), largest first */
  byDomain: { name: string; own: number; team: number }[];
  /** Booked days per team we support, largest first */
  byTeam: { team: string; days: number }[];
  initiatives: InitiativeProgress[];
}

/** One summary of where the team's capacity goes. `domainsOf` gives a person's domains in topics.yml. */
export function capacityOverview(
  cfg: CapacityConfig,
  scope: Increment | Scope,
  all: PlanIssue[],
  domainsOf: (u: string) => string[],
): CapacityOverview {
  const sc = asScope(scope);
  const load = teamLoad(cfg, sc, all);
  let free = 0;
  let overBy = 0;
  const dom = new Map<string, { name: string; own: number; team: number }>();
  for (const p of load.people) {
    free += Math.max(0, p.available - p.booked);
    overBy += Math.max(0, p.booked - p.available);
    const name = domainsOf(p.username).join(', ') || 'No domain';
    const d = dom.get(name) ?? { name, own: 0, team: 0 };
    d.own += p.own;
    d.team += p.team;
    dom.set(name, d);
  }
  const tracked = all.filter((i) => trackedAssignees(i, cfg).length);
  const teams = daysByTeam(
    cfg,
    tracked.filter((i) => inScope(i, sc) && i.epic.team !== null),
  ).map((t) => ({ team: t.team as string, days: t.days }));
  const epics = new Map<string, InitiativeProgress>();
  for (const i of all) {
    if (i.epic.team !== null || !sc.incs.includes(i.epic.increment)) continue;
    const e = epics.get(i.epic.webUrl) ?? { epic: i.epic, planned: 0, done: 0, pct: 0, people: [], unsized: 0 };
    if (i.status !== 'dropped') {
      e.planned += i.weight ?? 0;
      if (i.status === 'done') e.done += i.weight ?? 0;
      if (i.weight === undefined) e.unsized++;
    }
    for (const u of trackedAssignees(i, cfg)) if (!e.people.includes(u)) e.people.push(u);
    epics.set(i.epic.webUrl, e);
  }
  const initiatives = [...epics.values()]
    .map((e) => ({ ...e, planned: round1(e.planned), done: round1(e.done), pct: e.planned ? Math.round((e.done / e.planned) * 100) : 0 }))
    .sort((a, b) => b.planned - a.planned || a.epic.title.localeCompare(b.epic.title));
  return {
    load,
    free: round1(free),
    overBy: round1(overBy),
    teamPct: load.booked ? Math.round((load.team / load.booked) * 100) : 0,
    byDomain: [...dom.values()]
      .map((d) => ({ ...d, own: round1(d.own), team: round1(d.team) }))
      .filter((d) => d.own + d.team > 0)
      .sort((a, b) => b.own + b.team - (a.own + a.team) || a.name.localeCompare(b.name)),
    byTeam: teams,
    initiatives,
  };
}

/** Planned against available for each increment, for "the year at a glance". */
export function incrementBars(cfg: CapacityConfig, incs: Increment[], all: PlanIssue[]) {
  return incs.map((inc) => {
    const t = teamLoad(cfg, inc, all);
    return { increment: inc, available: t.available, own: t.own, team: t.team, booked: t.booked, pct: t.pct };
  });
}

/** Escapes text for a Markdown table cell. */
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export const OVERVIEW_MARKER = '<!-- arch:capacity -->';

/**
 * The overview as Markdown, for Copy as Markdown and the wiki page. GitLab draws the Mermaid pie; `when` is the
 * local date and time it was made.
 */
export function overviewMarkdown(
  ov: CapacityOverview,
  o: { label: string; bars: ReturnType<typeof incrementBars>; name: (u: string) => string; when: string; people: number },
): string {
  const t = ov.load;
  const pct = (n: number) => (t.days ? Math.round((n / t.days) * 100) : 0);
  const lines = [
    OVERVIEW_MARKER,
    `# Architecture team capacity: ${o.label}`,
    '',
    `*Made by Arch on ${o.when} from the teams' epics in GitLab. Days are man-days; ${Math.round(
      (t.days ? t.reserveDays / t.days : 0) * 100,
    )}% of everyone's time is kept back as a reserve for rounds, reviews, standards and meetings.*`,
    '',
    `- **${fmtDays(t.days)}** team capacity (${o.people} people)`,
    `- **${fmtDays(t.booked)} of ${fmtDays(t.available)}** planned (${t.pct}% of what's left after the reserve)`,
    `- **${ov.teamPct}%** of planned work goes to other teams' deliverables`,
    `- **${t.over.length} ${t.over.length === 1 ? 'person' : 'people'}** over capacity${t.over.length ? `: ${t.over.map(o.name).join(', ')}` : ''}`,
    '',
    '## Where the capacity goes',
    '',
    '| | Days | Share |',
    '|---|---:|---:|',
    `| Our initiatives | ${fmtDays(t.own)} | ${pct(t.own)}% |`,
    `| Other teams' deliverables | ${fmtDays(t.team)} | ${pct(t.team)}% |`,
    `| Reserve | ${fmtDays(t.reserveDays)} | ${pct(t.reserveDays)}% |`,
    ...(t.absent ? [`| Absences | ${fmtDays(t.absent)} | ${pct(t.absent)}% |`] : []),
    `| Not yet planned | ${fmtDays(ov.free)} | ${pct(ov.free)}% |`,
    ...(ov.overBy ? [`| Booked beyond capacity | ${fmtDays(ov.overBy)} | |`] : []),
    '',
    '```mermaid',
    'pie showData',
    `  "Our initiatives" : ${t.own}`,
    `  "Other teams" : ${t.team}`,
    `  "Reserve" : ${t.reserveDays}`,
    ...(t.absent ? [`  "Absences" : ${t.absent}`] : []),
    `  "Not yet planned" : ${ov.free}`,
    '```',
  ];
  if (ov.byDomain.length)
    lines.push('', '## By domain', '', '| Domain | Our initiatives | Other teams | Total |', '|---|---:|---:|---:|',
      ...ov.byDomain.map((d) => `| ${cell(d.name)} | ${fmtDays(d.own)} | ${fmtDays(d.team)} | ${fmtDays(d.own + d.team)} |`));
  if (ov.byTeam.length)
    lines.push('', `## Teams we support (${fmtDays(t.team)})`, '', '| Team | Days |', '|---|---:|', ...ov.byTeam.map((x) => `| ${cell(x.team)} | ${fmtDays(x.days)} |`));
  if (ov.initiatives.length)
    lines.push('', '## Our initiatives', '', '| Epic | Planned | Done | Health | People |', '|---|---:|---:|---|---|',
      ...ov.initiatives.map(
        (i) =>
          `| [${cell(i.epic.title)}](${i.epic.webUrl}) | ${fmtDays(i.planned)}${i.unsized ? ` (+${i.unsized} without weight)` : ''} | ${i.pct}% | ${i.epic.health ? HEALTH_LABEL[i.epic.health] : ''} | ${cell(i.people.map(o.name).join(', '))} |`,
      ));
  lines.push('', '## Quarters at a glance', '', '| Increment | Available | Planned | Load |', '|---|---:|---:|---:|',
    ...o.bars.map((b) => `| ${b.increment} | ${fmtDays(b.available)} | ${fmtDays(b.booked)} | ${b.pct}% |`));
  lines.push('', '## Load per person', '', '| Person | Available | Our initiatives | Other teams | Load |', '|---|---:|---:|---:|---:|',
    ...t.people.map((p) => `| ${cell(o.name(p.username))} | ${fmtDays(p.available)} | ${fmtDays(p.own)} | ${fmtDays(p.team)} | ${p.pct}% |`));
  return lines.join('\n') + '\n';
}

/** Wiki page slug for a scope key: "capacity/27Q1", "capacity/26Q4-27Q1", "capacity/now". */
export function overviewSlug(key: string): string {
  return `capacity/${key.replace(/\+/g, '-')}`;
}

// ---------- requests: other teams asking for our capacity (v0.21) ----------

/**
 * A team asks for one of us by assigning them on an issue under one of its epics. The answer is a scoped label on
 * that issue (one per issue: it answers for every tracked person on it) and a comment.
 */
export const REQUEST_LABELS = {
  accepted: 'arch::accepted',
  planning: 'arch::planning',
  declined: 'arch::declined',
} as const;
export type RequestAnswer = keyof typeof REQUEST_LABELS;
export const ANSWER_LABEL: Record<RequestAnswer, string> = { accepted: 'Accepted', planning: 'For Quarter Planning', declined: 'Declined' };
export const REQUEST_MARKER = (a: RequestAnswer) => `<!-- arch:request=${a} -->`;

export function requestAnswer(labels: string[]): RequestAnswer | undefined {
  for (const [a, l] of Object.entries(REQUEST_LABELS)) if (labels.includes(l)) return a as RequestAnswer;
  return undefined;
}

export interface CapacityRequest {
  issue: PlanIssue;
  /** Tracked people assigned on it */
  people: string[];
  answer?: RequestAnswer;
}

/**
 * Other teams' open issues, not yet started or in progress, assigned to one of us, in `from` or a later increment:
 * one request per issue, earliest increment first, then team and title.
 */
export function capacityRequests(cfg: CapacityConfig, all: PlanIssue[], from: Increment): CapacityRequest[] {
  const seen = new Set<string>();
  const out: CapacityRequest[] = [];
  for (const i of all) {
    if (i.epic.team === null || !i.open || i.status === 'done' || i.status === 'dropped' || i.epic.increment < from) continue;
    if (seen.has(i.key)) continue;
    const people = trackedAssignees(i, cfg);
    if (!people.length) continue;
    seen.add(i.key);
    out.push({ issue: i, people, answer: requestAnswer(i.labels) });
  }
  return out.sort(
    (a, b) =>
      a.issue.epic.increment.localeCompare(b.issue.epic.increment) ||
      (a.issue.epic.team ?? '').localeCompare(b.issue.epic.team ?? '') ||
      a.issue.title.localeCompare(b.issue.title),
  );
}

/** A person's load in the request's increment with it and without it (what accepting means). */
export function requestImpact(cfg: CapacityConfig, r: CapacityRequest, all: PlanIssue[]) {
  const inc = r.issue.epic.increment;
  const without = all.filter((i) => i.key !== r.issue.key);
  return r.people.map((u) => {
    const w = personLoad(cfg, u, inc, all);
    return { username: u, days: share(r.issue, cfg), pct: w.pct, without: personLoad(cfg, u, inc, without).pct, available: w.available, booked: w.booked };
  });
}

/** The message a request answer starts with; the person can change it before it is sent (a decline needs a reason after it). */
export function answerText(a: RequestAnswer, r: CapacityRequest): string {
  const who = r.people.map((u) => `@${u}`).join(' and ');
  const inc = r.issue.epic.increment;
  if (a === 'accepted') return `Accepted by the architecture team: ${who} will work on this in ${inc}.`;
  if (a === 'planning') return `The architecture team will look at this at the next Quarter Planning; ${who} stays assigned until then.`;
  return `The architecture team can't take this on in ${inc}: `;
}

/**
 * The comment posted on the team's issue: the marker, the message and, when declined, quick actions that take our
 * people off the issue.
 */
export function answerNote(a: RequestAnswer, r: CapacityRequest, message: string): string {
  const lines = [REQUEST_MARKER(a), message.trim()];
  if (a === 'declined') lines.push('', ...r.people.map((u) => `/unassign @${u}`));
  return lines.join('\n');
}

// ---------- early requests: before a team has an issue (v0.22) ----------

/** Label of a capacity request in the follow-ups project (set by the request page; v0.22 issue template). */
export const EARLY_REQUEST_LABEL = 'capacity-request';
/**
 * First line of a request written by the request page (v0.25). Arch also knows a request by it, because GitLab drops
 * the label when the person asking has only the Guest role in the follow-ups project.
 */
export const REQUEST_FORM_MARKER = '<!-- arch:capacity-request -->';
export const REQUEST_PRIORITIES = ['Nice to have', 'Important', 'Blocking'] as const;
export type RequestPriority = (typeof REQUEST_PRIORITIES)[number];

/** A capacity request: labelled `capacity-request`, or written by the request page (its marker). */
export function isCapacityRequest(i: { labels: string[]; description: string | null }): boolean {
  return i.labels.includes(EARLY_REQUEST_LABEL) || (i.description ?? '').trimStart().startsWith(REQUEST_FORM_MARKER);
}

export interface EarlyForm {
  team?: string;
  increment?: Increment;
  days?: number;
  users: string[];
  /** Domain ids from topics.yml */
  domains: string[];
  link?: string;
  /** "Needed by" date (YYYY-MM-DD), from the request page (v0.25) */
  neededBy?: string;
  priority?: RequestPriority;
  /** What is missing or not understood, for the person answering */
  problems: string[];
}

/** Reads the template's lines (`Team: Payments`, `**Quarter:** 27Q3`…); placeholders in brackets count as empty. */
export function parseEarlyForm(desc: string, topics: { id: string; name: string }[], today: string): EarlyForm {
  const f: Record<string, string> = {};
  for (const line of desc.split('\n')) {
    if (/^##\s/.test(line)) break;
    const m = line.match(/^\s*(?:[-*]\s*)?(?:\*\*)?(team|quarter|increment|days|who|link|needed by|priority)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase() === 'increment' ? 'quarter' : m[1].toLowerCase().replace(/\s+/g, ' ');
    const v = m[2].replace(/^\(.*\)$/, '').trim();
    if (v && !(k in f)) f[k] = v;
  }
  const out: EarlyForm = { users: [], domains: [], problems: [] };
  if (f.team) out.team = f.team;
  else out.problems.push('no team');
  if (f.quarter) {
    const q = f.quarter.toUpperCase().replace(/\s+/g, '');
    if (isIncrement(q)) out.increment = q;
    else out.problems.push(`quarter "${f.quarter}" isn't like 27Q3`);
  } else out.problems.push('no quarter');
  if (f.days) {
    const d = Number(f.days.replace(',', '.').replace(/\s*(d|days?|man-?days?|pd)$/i, ''));
    if (Number.isFinite(d) && d > 0) out.days = d;
    else out.problems.push(`days "${f.days}" isn't a number`);
  } else out.problems.push('no days');
  if (f.who) {
    for (const part of f.who.split(/[,;]|\band\b/)) {
      const t = part.trim();
      if (!t) continue;
      const at = t.match(/^@([\w.-]+)/);
      if (at) {
        out.users.push(at[1]);
        continue;
      }
      const topic = topics.find((x) => x.id.toLowerCase() === t.toLowerCase() || x.name.toLowerCase() === t.toLowerCase());
      if (topic) out.domains.push(topic.id);
      else out.problems.push(`"${t}" is neither a domain nor @someone`);
    }
  }
  if (f.link) out.link = f.link;
  if (f['needed by']) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(f['needed by'])) out.neededBy = f['needed by'];
    else out.problems.push(`needed by "${f['needed by']}" isn't a date like 2027-02-15`);
  }
  if (f.priority) {
    const pr = REQUEST_PRIORITIES.find((x) => x.toLowerCase() === f.priority.toLowerCase());
    if (pr) out.priority = pr;
  }
  if (out.increment && out.increment < incrementOf(today)) out.problems.push(`${out.increment} is over`);
  return out;
}

export interface EarlyRequest {
  iid: number;
  title: string;
  webUrl: string;
  author: string;
  created: string;
  form: EarlyForm;
  /** The people it would book: those named, else each named domain's SME */
  people: string[];
  answer?: RequestAnswer;
}

/** Open issues labelled capacity-request in the follow-ups project, as requests; earliest quarter first, unknown last. */
export function earlyRequests(
  issues: { iid: number; title: string; web_url: string; state: string; labels: string[]; description: string | null; author: { username: string }; created_at: string }[],
  topics: { id: string; name: string; sme?: string }[],
  today: string,
): EarlyRequest[] {
  return issues
    .filter((i) => i.state === 'opened' && isCapacityRequest(i))
    .map((i) => {
      const form = parseEarlyForm(i.description ?? '', topics, today);
      const smes = form.domains.map((d) => topics.find((t) => t.id === d)?.sme).filter((u): u is string => !!u);
      return {
        iid: i.iid,
        title: i.title,
        webUrl: i.web_url,
        author: i.author.username,
        created: i.created_at.slice(0, 10),
        form,
        people: [...new Set(form.users.length ? form.users : smes)],
        answer: requestAnswer(i.labels),
      };
    })
    .sort((a, b) => (a.form.increment ?? '99Q9').localeCompare(b.form.increment ?? '99Q9') || a.iid - b.iid);
}

/** A person's load in the early request's quarter now, and if it were accepted (its days split between its people). */
export function earlyImpact(cfg: CapacityConfig, r: EarlyRequest, all: PlanIssue[]) {
  const inc = r.form.increment;
  return r.people.map((u) => {
    const tracked = cfg.people.some((p) => p.username === u);
    if (!inc || !tracked) return { username: u, tracked, days: 0, pct: 0, after: 0 };
    const l = personLoad(cfg, u, inc, all);
    const days = (r.form.days ?? 0) / r.people.length;
    return { username: u, tracked, days, pct: l.pct, after: l.available > 0 ? Math.round(((l.booked + days) / l.available) * 100) : 0 };
  });
}

/** Prefilled answer for an early request; a decline needs a reason after the colon. */
export function earlyAnswerText(a: RequestAnswer, r: EarlyRequest): string {
  const who = r.people.map((u) => `@${u}`).join(' and ') || 'someone from the architecture team';
  const inc = r.form.increment ?? 'that quarter';
  if (a === 'accepted') return `Accepted: ${who} can support you in ${inc}. Please assign them on your issue under your ${inc} epic when you plan it; then we close this request.`;
  if (a === 'planning') return `We'll look at this at the next Quarter Planning and come back to you.`;
  return `The architecture team can't take this on in ${inc}: `;
}

// ---------- the request page (v0.25): one form for every capacity request ----------

/** What a team fills in on the request page. */
export interface RequestInput {
  title: string;
  team: string;
  increment: Increment;
  days: number;
  /** Domain names (as topics.yml spells them) */
  domains: string[];
  /** Usernames, without @. The page no longer asks for people (v0.25.3: expertise only); kept for callers that still name someone. */
  users?: string[];
  link?: string;
  neededBy?: string;
  priority?: RequestPriority;
  details: string;
}

/** What is still missing before the request can be sent (empty = ready). */
export function requestInputProblems(r: RequestInput): string[] {
  const out: string[] = [];
  if (!r.title.trim()) out.push('what you need');
  if (!r.team.trim()) out.push('your team');
  if (!isIncrement(r.increment)) out.push('the quarter');
  if (!(r.days > 0)) out.push('roughly how many days');
  if (!r.domains.length) out.push('at least one expertise');
  if (r.neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(r.neededBy)) out.push('a date like 2027-02-15 for "needed by"');
  return out;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The issue description the request page writes: the marker, the lines Arch reads (`parseEarlyForm`), then the details. */
export function requestDescription(r: RequestInput): string {
  const who = [...r.domains.map(oneLine), ...(r.users ?? []).map((u) => '@' + u.replace(/^@/, ''))].join(', ');
  // A list with bold names, so GitLab shows one field per line (plain lines would run together into one paragraph).
  const field = (name: string, value: string | number) => `- **${name}:** ${value}`;
  const lines = [
    REQUEST_FORM_MARKER,
    field('Team', oneLine(r.team)),
    field('Quarter', r.increment),
    field('Days', r.days > 0 ? r.days : ''),
    field('Who', who),
    ...(r.link?.trim() ? [field('Link', oneLine(r.link))] : []),
    ...(r.neededBy ? [field('Needed by', r.neededBy)] : []),
    ...(r.priority ? [field('Priority', r.priority)] : []),
    '',
    '## What you need',
    '',
    r.details.trim() || '_No details given._',
    '',
  ];
  return lines.join('\n');
}

/** The quarters a team can ask for: this one and the next four. */
export function requestQuarters(today: string): Increment[] {
  return [0, 1, 2, 3, 4].map((n) => shiftIncrement(incrementOf(today), n));
}

/** The architecture team's latest answer on a request, as the team sees it on the request page. */
export interface RequestReply {
  answer?: RequestAnswer;
  closed: boolean;
  /** The answer's comment, without its marker and quick actions */
  message?: string;
  by?: string;
  byName?: string;
  at?: string;
}

export function requestReply(
  i: { labels: string[]; state: string },
  notes: { body: string; created_at: string; author: { username: string; name?: string }; system?: boolean }[],
): RequestReply {
  const answered = notes
    .filter((n) => !n.system && /^<!-- arch:request=\w+ -->/.test(n.body))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .pop();
  const out: RequestReply = { answer: requestAnswer(i.labels), closed: i.state !== 'opened' };
  if (answered) {
    out.message = answered.body
      .replace(/^<!-- arch:request=\w+ -->\n?/, '')
      .split('\n')
      .filter((l) => !/^\/(un)?assign\b/.test(l.trim()))
      .join('\n')
      .trim();
    out.by = answered.author.username;
    if (answered.author.name) out.byName = answered.author.name;
    out.at = answered.created_at.slice(0, 10);
  }
  return out;
}

/** Where a request stands, for the team: answered (one of the three), closed without an answer, or waiting. */
export type ReplyState = RequestAnswer | 'closed' | 'waiting';

export function replyState(r: RequestReply): ReplyState {
  if (r.answer) return r.answer;
  return r.closed ? 'closed' : 'waiting';
}

export const REPLY_STATE_LABEL: Record<ReplyState, string> = {
  waiting: 'Waiting for an answer',
  accepted: 'Accepted',
  planning: 'At Quarter Planning',
  declined: 'Declined',
  closed: 'Closed',
};

/**
 * The request page's one read (GraphQL): the requests labelled `capacity-request`, and the ones the signed-in person
 * wrote (the label may be missing for a Guest), each with its comments.
 */
export const REQUESTS_QUERY = `query ArchCapacityRequests($project: ID!, $me: String!) {
  project(fullPath: $project) {
    labelled: issues(labelName: ["${EARLY_REQUEST_LABEL}"], sort: CREATED_DESC, first: 100) { nodes { ...ArchRequest } }
    mine: issues(authorUsername: $me, sort: CREATED_DESC, first: 100) { nodes { ...ArchRequest } }
  }
}
fragment ArchRequest on Issue {
  iid
  title
  webUrl
  state
  createdAt
  description
  author { username name }
  labels { nodes { title } }
  notes(first: 50) { nodes { body system createdAt author { username name } } }
}`;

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
  id
  iid
  title
  webUrl
  widgets {
    ... on WorkItemWidgetLabels { labels { nodes { title } } }
    ... on WorkItemWidgetHealthStatus { healthStatus }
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
  id?: string;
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
    healthStatus?: string | null;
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
      ...(e.id ? { gid: e.id } : {}),
      iid: Number(e.iid),
      title: e.title,
      webUrl: e.webUrl,
      group,
      increment: incrementFromLabels(epicLabels) ?? inc,
      team,
    };
    const h = widget(e, 'healthStatus');
    if (h === 'onTrack' || h === 'needsAttention' || h === 'atRisk') epic.health = h;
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
