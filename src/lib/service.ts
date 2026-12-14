import { joinMarkers, splitMarkers, toggleTask } from './markers';
import { GitLab, GitLabError, type GlIssue, type GlProject, type GlUser } from './gitlab';
import { updateNote, type Draft, type UpdateDraft } from './parser';
import type { Crew, Settings } from './settings';
import { addToMeetingDescription, LABELS, LABEL_DEFS, labelDef, setMarker, toItem, type Item } from './model';
import { addDays, pushedDue, todayIso } from './dates';
import { StandardsService } from './standardsService';
import { handoverNote, moveEpicNote, planPath, planYaml, type PlanSnapshot } from './quarter';
import { ABSENCES_PATH, absencesYaml, parseAbsencesYaml, type Absence } from './absences';
import {
  checkLabel,
  formatExceptions,
  meets,
  parseGradle,
  parsePom,
  TECH_LABEL,
  type Component,
  type ComponentScan,
  type Tech,
} from './components';
import {
  answerNote,
  EARLY_REQUEST_LABEL,
  EARLY_TEMPLATE,
  EARLY_TEMPLATE_PATH,
  type EarlyRequest,
  epicsQuery,
  overviewSlug,
  planIssuesFromEpics,
  REQUEST_LABELS,
  REQUEST_MARKER,
  type CapacityRequest,
  type GqlEpicPage,
  type Increment,
  type PlanEpic,
  type PlanIssue,
  type RequestAnswer,
  INCREMENT_LABEL,
} from './capacity';
import {
  EMPTY_TOPICS,
  campaignDescription,
  parseTopicsYaml,
  teamIssueDescription,
  topicsPeople,
  itemTopics,
  topicLabels,
  withTopics,
  type Severity,
  type Team,
  type TopicsConfig,
} from './topics';

/** Topics given to an item: the lead topic and related ones. */
export interface TopicChoice {
  lead?: string;
  related: string[];
}

export interface CampaignInput {
  title: string;
  severity?: Severity;
  due: string;
  link?: string;
  topics: TopicChoice;
  /** GitLab username of the person who leads the campaign */
  leadPerson: string;
  /** Markdown copied into every team's issue */
  text: string;
  /** Per team: its contact, and for an update campaign the components (project paths) it has to update */
  teams: { team: Team; contact?: string; components?: string[] }[];
  meetingIid?: number;
  /** Update campaigns: what the code has to meet, checked against the components' build files */
  check?: { tech: Tech; minimum: string };
}

const COMPONENTS_KEY = 'arch.components.v1';

/** The capacity plan read for some increments (v0.19). */
export interface PlanLoad {
  increments: Increment[];
  issues: PlanIssue[];
  /** Groups that couldn't be read, with GitLab's message */
  problems: string[];
  loadedAt: number;
}

/** A project by its full path, with a message that says which setting is wrong when GitLab doesn't find it. */
export async function findProject(gl: GitLab, path: string, setting: string) {
  if (!path.trim()) throw new Error(`${setting} is empty: give its full path, e.g. my-group/follow-ups.`);
  try {
    return await gl.project(path.trim());
  } catch (e) {
    if (e instanceof GitLabError && e.status === 404) {
      throw new Error(
        `${setting} "${path}" wasn't found on ${gl.baseUrl}. Use its full path as in its URL (group/project, e.g. my-group/follow-ups), and check that your token's user can open it.`,
      );
    }
    throw e;
  }
}

/** Runs `work` over `list`, at most `n` at a time. */
async function pool<T>(list: T[], n: number, work: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (next < list.length) await work(list[next++]);
    }),
  );
}

export interface MeetingInput {
  title: string;
  date: string;
  attendees: string;
  notes: string;
}

export class Service {
  me!: GlUser;
  project!: GlProject;
  missingLabels: string[] = [];

  /** Standards: documents, wiki mirror and adoption cycles */
  std: StandardsService;
  /** Topics, SMEs, teams and contacts from topics.yml */
  topics: TopicsConfig = EMPTY_TOPICS;
  /** The last reading of the teams' components (kept in the browser between visits) */
  components: ComponentScan | null = null;

  constructor(public gl: GitLab, public settings: Settings) {
    this.std = new StandardsService(gl, settings, () => this.me, () => this.project.id, () => this.crews());
  }

  async init() {
    const [me, project] = await Promise.all([
      this.gl.currentUser(),
      findProject(this.gl, this.settings.followupsProject, 'Follow-ups project'),
      this.loadTopics(),
    ]);
    this.me = me;
    this.project = project;
    const existing = new Set((await this.gl.labels(project.id)).map((l) => l.name));
    this.knownLabels = existing;
    this.missingLabels = LABEL_DEFS.filter((l) => !existing.has(l.name)).map((l) => l.name);
  }

  /** Labels the follow-ups project has (read at start, then added to). */
  private knownLabels = new Set<string>();

  /**
   * Creates the domain and severity labels an issue is about to get, with Arch's colours (L26), so GitLab doesn't
   * make them with its default blue. Labels that exist keep their colour. Never fails the change itself.
   */
  private async labelsReady(labels: string[]) {
    for (const name of labels) {
      if (this.knownLabels.has(name)) continue;
      const def = labelDef(name);
      if (!def || name.startsWith('fu::')) continue;
      try {
        await this.gl.createLabel(this.project.id, def.name, def.color, def.description);
      } catch {
        /* it exists already (made elsewhere), or no permission: GitLab still adds the label to the issue */
      }
      this.knownLabels.add(name);
    }
  }

  /** Reads topics.yml from the standards repository. Never throws: problems end up in `topics.problems`. */
  /**
   * The people to offer in username fields: the follow-ups project's members, and everyone topics.yml names (looked up
   * by username, so their names show; one GitLab doesn't know is left out). Never throws.
   */
  async loadPeople(): Promise<GlUser[]> {
    const members = await this.gl.allProjectMembers(this.project.id).catch(() => [] as GlUser[]);
    const known = new Set(members.map((m) => m.username.toLowerCase()));
    const others = topicsPeople(this.topics).filter((u) => !known.has(u.toLowerCase()));
    const found = await Promise.all(others.map((u) => this.gl.userByUsername(u).catch(() => null)));
    return [...members, ...found.filter((u): u is GlUser => !!u)];
  }

