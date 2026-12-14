// Decentral and cross-cutting topics: who drives them (SME), which teams they concern, who the contact in each team is.
// Configured in topics.yml in the standards repository (changes go through a merge request), read-only in Arch.
import { parse } from 'yaml';
import { checkLabel, parseBaseline, type Baseline, type Tech } from './components';
import { addDays } from './dates';
import { normalizeGroupPath, parseCapacity, type CapacityConfig } from './capacity';
import { getMarker, isOverdue, setMarker, type Item } from './model';

export type TopicKind = 'decentral' | 'cross-cutting';

export interface Topic {
  /** Short id used in labels: topic::<id> (lead) and topic:<id> (related) */
  id: string;
  name: string;
  kind: TopicKind;
  /** GitLab username of the subject-matter expert who drives the topic */
  sme?: string;
  deputy?: string;
  /** Standards categories (folder keys) that belong to this topic */
  categories: string[];
  /** Title of the topic's recurring meeting, e.g. "Java round"; meetings whose title starts with it are its rounds */
  round?: string;
  /** Days between rounds, used to suggest the next one */
  every?: number;
  description?: string;
  /** Supported versions (Component updates): Java, Spring Boot, Tomcat */
  baseline?: Baseline;
  /** Standard that explains the baseline, by id */
  standard?: string;
}

export interface Team {
  name: string;
  /** Full path of the team's GitLab group; its projects are the team's components */
  group?: string;
  /** Topic id → GitLab username of the team's contact for that topic */
  contacts: Record<string, string>;
  /** Who may ask the architecture team for capacity for this team on the request page (v0.25.1); absent = anyone */
  requesters?: string[];
}

export interface TopicsConfig {
  topics: Topic[];
  teams: Team[];
  /** The `capacity:` block (v0.19): who the capacity planner tracks; absent = no Planning screens */
  capacity?: CapacityConfig;
  /** Set when the file is missing or can't be read; the problems found while reading it */
  missing?: boolean;
  problems: string[];
  /** Web links to the file, for "edit through a merge request" */
  webUrl?: string;
  editUrl?: string;
}

export const EMPTY_TOPICS: TopicsConfig = { topics: [], teams: [], problems: [] };

export const TOPICS_TEMPLATE = `# Topics, their SMEs and each team's contacts. Read by Arch; change it through a merge request.
topics:
  - id: java                 # used in labels: topic::java (lead), topic:java (related)
    name: Java
    kind: decentral          # or cross-cutting
    sme: lukas.brunner       # GitLab username
    deputy: priya.nair
    categories: [java]       # standards categories that belong to the topic
    round: Java round        # meetings whose title starts with this are the topic's rounds
    every: 14                # days between rounds
  - id: vulnerabilities
    name: Vulnerabilities
    kind: cross-cutting
    sme: daniel.frei
    categories: [security]

teams:
  - name: Payments
    group: platform/crew-payments   # the team's GitLab group: its projects are the team's components
    contacts:
      java: priya.nair
      vulnerabilities: priya.nair
    requesters: [priya.nair, jonas.weber]   # who may ask for capacity on the request page (optional)

# Optional: the capacity planner (Planning in the sidebar). Who is tracked, their days per increment and the
# share kept back for routine work. Work is read from epics labelled Increment::YYQn in each team's group.
capacity:
  group: architecture/team   # your own group: its epics are your initiatives
  reserve: 30%               # team default
  people:
    - { user: lukas.brunner, days: 60 }
    - { user: priya.nair, days: 60, reserve: 40% }
`;

const ID = /^[a-z0-9][a-z0-9-]*$/;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const user = (v: unknown) => str(v).replace(/^@/, '');