  async loadTopics(): Promise<TopicsConfig> {
    const s = this.settings;
    const file = s.topicsFile || 'topics.yml';
    if (!s.standardsProject) return (this.topics = { ...EMPTY_TOPICS, missing: true });
    try {
      const p = await this.gl.project(s.standardsProject);
      const urls = { webUrl: `${p.web_url}/-/blob/${p.default_branch}/${file}`, editUrl: `${p.web_url}/-/edit/${p.default_branch}/${file}` };
      try {
        this.topics = { ...parseTopicsYaml(await this.gl.rawFile(p.id, file, p.default_branch)), ...urls };
      } catch (e) {
        if (!(e instanceof GitLabError && e.status === 404)) throw e;
        const create = `${p.web_url}/-/new/${p.default_branch}?file_name=${encodeURIComponent(file)}`;
        this.topics = { ...EMPTY_TOPICS, missing: true, webUrl: create, editUrl: create };
      }
    } catch (e) {
      this.topics = { ...EMPTY_TOPICS, problems: [`Couldn't read ${file}: ${(e as Error).message}`] };
    }
    return this.topics;
  }

  /**
   * Teams that adopt standards and take part in campaigns: from topics.yml when it lists teams, else from Settings.
   * For a standards category, the team's contact for the topic that owns the category is the usual responsible person.
   */
  // ---------- capacity plan (v0.19): GraphQL, one request per group ----------

  /** Increment → its issues, read once per reload (↻ clears it). */
  private planCache = new Map<Increment, { issues: PlanIssue[]; problems: string[] }>();
  /** Open early capacity requests in the follow-ups project, kept from loadItems (no extra request; v0.22) */
  earlyIssues: GlIssue[] = [];
  private templateKnown?: boolean;

  clearPlan() {
    this.planCache.clear();
  }

  /** The groups whose epics count: the architecture team's own (team null) and every team's group in topics.yml. */
  planGroups(): { path: string; team: string | null }[] {
    const cap = this.topics.capacity;
    const out: { path: string; team: string | null }[] = [];
    if (cap?.group) out.push({ path: cap.group, team: null });
    for (const t of this.topics.teams) if (t.group && !out.some((g) => g.path === t.group)) out.push({ path: t.group, team: t.name });
    return out;
  }

  /**
   * Epics labelled with one of `incs` in every plan group, and their child issues. Each group is one GraphQL request
   * for all the increments (aliased fields), four groups at a time; increments already read are not read again.
   * If GitLab finds the combined query too complex, the group is read one increment per request.
   */
  async loadPlan(incs: Increment[], force = false): Promise<PlanLoad> {
    if (force) this.planCache.clear();
    const absences = this.loadAbsences(force);
    const todo = incs.filter((i) => !this.planCache.has(i));
    if (todo.length) {
      const got = new Map<Increment, { issues: PlanIssue[]; problems: string[] }>(todo.map((i) => [i, { issues: [], problems: [] }]));
      await pool(this.planGroups(), 4, async (g) => {
        try {
          await this.readGroupPlan(g.path, g.team, todo, got);
        } catch (e) {
          const msg = (e as Error).message;
          if (todo.length > 1 && /complex/i.test(msg)) {
            for (const inc of todo) {
              try {
                await this.readGroupPlan(g.path, g.team, [inc], got);
              } catch (e2) {
                got.get(inc)!.problems.push(`${g.path}: ${(e2 as Error).message}`);
              }
            }
          } else for (const inc of todo) got.get(inc)!.problems.push(`${g.path}: ${msg}`);
        }
      });
      for (const [inc, v] of got) this.planCache.set(inc, v);
    }
    const issues: PlanIssue[] = [];
    const problems = new Set<string>();
    const seen = new Set<string>();
    for (const inc of incs) {
      const v = this.planCache.get(inc)!;
      for (const i of v.issues) {
        // An issue under two epics of the same increment counts once.
        const k = `${inc}|${i.key}`;
        if (seen.has(k)) continue;
        seen.add(k);
        issues.push(i);
      }
      v.problems.forEach((p) => problems.add(p));
    }
    (await absences).problems.forEach((p) => problems.add(p));
    return { increments: incs, issues, problems: [...problems], loadedAt: Date.now() };
  }

  /** Absences from `plans/absences.yml` (v0.24), read once (again with `force`) and set on the capacity config. */
  absences: Absence[] = [];
  private absencesRead?: Promise<{ problems: string[] }>;

  loadAbsences(force = false): Promise<{ problems: string[] }> {
    if (this.absencesRead && !force) return this.absencesRead;
    this.absencesRead = (async () => {
      let text: string | null = null;
      try {
        text = await this.gl.rawFile(this.project.id, ABSENCES_PATH, this.project.default_branch);
      } catch (e) {
        if (!(e instanceof GitLabError && e.status === 404)) {
          this.absencesRead = undefined;
          return { problems: [`Couldn't read ${ABSENCES_PATH}: ${(e as Error).message}`] };
        }
      }
      const got = text === null ? { absences: [], problems: [] } : parseAbsencesYaml(text);
      this.absences = got.absences;
      if (this.topics.capacity) this.topics.capacity.absences = got.absences;
      return { problems: got.problems };
    })();
    return this.absencesRead;
  }

  /**
   * Saves the absences to `plans/absences.yml` in the follow-ups project: a commit on the default branch, or, when
   * that branch is protected, a merge request (branch `arch/absences`, updated while it is open). They count at once
   * after a direct commit; after a merge request, once it is merged.
   */
  async saveAbsences(list: Absence[], today: string): Promise<{ mr?: string }> {
    const pid = this.project.id;
    const main = this.project.default_branch;
    const content = absencesYaml(list, today);
    const exists = async (ref: string) => {
      try {
        await this.gl.rawFile(pid, ABSENCES_PATH, ref);
        return true;
      } catch (e) {
        if (e instanceof GitLabError && e.status === 404) return false;
        throw e;
      }
    };
    const action = async (ref: string) => ({ action: (await exists(ref)) ? ('update' as const) : ('create' as const), file_path: ABSENCES_PATH, content });
    const message = `Absences imported (Arch, ${list.length} absence${list.length === 1 ? '' : 's'})`;
    try {
      await this.gl.commit(pid, { branch: main, commit_message: message, actions: [await action(main)] });
      this.absences = list;
      if (this.topics.capacity) this.topics.capacity.absences = list;
      this.absencesRead = Promise.resolve({ problems: [] });
      return {};
    } catch (e) {
      if (!(e instanceof GitLabError && (e.status === 403 || e.status === 400))) throw e;
    }
    const branch = 'arch/absences';
    const open = (await this.gl.mergeRequests(pid)).find((m) => m.source_branch === branch);
    await this.gl.commit(pid, { branch, ...(open ? {} : { start_branch: main }), commit_message: message, actions: [await action(open ? branch : main)] });
    if (open) return { mr: open.web_url };
    const mr = await this.gl.createMergeRequest(pid, {
      source_branch: branch,
      target_branch: main,
      title: 'Absences of the architecture team',
      description: `Absences imported in Arch from the HR export (${list.length}). Written by Arch to ${ABSENCES_PATH}; the capacity planner counts them once this is merged.`,
      remove_source_branch: true,
    });
    return { mr: mr.web_url };
  }

  private async readGroupPlan(path: string, team: string | null, incs: Increment[], got: Map<Increment, { issues: PlanIssue[]; problems: string[] }>) {
    type Res = { currentUser?: { username: string } | null; group: Record<string, GqlEpicPage> | null };
    const { data, errors } = await this.gl.graphql<Res>(epicsQuery(incs), { group: path });
    if (!data.group) throw new Error(errors?.join('; ') || (await this.whyNoGroup(path, !!data.currentUser)));
    for (const [n, inc] of incs.entries()) {
      let page: GqlEpicPage | undefined = data.group[`i${n}`];
      for (let guard = 0; page && guard < 20; guard++) {
        got.get(inc)!.issues.push(...planIssuesFromEpics(page.nodes, path, team, inc));
        if (!page.pageInfo.hasNextPage) break;
        const next: { data: Res } = await this.gl.graphql<Res>(epicsQuery([inc], true), { group: path, after: page.pageInfo.endCursor });
        page = next.data.group?.i0;
      }
    }
    if (errors?.length) for (const inc of incs) got.get(inc)!.problems.push(`${path}: ${errors.join('; ')}`);
  }

  /**
   * Writes the capacity overview to the wiki of the team's own group (`capacity.group`; group wikis need Premium),
   * page `capacity/<scope>`: replaced when it exists, so the wiki history keeps the earlier versions. Returns its URL.
   */
  async publishOverview(key: string, content: string): Promise<string> {
    const group = this.topics.capacity?.group;
    if (!group) throw new Error('Set capacity.group in topics.yml: the overview is published to that group\'s wiki.');
    const t = { kind: 'group', path: group } as const;
    const slug = overviewSlug(key);
    let exists = true;
    try {
      await this.gl.wikiPage(t, slug);
    } catch (e) {
      if (e instanceof GitLabError && e.status === 404) exists = false;
      else throw e;
    }
    try {
      if (exists) await this.gl.updateWikiPage(t, slug, { title: slug, content });
      else await this.gl.createWikiPage(t, { title: slug, content });
    } catch (e) {
      if (e instanceof GitLabError && (e.status === 403 || e.status === 404))
        throw new Error(`GitLab didn't let you write the wiki of ${group} (${e.status}). Group wikis need Premium and at least the Developer role (or Maintainer, depending on the group's wiki settings).`);
      throw e;
    }
    return this.gl.wikiUrl(t, slug);
  }

  /**
   * Answers a team's request on its issue (v0.21): the scoped label `arch::<answer>` (GitLab creates it in the project
   * if it's missing) and a comment; a decline also unassigns our people (quick actions in the comment). The plan read
   * so far is updated in place, so the screens follow without reading every group again.
   */
  async answerRequest(r: CapacityRequest, a: RequestAnswer, message: string): Promise<void> {
    const { path, iid } = r.issue;
    const others: string[] = Object.values(REQUEST_LABELS).filter((l) => l !== REQUEST_LABELS[a]);
    try {
      await this.gl.updateIssue(path, iid, { add_labels: REQUEST_LABELS[a], remove_labels: others.join(',') });
      await this.gl.addNote(path, iid, answerNote(a, r, message));
    } catch (e) {
      if (e instanceof GitLabError && (e.status === 403 || e.status === 404))
        throw new Error(`GitLab didn't let you change ${path}#${iid} (${e.status}): answering needs at least the Planner or Reporter role in that project.`);
      throw e;
    }
    for (const v of this.planCache.values())
      for (const i of v.issues) {
        if (i.key !== r.issue.key) continue;
        i.labels = [...i.labels.filter((l) => !others.includes(l) && l !== REQUEST_LABELS[a]), REQUEST_LABELS[a]];
        if (a === 'declined') i.assignees = i.assignees.filter((u) => !r.people.includes(u));
      }
  }

  /** Whether the follow-ups project has the Capacity request issue template on its default branch (read once). */
  async hasEarlyTemplate(): Promise<boolean> {
    if (this.templateKnown === undefined) {
      try {
        await this.gl.rawFile(this.project.id, EARLY_TEMPLATE_PATH, this.project.default_branch);
        this.templateKnown = true;
      } catch (e) {
        if (e instanceof GitLabError && e.status === 404) this.templateKnown = false;
        else throw e;
      }
    }
    return this.templateKnown;
  }

  /**
   * Proposes the Capacity request template through a merge request on the follow-ups project (and creates the
   * `capacity-request` label its quick action needs). Returns the merge request's URL; an open one is reused.
   */
  async proposeEarlyTemplate(): Promise<string> {
    const branch = 'arch/capacity-request-template';
    const open = (await this.gl.mergeRequests(this.project.id)).find((m) => m.source_branch === branch);
    if (open) return open.web_url;
    try {
      await this.gl.createLabel(this.project.id, EARLY_REQUEST_LABEL, '#0e7490', 'An early request for the architecture team\'s capacity (Arch)');
    } catch (e) {
      if (!(e instanceof GitLabError && e.status === 409)) throw e;
    }
    await this.gl.commit(this.project.id, {
      branch,
      start_branch: this.project.default_branch,
      commit_message: 'Add the Capacity request issue template (Arch)',
      actions: [{ action: 'create', file_path: EARLY_TEMPLATE_PATH, content: EARLY_TEMPLATE }],
    });
    const mr = await this.gl.createMergeRequest(this.project.id, {
      source_branch: branch,
      target_branch: this.project.default_branch,
      title: 'Add the Capacity request issue template',
      description:
        'Teams that need the architecture team before they have an epic or issue open an issue from this template. Arch reads its lines and shows it under Planning > Requests.',
      remove_source_branch: true,
    });
    return mr.web_url;
  }

  /**
   * Answers an early request on its issue in the follow-ups project: the same `arch::` label and comment as a team
   * request; a decline also closes the issue. `close` closes it (e.g. once the team's own issue exists).
   */
  async answerEarly(r: EarlyRequest, a: RequestAnswer | 'close', message: string): Promise<void> {
    const pid = this.project.id;
    if (a === 'close') {
      await this.gl.addNote(pid, r.iid, message.trim());
      await this.gl.updateIssue(pid, r.iid, { state_event: 'close' });
    } else {
      const others: string[] = Object.values(REQUEST_LABELS).filter((l) => l !== REQUEST_LABELS[a]);
      await this.gl.updateIssue(pid, r.iid, { add_labels: REQUEST_LABELS[a], remove_labels: others.join(','), ...(a === 'declined' ? { state_event: 'close' } : {}) });
      await this.gl.addNote(pid, r.iid, `${REQUEST_MARKER(a)}\n${message.trim()}`);
      const i = this.earlyIssues.find((x) => x.iid === r.iid);
      if (i) i.labels = [...i.labels.filter((l) => !others.includes(l) && l !== REQUEST_LABELS[a]), REQUEST_LABELS[a]];
    }
    if (a === 'close' || a === 'declined') this.earlyIssues = this.earlyIssues.filter((x) => x.iid !== r.iid);
  }