/** Reads topics.yml. Never throws: what can't be used is reported in `problems`. */
export function parseTopicsYaml(text: string): TopicsConfig {
  const problems: string[] = [];
  let doc: unknown;
  try {
    // Failsafe schema: every value is a string, so versions such as 3.10 aren't read as the number 3.1.
    doc = parse(text, { schema: 'failsafe' });
  } catch (e) {
    return { ...EMPTY_TOPICS, problems: [`topics.yml is not valid YAML: ${(e as Error).message.split('\n')[0]}`] };
  }
  const root = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>;
  const topics: Topic[] = [];
  for (const [n, raw] of (Array.isArray(root.topics) ? root.topics : []).entries()) {
    const t = (raw ?? {}) as Record<string, unknown>;
    const id = str(t.id).toLowerCase();
    if (!ID.test(id)) {
      problems.push(`Topic ${n + 1}: "id" must be lower-case letters, digits and dashes`);
      continue;
    }
    if (topics.some((x) => x.id === id)) {
      problems.push(`Topic "${id}" is listed twice`);
      continue;
    }
    const kind = str(t.kind) === 'cross-cutting' ? 'cross-cutting' : 'decentral';
    if (t.kind !== undefined && !['decentral', 'cross-cutting'].includes(str(t.kind))) problems.push(`Topic "${id}": kind must be decentral or cross-cutting`);
    const cats = Array.isArray(t.categories) ? t.categories.map(str).filter(Boolean) : str(t.categories) ? [str(t.categories)] : [];
    const every = Number(t.every);
    topics.push({
      id,
      name: str(t.name) || id,
      kind,
      sme: user(t.sme) || undefined,
      deputy: user(t.deputy) || undefined,
      categories: cats,
      round: str(t.round) || undefined,
      every: Number.isFinite(every) && every > 0 ? every : undefined,
      description: str(t.description) || undefined,
      baseline: parseBaseline(t.baseline, id, problems),
      standard: str(t.standard) || undefined,
    });
  }
  const teams: Team[] = [];
  for (const [n, raw] of (Array.isArray(root.teams) ? root.teams : []).entries()) {
    const t = (raw ?? {}) as Record<string, unknown>;
    const name = str(t.name);
    if (!name) {
      problems.push(`Team ${n + 1} has no name`);
      continue;
    }
    const contacts: Record<string, string> = {};
    const c = (t.contacts && typeof t.contacts === 'object' ? t.contacts : {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(c)) {
      if (!topics.some((x) => x.id === k)) problems.push(`Team ${name}: contact for unknown topic "${k}"`);
      else if (user(v)) contacts[k] = user(v);
    }
    const req = (Array.isArray(t.requesters) ? t.requesters : str(t.requesters) ? str(t.requesters).split(/[\s,]+/) : []).map(user).filter(Boolean);
    if (t.requesters !== undefined && !req.length) problems.push(`Team ${name}: "requesters" lists nobody`);
    teams.push({ name, group: normalizeGroupPath(str(t.group)) || undefined, contacts, ...(req.length ? { requesters: [...new Set(req)] } : {}) });
  }
  if (!topics.length) problems.push('topics.yml lists no topics');
  const capacity = parseCapacity(root.capacity, problems);
  return { topics, teams, problems, ...(capacity ? { capacity } : {}) };
}

// ---------- who may ask for capacity (v0.25.1) ----------

/** Whether topics.yml says who may ask for capacity (any team has `requesters`); without it anyone may, for any team. */
export function requestersConfigured(cfg: Pick<TopicsConfig, 'teams'>): boolean {
  return cfg.teams.some((t) => t.requesters?.length);
}

/**
 * The teams a person may ask for: every team for the architecture team (the capacity block's people) or when no team
 * names requesters; otherwise the teams that list them.
 */
export function requestTeams(cfg: Pick<TopicsConfig, 'teams' | 'capacity'>, username: string): string[] {
  const u = username.toLowerCase();
  if (!requestersConfigured(cfg) || cfg.capacity?.people.some((p) => p.username.toLowerCase() === u)) return cfg.teams.map((t) => t.name);
  return cfg.teams.filter((t) => t.requesters?.some((r) => r.toLowerCase() === u)).map((t) => t.name);
}

/** Why a request's author may not ask for its team, for the person answering; undefined when they may. */
export function requesterProblem(cfg: Pick<TopicsConfig, 'teams' | 'capacity'>, author: string, team: string | undefined): string | undefined {
  if (!team || !requestersConfigured(cfg)) return undefined;
  const t = cfg.teams.find((x) => x.name.toLowerCase() === team.toLowerCase());
  if (!t) return `"${team}" isn't a team in topics.yml`;
  if (requestTeams(cfg, author).some((n) => n.toLowerCase() === team.toLowerCase())) return undefined;
  return `@${author} isn't one of ${t.name}'s requesters`;
}

/** Everyone topics.yml names (SMEs, deputies, team contacts, requesters), each once, in order of appearance. */
export function topicsPeople(cfg: Pick<TopicsConfig, 'topics' | 'teams'> & { capacity?: CapacityConfig }): string[] {
  const out = new Set<string>();
  for (const p of cfg.capacity?.people ?? []) out.add(p.username);
  for (const t of cfg.topics) for (const u of [t.sme, t.deputy]) if (u) out.add(u);
  for (const t of cfg.teams) for (const u of [...Object.values(t.contacts), ...(t.requesters ?? [])]) if (u) out.add(u);
  return [...out];
}

// ---------- topics on items: labels ----------

export const leadLabel = (id: string) => `topic::${id}`;
export const relatedLabel = (id: string) => `topic:${id}`;

/** The lead topic and the related topics of an item, from its labels. */
export function itemTopics(labels: string[]): { lead?: string; related: string[] } {
  let lead: string | undefined;
  const related: string[] = [];
  for (const l of labels) {
    const m = l.match(/^topic(::?)([a-z0-9-]+)$/);
    if (!m) continue;
    if (m[1] === '::') lead = m[2];
    else related.push(m[2]);
  }
  return { lead, related: related.filter((r) => r !== lead) };
}

/** Labels with the topic labels replaced. */
export function withTopics(labels: string[], lead: string | undefined, related: string[]): string[] {
  const rest = labels.filter((l) => !/^topic::?[a-z0-9-]+$/.test(l));
  return [...rest, ...(lead ? [leadLabel(lead)] : []), ...related.filter((r) => r !== lead).map(relatedLabel)];
}

export function topicLabels(lead: string | undefined, related: string[]): string[] {
  return withTopics([], lead, related);
}

export const hasTopic = (it: Item, id: string) => it.labels.includes(leadLabel(id)) || it.labels.includes(relatedLabel(id));

// ---------- campaigns ----------

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

/** A team's issue in a campaign: fixed (closed), not affected (closed with that outcome), or open. */
export type TeamIssueState = 'fixed' | 'not-affected' | 'late' | 'open';

export function teamIssueState(it: Item, today: string): TeamIssueState {
  if (!it.open) return it.campaign?.outcome === 'not-affected' ? 'not-affected' : 'fixed';
  return isOverdue(it, today) ? 'late' : 'open';
}

export interface CampaignView {
  campaign: Item;
  issues: Item[];
  fixed: number;
  late: number;
  notAffected: number;
  open: number;
  /** Teams that still have to do something */
  affected: number;
}

export function campaignView(campaign: Item, items: Item[], today: string): CampaignView {
  const issues = items
    .filter((i) => i.campaign?.iid === campaign.iid)
    .sort((a, b) => a.campaign!.team.localeCompare(b.campaign!.team));
  const states = issues.map((i) => teamIssueState(i, today));
  const n = (s: TeamIssueState) => states.filter((x) => x === s).length;
  return { campaign, issues, fixed: n('fixed'), late: n('late'), notAffected: n('not-affected'), open: n('open'), affected: issues.length - n('not-affected') };
}

export function severityOf(it: Item): Severity | undefined {
  const s = getMarker(it.description, 'severity');
  return SEVERITIES.includes(s as Severity) ? (s as Severity) : undefined;
}

export function linkOf(it: Item): string | undefined {
  const s = getMarker(it.description, 'link');
  return s ? decodeURIComponent(s) : undefined;
}

// ---------- teams and topics ----------

/** The person a team issue goes to: the team's contact for the lead topic, else for a related topic. */
export function contactFor(team: Team, lead: string | undefined, related: string[]): string | undefined {
  for (const t of [lead, ...related]) if (t && team.contacts[t]) return team.contacts[t];
  return undefined;
}

/** Topics the user drives: SME or deputy. */
export function myTopics(cfg: TopicsConfig, me: string): Topic[] {
  return cfg.topics.filter((t) => t.sme === me || t.deputy === me);
}

/**
 * What a team still owes a topic: its open adoption issues for standards in the topic's categories, and its open
 * campaign issues where the topic is lead or related. `stdCategory` maps a standard id to its category.
 */
export function owed(items: Item[], team: string, topic: Topic, stdCategory: Map<string, string>): Item[] {
  return items.filter(
    (i) =>
      i.open &&
      ((i.adoption?.team === team && topic.categories.includes(stdCategory.get(i.adoption.std) ?? '')) ||
        (i.campaign?.team === team && hasTopic(i, topic.id))),
  );
}

export type CellState = 'none' | 'clear' | 'open' | 'late';

/** One cell of the team × topic matrix. "none": the topic doesn't concern the team (no contact, nothing owed). */
export function matrixCell(items: Item[], team: Team, topic: Topic, stdCategory: Map<string, string>, today: string) {
  const list = owed(items, team.name, topic, stdCategory);
  const late = list.filter((i) => isOverdue(i, today)).length;
  const state: CellState = list.length ? (late ? 'late' : 'open') : team.contacts[topic.id] ? 'clear' : 'none';
  return { items: list, late, state };
}

/** Adoption issues count for a topic through the standard's category. */
export const owesTopic = (i: Item, topic: Topic, stdCategory: Map<string, string>) =>
  Boolean(i.adoption && topic.categories.includes(stdCategory.get(i.adoption.std) ?? ''));

/** Open, overdue items of a topic (with its label, or adoption issues of its standards), campaigns themselves left out. */
export function topicOverdue(items: Item[], topic: Topic, stdCategory: Map<string, string>, today: string): number {
  return items.filter((i) => i.open && i.kind !== 'campaign' && isOverdue(i, today) && (hasTopic(i, topic.id) || owesTopic(i, topic, stdCategory))).length;
}

/** Teams with at least one late cell in the team × topic matrix. */
export function teamsLate(items: Item[], cfg: TopicsConfig, stdCategory: Map<string, string>, today: string): number {
  return cfg.teams.filter((t) => cfg.topics.some((tp) => matrixCell(items, t, tp, stdCategory, today).state === 'late')).length;
}

/** Meetings of a topic's round series, newest first. */
export function roundsOf(items: Item[], topic: Topic): Item[] {
  if (!topic.round) return [];
  const prefix = topic.round.toLowerCase();
  return items
    .filter((i) => i.kind === 'meeting' && i.title.toLowerCase().startsWith(prefix))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The topic a meeting title belongs to, when it's one of the topics' rounds. */
export function topicOfMeeting(cfg: TopicsConfig, title: string): Topic | undefined {
  const t = title.toLowerCase().trim();
  return cfg.topics.find((x) => x.round && t.startsWith(x.round.toLowerCase()));
}

/** Date of the meeting from its title "Name (YYYY-MM-DD)", else its creation day. */
export function meetingDate(m: Item): string {
  return m.title.match(/\((\d{4}-\d{2}-\d{2})\)\s*$/)?.[1] ?? m.createdAt.slice(0, 10);
}

/** Suggested next round: the last one plus the topic's interval, not before today. */
export function nextRound(topic: Topic, rounds: Item[], today: string): string | undefined {
  if (!topic.every || !rounds.length) return undefined;
  let d = addDays(meetingDate(rounds[0]), topic.every);
  while (d < today) d = addDays(d, topic.every);
  return d;
}

/** Campaign issue description: the shared text plus markers. */
export function campaignDescription(o: { text: string; severity?: Severity; link?: string }): string {
  const lines = [o.link ? `**Reference:** ${o.link}` : '', o.text.trim()].filter(Boolean);
  let d = lines.join('\n\n');
  if (o.severity) d = setMarker(d, 'severity', o.severity);
  if (o.link) d = setMarker(d, 'link', encodeURIComponent(o.link));
  return d;
}

/** One team's issue: the shared text, the team's components as a checklist, how to answer, and markers. */
export function teamIssueDescription(o: {
  campaignIid: number;
  text: string;
  team: string;
  contact?: string;
  due?: string;
  components: string[];
  link?: string;
  /** Update campaigns: the target, and the components' project paths (kept in a marker for the check) */
  check?: { tech: Tech; minimum: string };
  paths?: string[];
}): string {
  const lines = [
    `**Campaign:** #${o.campaignIid} · **Team:** ${o.team}${o.contact ? ` · **Responsible:** @${o.contact}` : ''}${o.due ? ` · **Due:** ${o.due}` : ''}`,
    o.link ? `**Reference:** ${o.link}` : '',
    o.text.trim(),
    o.components.length ? `### Your components\n\n${o.components.map((c) => `- [ ] ${c}`).join('\n')}` : '',
    o.check
      ? `Arch reads the build file (pom.xml or build.gradle) on each component's default branch and closes this issue when all of them are on **${checkLabel(o.check)}**; it reopens it while one isn't. If a component can't make the deadline, ask for an exception in a comment, with a date.`
      : 'Close this issue when it is done. If it does not concern your team, say why in a comment; the campaign lead marks it **Not affected**.',
  ].filter(Boolean);
  let d = lines.join('\n\n');
  if (o.paths?.length) d = setMarker(d, 'components', encodeURIComponent(o.paths.join(',')));
  d = setMarker(d, 'campaign', String(o.campaignIid));
  d = setMarker(d, 'team', encodeURIComponent(o.team));
  return d;
}