  // ---------- Quarter Planning (v0.23) ----------

  /**
   * Moves one of our epics to another increment: a comment on the epic whose quick action sets `Increment::<to>`
   * (GraphQL `createNote`; the scoped label replaces the old one), then reads the epic's labels back to be sure GitLab
   * applied it (a quick action with a label that doesn't exist in the group is silently ignored).
   */
  async moveEpic(epic: PlanEpic, to: Increment, message: string): Promise<void> {
    if (!epic.gid) throw new Error("GitLab didn't give this epic's id; reload (↻) and try again.");
    type Res = { createNote: { errors: string[] } | null };
    const { data, errors } = await this.gl.graphql<Res>(
      `mutation ArchEpicNote($id: NoteableID!, $body: String!) {
  createNote(input: { noteableId: $id, body: $body }) { errors note { id } }
}`,
      { id: epic.gid, body: moveEpicNote(to, message) },
    );
    const errs = [...(errors ?? []), ...(data.createNote?.errors ?? [])];
    if (errs.length || !data.createNote) throw new Error(`GitLab didn't take the comment on "${epic.title}": ${errs.join('; ') || 'no answer'}`);
    type Lab = { workItem: { widgets: { labels?: { nodes: { title: string }[] } }[] } | null };
    const back = await this.gl.graphql<Lab>(
      `query ArchWorkItemLabels($id: WorkItemID!) {
  workItem(id: $id) { widgets { ... on WorkItemWidgetLabels { labels { nodes { title } } } } }
}`,
      { id: epic.gid },
    );
    const labels = back.data.workItem?.widgets.flatMap((w) => w.labels?.nodes.map((l) => l.title) ?? []) ?? [];
    if (!labels.includes(`${INCREMENT_LABEL}${to}`))
      throw new Error(`The comment is on the epic, but GitLab didn't set ${INCREMENT_LABEL}${to}: create that label in ${epic.group} (or a parent group) and move it again.`);
    const from = epic.increment;
    const moved: PlanIssue[] = [];
    const old = this.planCache.get(from);
    if (old) {
      moved.push(...old.issues.filter((i) => i.epic.webUrl === epic.webUrl));
      old.issues = old.issues.filter((i) => i.epic.webUrl !== epic.webUrl);
    }
    for (const i of moved) i.epic.increment = to;
    epic.increment = to;
    this.planCache.get(to)?.issues.push(...moved);
  }

  /** Hands an issue from some of our people to another: a comment with /assign and /unassign quick actions. */
  async handOver(issue: PlanIssue, from: string[], to: string, message: string): Promise<void> {
    await this.gl.addNote(issue.path, issue.iid, handoverNote(from, to, message));
    for (const v of this.planCache.values())
      for (const i of v.issues) if (i.key === issue.key) i.assignees = [...i.assignees.filter((u) => !from.includes(u) || u === to), ...(i.assignees.includes(to) ? [] : [to])];
  }

  /** Sets an issue's weight (man-days). */
  async setWeight(issue: PlanIssue, weight: number): Promise<void> {
    await this.gl.updateIssue(issue.path, issue.iid, { weight });
    for (const v of this.planCache.values()) for (const i of v.issues) if (i.key === issue.key) i.weight = weight;
  }

  /**
   * Commits the agreed plan of `inc` to `plans/<year>.yml` in the follow-ups project through a merge request (branch
   * `arch/plan-<inc>`). While that merge request is open, committing again updates it. Returns its URL.
   */
  async commitPlan(inc: Increment, snap: PlanSnapshot): Promise<string> {
    const pid = this.project.id;
    const path = planPath(inc);
    const branch = `arch/plan-${inc}`;
    const open = (await this.gl.mergeRequests(pid)).find((m) => m.source_branch === branch);
    const read = async (ref: string) => {
      try {
        return await this.gl.rawFile(pid, path, ref);
      } catch (e) {
        if (e instanceof GitLabError && e.status === 404) return null;
        throw e;
      }
    };
    const existing = await read(open ? branch : this.project.default_branch);
    const content = planYaml(existing, inc, snap);
    await this.gl.commit(pid, {
      branch,
      ...(open ? {} : { start_branch: this.project.default_branch }),
      commit_message: `Quarter plan ${inc} (Arch)`,
      actions: [{ action: existing === null ? 'create' : 'update', file_path: path, content }],
    });
    if (open) return open.web_url;
    const mr = await this.gl.createMergeRequest(pid, {
      source_branch: branch,
      target_branch: this.project.default_branch,
      title: `Quarter plan ${inc}`,
      description: `What the architecture team agreed for ${inc} at Quarter Planning: ${snap.planned} of ${snap.available} days planned. Written by Arch to ${path}.`,
      remove_source_branch: true,
    });
    return mr.web_url;
  }

  /** Explains a group GraphQL didn't return: not signed in, no such path, or found by REST but not by GraphQL. */
  private async whyNoGroup(path: string, signedIn: boolean): Promise<string> {
    if (!signedIn)
      return "GitLab's GraphQL API answered as if you weren't signed in, so it shows no private group. Check that your token has the api or read_api scope.";
    try {
      const g = await this.gl.group(path);
      return `GitLab knows the group (${g.full_path}), but its GraphQL API didn't return it. Check that it's spelled with the same letters as its URL.`;
    } catch (e) {
      if (e instanceof GitLabError && e.status === 404)
        return `no group "${path}" that you can see. Use the path from the group's URL, e.g. acme/architecture for https://gitlab.example.com/acme/architecture (or …/groups/acme/architecture).`;
      return `group not found by GraphQL (${(e as Error).message})`;
    }
  }

  crews(category?: string): Crew[] {
    const teams = this.topics.teams;
    if (!teams.length) return this.settings.crews;
    const topic = category ? this.topics.topics.find((t) => t.categories.includes(category)) : undefined;
    return teams.map((t) => ({
      name: t.name,
      handle: t.group ? `@${t.group}` : undefined,
      lead: (topic && t.contacts[topic.id]) || this.settings.crews.find((c) => c.name === t.name)?.lead || Object.values(t.contacts)[0],
    }));
  }

  async ensureLabels() {
    for (const def of LABEL_DEFS) {
      if (this.missingLabels.includes(def.name)) {
        await this.gl.createLabel(this.project.id, def.name, def.color, def.description);
      }
    }
    this.missingLabels = [];
  }

  async loadItems(): Promise<Item[]> {
    const pid = this.project.id;
    const since = addDays(todayIso(), -90);
    const batches = await Promise.all([
      this.gl.issues(pid, { state: 'opened' }),
      this.gl.issues(pid, { state: 'closed', updated_after: `${since}T00:00:00Z` }),
      this.gl.issues(pid, { state: 'all', labels: LABELS.decision }),
      this.gl.issues(pid, { state: 'all', labels: LABELS.meeting }),
    ]);
    this.earlyIssues = batches[0].filter((i) => i.labels.includes(EARLY_REQUEST_LABEL));
    const map = new Map<number, Item>();
    for (const issue of batches.flat()) {
      const it = toItem(issue);
      if (it) map.set(it.iid, it);
    }
    return [...map.values()];
  }

  /** Issues of the follow-ups project changed since `since` (an ISO instant), in any state: one cheap query for background refresh (§5). */
  async changedIssues(since: string) {
    const changed = await this.gl.issues(this.project.id, { state: 'all', updated_after: since });
    // Early capacity requests aren't items: keep their list current here.
    for (const i of changed) {
      this.earlyIssues = this.earlyIssues.filter((x) => x.iid !== i.iid);
      if (i.state === 'opened' && i.labels.includes(EARLY_REQUEST_LABEL)) this.earlyIssues.push(i);
    }
    return changed;
  }

  /**
   * A GitLab user and whether they can be assigned here. GitLab silently drops an assignee who isn't a member of
   * the project, so check first rather than create an issue that has lost its owner.
   */
  private async assignable(username: string): Promise<{ user: GlUser; member: boolean }> {
    const user = await this.gl.userByUsername(username);
    if (!user) throw new Error(`GitLab user @${username} not found`);
    const members = await this.gl.projectMembers(this.project.id, user.username);
    return { user, member: members.some((m) => m.id === user.id) };
  }

  private notMember(username: string) {
    return `@${username} is not a member of ${this.project.path_with_namespace}, so GitLab can't assign it to them`;
  }

  private async assigneeIds(username?: string): Promise<number[]> {
    if (!username) return [this.me.id];
    const { user, member } = await this.assignable(username);
    if (!member) throw new Error(this.notMember(user.username));
    return [user.id];
  }

  /**
   * The owner of a new action. Someone who isn't a member of the project gets it assigned to you instead, with their
   * name kept in the description and a warning, so the item is neither lost nor silently unassigned.
   */
  private async ownerOf(d: Draft, warn?: (msg: string) => void): Promise<{ ids: number[]; note: string }> {
    if (!d.assignee) return { ids: [this.me.id], note: '' };
    const { user, member } = await this.assignable(d.assignee);
    if (member) return { ids: [user.id], note: '' };
    warn?.(`${d.title}: ${this.notMember(user.username)}; assigned to you instead`);
    return {
      ids: [this.me.id],
      note: `**Owner:** @${user.username} (not a member of this project, so it's assigned to @${this.me.username} until they are added)\n\n`,
    };
  }

  async createItem(d: Draft, meetingIid?: number, topics?: TopicChoice, warn?: (msg: string) => void): Promise<Item> {
    const pid = this.project.id;
    const from = meetingIid ? `From meeting #${meetingIid}\n\n` : '';
    let description: string;
    let labels: string;
    let assignee_ids: number[] | undefined;
    let due_date: string | null = d.due ?? null;

    let title = d.title;
    if (d.type === 'standard') {
      // A standard to write: an action whose owner drafts it (Standards → New standard, pre-filled from this item).
      labels = LABELS.action;
      title = `Write standard: ${d.title}`;
      const owner = await this.ownerOf(d, warn);
      description = setMarker(`${from}${owner.note}${d.details || ''}`.trim(), 'newstandard', encodeURIComponent(d.title));
      assignee_ids = owner.ids;
    } else if (d.type === 'decision') {
      labels = LABELS.decision;
      description = `${from}${d.details || ''}`.trim();
      due_date = null;
    } else {
      labels = LABELS.action;
      const owner = await this.ownerOf(d, warn);
      description = `${from}${owner.note}${d.details || ''}`.trim();
      assignee_ids = owner.ids;
    }
    if (meetingIid) description = setMarker(description, 'meeting', String(meetingIid));
    if (topics?.lead || topics?.related.length) labels = [labels, ...topicLabels(topics.lead, topics.related)].join(',');

    await this.labelsReady(labels.split(','));
    let issue = await this.gl.createIssue(pid, { title, description, labels, assignee_ids, due_date });
    if (d.type === 'decision') issue = await this.gl.updateIssue(pid, issue.iid, { state_event: 'close' });
    if (meetingIid) {
      await this.gl.linkIssues(pid, meetingIid, pid, issue.iid).catch(() => undefined);
    }
    return toItem(issue)!;
  }

  /**
   * Apply one update to an existing item: DONE / DROP / PUSH / UPDATE / ADOPTED.
   * Posts a comment that links back to the meeting (if any), so the history stays traceable in GitLab.
   */
  async applyUpdate(u: UpdateDraft, meetingIid?: number): Promise<{ item: Item; summary: string }> {
    const pid = this.project.id;
    let item = toItem(await this.gl.issue(pid, u.iid));
    if (!item) throw new Error(`#${u.iid} is not an Arch item`);
    if (item.kind === 'meeting') throw new Error(`#${u.iid} is a meeting`);
    const where = meetingIid ? ` in #${meetingIid}` : '';
    const note = updateNote(u.text, item.title);
    const withNote = (s: string) => (note ? `${s}: ${note}` : s);
    const body: Record<string, unknown> = {};
    if (u.assignee) body.assignee_ids = await this.assigneeIds(u.assignee === this.me.username ? undefined : u.assignee);
    let comment: string | undefined;
    let summary: string;

    switch (u.op) {
      case 'done':
        body.state_event = 'close';
        comment = withNote(`✅ Done${where}`);
        summary = 'done';
        break;
      case 'drop':
        body.state_event = 'close';
        if (item.kind === 'adoption') body.description = setMarker(item.description, 'outcome', 'dropped');
        comment = withNote(`🚫 Dropped${where}`);
        summary = 'dropped';
        break;
      case 'push':
        body.due_date = u.due;
        comment = withNote(`⏭️ Follow-up moved to ${u.due}${where}`);
        summary = `follow-up → ${u.due}`;
        break;
      case 'note':
        if (!note && !u.due && !u.assignee) throw new Error(`UPDATE #${u.iid} has no text`);
        if (u.due) body.due_date = u.due;
        comment = note ? `📝 Update${where}: ${note}` : undefined;
        summary = u.due ? `updated, follow-up → ${u.due}` : 'updated';
        break;
      case 'adopted':
        if (item.kind !== 'adoption') throw new Error(`#${u.iid} is not an adoption issue: use DONE #${u.iid}`);
        body.state_event = 'close';
        comment = withNote(`✅ Adopted${where}`);
        summary = 'adopted';
        break;
    }
    if (u.assignee) summary += ` · → @${u.assignee}`;
    if (Object.keys(body).length) item = toItem(await this.gl.updateIssue(pid, u.iid, body));
    if (comment) await this.gl.addNote(pid, u.iid, comment);
    if (meetingIid) await this.gl.linkIssues(pid, meetingIid, pid, u.iid).catch(() => undefined);
    return { item: item!, summary };
  }

  /** Creates the meeting record and every new item in it, applies updates to existing items, and links it all together. */
  async captureMeeting(m: MeetingInput, drafts: Draft[], onProgress?: (msg: string) => void, updates: UpdateDraft[] = [], topicId?: string) {
    const topics = topicId ? { lead: topicId, related: [] } : undefined;
    const pid = this.project.id;
    onProgress?.('Creating meeting record…');
    if (topicId) await this.labelsReady(topicLabels(topicId, []));
    const header = [`**Date:** ${m.date}`, m.attendees ? `**Attendees:** ${m.attendees}` : ''].filter(Boolean).join('  \n');
    const meeting = await this.gl.createIssue(pid, {
      title: `${m.title} (${m.date})`,
      description: `${header}\n\n## Notes\n\n${m.notes.trim()}\n`,
      labels: [LABELS.meeting, ...(topicId ? topicLabels(topicId, []) : [])].join(','),
    });
    const r = await this.meetingOutcomes(meeting.iid, drafts, updates, topics, onProgress);
    const outcome = (k: string, label: string) => {
      const list = r.created.filter((c) => c.kind === k);
      return list.length ? [`### ${label}`, ...list.map((c) => `- #${c.iid} ${c.title}`), ''] : [];
    };
    const outcomes = [
      '## Outcomes',
      ...outcome('decision', 'Decisions'),
      ...outcome('action', 'Actions'),
      ...(r.updated.length ? ['### Updated', ...r.updated.map((u) => `- #${u.iid} ${u.title} — ${u.summary}`), ''] : []),
    ].join('\n');
    await this.gl.updateIssue(pid, meeting.iid, {
      description: `${meeting.description}\n${outcomes}\n`,
      state_event: 'close',
    });
    return { meetingIid: meeting.iid, ...r };
  }

  /** Creates the new items of a meeting and applies its updates, linked to it; failures are reported, not thrown. */
  private async meetingOutcomes(
    meetingIid: number,
    drafts: Draft[],
    updates: UpdateDraft[],
    topics: TopicChoice | undefined,
    onProgress?: (msg: string) => void,
  ) {
    const created: Item[] = [];
    const updated: { iid: number; title: string; summary: string }[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];
    /** The notes lines (1-based) of the drafts and updates that failed, to retry them (Capture, P1-5). */
    const failed: { line: number; error: string }[] = [];
    for (const [i, d] of drafts.entries()) {
      onProgress?.(`Creating ${d.type} ${i + 1}/${drafts.length}…`);
      try {
        created.push(await this.createItem(d, meetingIid, topics, (w) => warnings.push(w)));
      } catch (e) {
        errors.push(`${d.title}: ${(e as Error).message}`);
        failed.push({ line: d.line, error: (e as Error).message });
      }
    }
    for (const [i, u] of updates.entries()) {
      onProgress?.(`Updating #${u.iid} (${i + 1}/${updates.length})…`);
      try {
        const r = await this.applyUpdate(u, meetingIid);
        updated.push({ iid: u.iid, title: r.item.title, summary: r.summary });
      } catch (e) {
        errors.push(`#${u.iid}: ${(e as Error).message}`);
        failed.push({ line: u.line, error: (e as Error).message });
      }
    }
    return { created, updated, errors, warnings, failed };
  }

  /**
   * Adds items to a meeting that was already saved (backlog P1-4): new items and updates written in the capture
   * syntax are created or applied, linked to the meeting, and listed in its Outcomes; the notes they came from are
   * added to its Notes as `### Added <date>`. The description is read again just before writing, so edits made
   * meanwhile are kept. The meeting's lead topic carries over to the new items, as in Capture.
   */
  async addToMeeting(meeting: Item, notes: string, drafts: Draft[], updates: UpdateDraft[], today: string, onProgress?: (msg: string) => void) {
    const pid = meeting.projectId;
    const lead = itemTopics(meeting.labels).lead;
    const r = await this.meetingOutcomes(meeting.iid, drafts, updates, lead ? { lead, related: [] } : undefined, onProgress);
    onProgress?.(`Adding to #${meeting.iid}…`);
    const fresh = await this.gl.issue(pid, meeting.iid);
    const line = (c: Item) => `- #${c.iid} ${c.title}`;
    const description = addToMeetingDescription(fresh.description ?? '', {
      date: today,
      notes,
      decisions: r.created.filter((c) => c.kind === 'decision').map(line),
      actions: r.created.filter((c) => c.kind === 'action').map(line),
      updated: r.updated.map((u) => `- #${u.iid} ${u.title} — ${u.summary}`),
    });
    const item = toItem(await this.gl.updateIssue(pid, meeting.iid, { description }))!;
    return { meeting: item, ...r };
  }

  /** Post a prepared agenda as a comment on a meeting issue (usually the previous session). */
  postAgenda(meetingIid: number, markdown: string) {
    return this.gl.addNote(this.project.id, meetingIid, markdown);
  }

  close(it: Item) {
    return this.gl.updateIssue(it.projectId, it.iid, { state_event: 'close' }).then(toItem);
  }

  reopen(it: Item) {
    return this.gl.updateIssue(it.projectId, it.iid, { state_event: 'reopen' }).then(toItem);
  }

  setDue(it: Item, due: string | null) {
    return this.gl.updateIssue(it.projectId, it.iid, { due_date: due }).then(toItem);
  }

  async assign(it: Item, username?: string) {
    const ids = await this.assigneeIds(username);
    return toItem(await this.gl.updateIssue(it.projectId, it.iid, { assignee_ids: ids }));
  }

  rename(it: Item, title: string) {
    return this.gl.updateIssue(it.projectId, it.iid, { title }).then(toItem);
  }

  /** Re-reads an item from GitLab. */
  async fetch(it: Pick<Item, 'projectId' | 'iid'>) {
    return toItem(await this.gl.issue(it.projectId, it.iid));
  }

  /** The description as stored in GitLab right now (to detect edits made since the editor opened). */
  async remoteDescription(it: Item) {
    return String((await this.gl.issue(it.projectId, it.iid)).description ?? '').replace(/\r\n?/g, '\n');
  }

  setDescription(it: Item, description: string) {
    return this.gl.updateIssue(it.projectId, it.iid, { description }).then(toItem);
  }

  /** Ticks or unticks a task in the description, applied to the latest version in GitLab. */
  async tickTask(it: Item, line: number, expected: string, checked: boolean) {
    const fresh = await this.gl.issue(it.projectId, it.iid);
    const { text, markers } = splitMarkers(fresh.description ?? '');
    const next = toggleTask(text, line, expected, checked);
    if (next === null) throw new Error('That task was changed in GitLab meanwhile. Reload the item and try again.');
    return toItem(await this.gl.updateIssue(it.projectId, it.iid, { description: joinMarkers(next, markers) }));
  }

  /** Posts the weekly digest as a comment on the configured digest issue (Settings → Follow-ups), and returns that issue's web address. */
  async postDigest(iid: number, markdown: string): Promise<string> {
    const issue = await this.gl.issue(this.project.id, iid);
    await this.gl.addNote(this.project.id, iid, markdown);
    return issue.web_url;
  }

  addNote(it: Item, body: string) {
    return this.gl.addNote(it.projectId, it.iid, body);
  }

  notes(it: Item) {
    return this.gl.notes(it.projectId, it.iid);
  }

  // ---------- component updates ----------

  /** The last reading of the components, from this browser (null if never read here). */
  loadComponentsCache(): ComponentScan | null {
    if (this.components) return this.components;
    try {
      const all = JSON.parse(localStorage.getItem(COMPONENTS_KEY) ?? '{}') as Record<string, ComponentScan>;
      this.components = all[this.gl.baseUrl] ?? null;
    } catch {
      this.components = null;
    }
    return this.components;
  }

  /**
   * Reads every project in each team's GitLab group: pom.xml, else build.gradle.kts or build.gradle, on its default
   * branch, for the Java, Spring Boot and Tomcat versions. A project with only package.json is a Node component.
   */
  async scanComponents(onProgress?: (done: number, total: number) => void): Promise<ComponentScan> {
    const errors: string[] = [];
    const projects: { team: string; p: GlProject }[] = [];
    for (const t of this.topics.teams.filter((x) => x.group)) {
      try {
        for (const p of await this.gl.groupProjects(t.group!)) projects.push({ team: t.name, p });
      } catch (e) {
        errors.push(`${t.name}: couldn't list the projects of ${t.group} (${(e as Error).message})`);
      }
    }
    const components: Component[] = [];
    let done = 0;
    onProgress?.(0, projects.length);
    await pool(projects, 6, async ({ team, p }) => {
      components.push(await this.readComponent(team, p));
      onProgress?.(++done, projects.length);
    });
    components.sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name));
    this.components = { at: new Date().toISOString(), components, errors };
    try {
      const all = JSON.parse(localStorage.getItem(COMPONENTS_KEY) ?? '{}') as Record<string, ComponentScan>;
      all[this.gl.baseUrl] = this.components;
      localStorage.setItem(COMPONENTS_KEY, JSON.stringify(all));
    } catch {
      /* storage full or off: keep it for this visit */
    }
    return this.components;
  }

  private async readComponent(team: string, p: GlProject): Promise<Component> {
    const base: Component = {
      path: p.path_with_namespace,
      name: p.path_with_namespace.split('/').pop()!,
      team,
      webUrl: p.web_url,
      branch: p.default_branch,
      build: 'none',
      versions: {},
      war: false,
    };
    if (!p.default_branch) return { ...base, error: 'Empty repository' };
    const file = async (f: string) => {
      try {
        return await this.gl.rawFile(p.id, f, p.default_branch);
      } catch (e) {
        if (e instanceof GitLabError && e.status === 404) return null;
        throw e;
      }
    };
    try {
      const pom = await file('pom.xml');
      if (pom !== null) return { ...base, build: 'maven', file: 'pom.xml', ...parsePom(pom) };
      for (const f of ['build.gradle.kts', 'build.gradle']) {
        const g = await file(f);
        if (g !== null) return { ...base, build: 'gradle', file: f, ...parseGradle(g) };
      }
      return { ...base, build: (await file('package.json')) !== null ? 'node' : 'none' };
    } catch (e) {
      return { ...base, error: (e as Error).message };
    }
  }

  /**
   * Update campaigns follow the code: a team issue closes when all its components meet the target (or have an
   * approved exception that hasn't expired), and reopens while one still doesn't. Issues marked not affected stay
   * closed; components the last reading doesn't have, or couldn't read, decide nothing.
   */
  async syncUpdateCampaigns(items: Item[], scan: ComponentScan, today: string) {
    const byPath = new Map(scan.components.map((c) => [c.path, c]));
    let closed = 0;
    let reopened = 0;
    for (const camp of items.filter((i) => i.kind === 'campaign' && i.open && i.check)) {
      const check = camp.check!;
      for (const it of items.filter((i) => i.campaign?.iid === camp.iid && i.campaign.outcome !== 'not-affected' && i.campaign.components?.length)) {
        const comps = it.campaign!.components!.map((p) => byPath.get(p));
        if (comps.some((c) => !c || meets(c, check) === undefined)) continue;
        const ex = it.campaign!.exceptions ?? {};
        const missing = comps.filter((c) => !meets(c!, check) && !(ex[c!.path] && ex[c!.path] >= today));
        const tech = TECH_LABEL[check.tech];
        if (it.open && !missing.length) {
          await this.gl.updateIssue(it.projectId, it.iid, { state_event: 'close' });
          const list = comps.map((c) => `${c!.name} (${c!.versions[check.tech] ?? 'n/a'}${ex[c!.path] && !meets(c!, check) ? `, exception until ${ex[c!.path]}` : ''})`).join(', ');
          await this.gl.addNote(it.projectId, it.iid, `✅ All components meet ${checkLabel(check)}: ${list}. Closed by Arch.`);
          closed++;
        } else if (!it.open && missing.length) {
          await this.gl.updateIssue(it.projectId, it.iid, { state_event: 'reopen' });
          const list = missing.map((c) => `${c!.name} is on ${tech} ${c!.versions[check.tech] ?? '?'}`).join(', ');
          await this.gl.addNote(it.projectId, it.iid, `↩️ Reopened by Arch: ${list} (needs ${checkLabel(check)}).`);
          reopened++;
        }
      }
    }
    return { closed, reopened };
  }

  /** The campaign's lead allows a component to stay below the target until a date. */
  async approveException(it: Item, path: string, until: string, reason: string) {
    const ex = { ...(it.campaign?.exceptions ?? {}), [path]: until };
    const r = toItem(await this.gl.updateIssue(it.projectId, it.iid, { description: setMarker(it.description, 'exceptions', formatExceptions(ex)) }));
    await this.gl.addNote(it.projectId, it.iid, `⏳ Exception approved for ${path.split('/').pop()} until ${until}${reason ? `: ${reason}` : ''}`);
    return r;
  }

  /** Sets the lead topic and the related topics (labels topic::<id> and topic:<id>). */
  async setTopics(it: Item, t: TopicChoice) {
    await this.labelsReady(topicLabels(t.lead, t.related));
    return this.gl.updateIssue(it.projectId, it.iid, { labels: withTopics(it.labels, t.lead, t.related).join(',') }).then(toItem);
  }

  /**
   * Creates a campaign: one issue for the campaign, assigned to its lead, and one issue per team, assigned to the team's
   * contact, with the team's components (projects in its GitLab group) as a checklist. Every issue carries the topic labels.
   */
  async createCampaign(c: CampaignInput, onProgress?: (msg: string) => void) {
    const pid = this.project.id;
    const labels = topicLabels(c.topics.lead, c.topics.related);
    if (c.severity) labels.push(`severity::${c.severity}`);
    onProgress?.('Creating the campaign…');
    await this.labelsReady(labels);
    let description = campaignDescription({ text: c.text, severity: c.severity, link: c.link });
    if (c.check) description = setMarker(description, 'check', `${c.check.tech}:${c.check.minimum}`);
    if (c.meetingIid) description = setMarker(`From meeting #${c.meetingIid}\n\n${description}`, 'meeting', String(c.meetingIid));
    const parent = await this.gl.createIssue(pid, {
      title: c.title,
      description,
      labels: [LABELS.campaign, ...labels].join(','),
      assignee_ids: await this.assigneeIds(c.leadPerson === this.me.username ? undefined : c.leadPerson),
      due_date: c.due,
    });
    const issues: Item[] = [];
    const errors: string[] = [];
    for (const [n, { team, contact, components: chosen }] of c.teams.entries()) {
      onProgress?.(`Creating the issue for ${team.name} (${n + 1}/${c.teams.length})…`);
      try {
        const components = chosen
          ? chosen.map((p) => p.split('/').pop()!)
          : team.group
            ? (await this.gl.groupProjects(team.group).catch(() => [])).map((p) => p.path_with_namespace.split('/').pop()!)
            : [];
        const found = contact ? await this.assignable(contact).catch(() => null) : null;
        const assignee = found?.member ? found.user : null;
        if (contact && !found) errors.push(`${team.name}: @${contact} is not a GitLab user; the issue is unassigned`);
        else if (found && !found.member) errors.push(`${team.name}: ${this.notMember(found.user.username)}; the issue is unassigned`);
        const issue = await this.gl.createIssue(pid, {
          title: `${team.name}: ${c.title}`,
          description: teamIssueDescription({
            campaignIid: parent.iid,
            text: c.text,
            team: team.name,
            contact: found ? contact : undefined,
            due: c.due,
            components,
            link: c.link,
            check: c.check,
            paths: chosen,
          }),
          labels: [LABELS.campaignTeam, ...labels].join(','),
          assignee_ids: assignee ? [assignee.id] : undefined,
          due_date: c.due,
        });
        await this.gl.linkIssues(pid, parent.iid, pid, issue.iid).catch(() => undefined);
        issues.push(toItem(issue)!);
      } catch (e) {
        errors.push(`${team.name}: ${(e as Error).message}`);
      }
    }
    onProgress?.('Listing the teams in the campaign…');
    const list = issues.map((i) => `- #${i.iid} ${i.campaign?.team}${i.assignee ? ` → @${i.assignee.username}` : ''}`).join('\n');
    const updated = await this.gl.updateIssue(pid, parent.iid, { description: `${(parent.description ?? "").trimEnd()}\n\n### Teams\n\n${list}\n` });
    if (c.meetingIid) await this.gl.linkIssues(pid, c.meetingIid, pid, parent.iid).catch(() => undefined);
    const campaign = toItem(updated)!;
    // An update campaign follows the code from the start: teams whose components already meet the target are closed
    // now, from the last reading, rather than at the next one (which can be up to 12 hours away).
    let synced = { closed: 0, reopened: 0 };
    const scan = c.check ? this.loadComponentsCache() : null;
    if (scan) {
      onProgress?.('Checking the teams against the code…');
      synced = await this.syncUpdateCampaigns([campaign, ...issues], scan, todayIso()).catch((e) => {
        errors.push(`Couldn't check the teams against the code: ${(e as Error).message}`);
        return synced;
      });
    }
    return { campaign, issues, errors, closed: synced.closed };
  }

  /** A team's campaign issue: done. */
  async markFixed(it: Item, note?: string) {
    const r = toItem(await this.gl.updateIssue(it.projectId, it.iid, { state_event: 'close' }));
    await this.gl.addNote(it.projectId, it.iid, note ? `✅ Fixed: ${note}` : '✅ Fixed');
    return r;
  }

  /** A team's campaign issue: the campaign doesn't concern the team. */
  async markNotAffected(it: Item, reason?: string) {
    const r = toItem(await this.gl.updateIssue(it.projectId, it.iid, { state_event: 'close', description: setMarker(it.description, 'outcome', 'not-affected') }));
    await this.gl.addNote(it.projectId, it.iid, reason ? `➖ Not affected: ${reason}` : '➖ Not affected');
    return r;
  }

  /** Comment that @-mentions the assignee, without moving the date (a campaign's deadline stays the deadline). */
  remind(it: Item, message: string) {
    const who = it.assignee ? `@${it.assignee.username} ` : '';
    return this.gl.addNote(it.projectId, it.iid, `${who}${message}`.trim());
  }

  /**
   * Comment that @-mentions the assignee, so GitLab notifies them, and push the follow-up date by `pushDays`
   * from the later of today and the current date (an action due in two days moves to five, a late one to three).
   */
  async nudge(it: Item, message: string, pushDays = 3) {
    const who = it.assignee ? `@${it.assignee.username} ` : '';
    await this.gl.addNote(it.projectId, it.iid, `${who}${message}`.trim());
    return this.setDue(it, pushedDue(it.due, todayIso(), pushDays));
  }
}
