// The request page (v0.25): the one channel through which other teams ask the architecture team for capacity.
// It reads topics.yml (teams, domains), writes the request as an issue in the follow-ups project and reads the
// requests back, with the architecture team's answers, in one GraphQL request.
import {
  EARLY_REQUEST_LABEL,
  isCapacityRequest,
  parseEarlyForm,
  REQUESTS_QUERY,
  requestDescription,
  requestReply,
  type EarlyForm,
  type RequestInput,
  type RequestReply,
} from './capacity';
import { GitLab, GitLabError, type GlIssue, type GlProject, type GlUser } from './gitlab';
import { EMPTY_TOPICS, parseTopicsYaml, type TopicsConfig } from './topics';

/** Where the request page reads and writes: set when the page is built (CI variables) or taken from Arch's own settings. */
export interface RequestTarget {
  baseUrl: string;
  followupsProject: string;
  standardsProject: string;
  topicsFile: string;
}

/** A request as the requesting team sees it. */
export interface TeamRequest {
  iid: number;
  title: string;
  webUrl: string;
  created: string;
  author: { username: string; name: string };
  form: EarlyForm;
  reply: RequestReply;
}

interface GqlRequest {
  iid: string;
  title: string;
  webUrl: string;
  state: string;
  createdAt: string;
  description: string | null;
  author: { username: string; name: string };
  labels: { nodes: { title: string }[] };
  notes: { nodes: { body: string; system: boolean; createdAt: string; author: { username: string; name: string } }[] };
}

/** The team a person most likely asks for: the one that names them as a requester, else as a contact, in topics.yml. */
export function guessTeam(topics: Pick<TopicsConfig, 'teams'>, username: string): string {
  return (topics.teams.find((t) => t.requesters?.includes(username)) ?? topics.teams.find((t) => Object.values(t.contacts).includes(username)))?.name ?? '';
}

/** The architecture team as topics.yml names it (capacity people, SMEs, deputies), each once: whom a team can ask for by name. */
export function architects(topics: TopicsConfig): string[] {
  const out = new Set<string>();
  for (const p of topics.capacity?.people ?? []) out.add(p.username);
  for (const t of topics.topics) for (const u of [t.sme, t.deputy]) if (u) out.add(u);
  return [...out];
}

/** One GraphQL request for the names of several users. */
export const USERS_QUERY = `query ArchUsers($usernames: [String!]) {
  users(usernames: $usernames, first: 100) { nodes { username name } }
}`;

export class RequestService {
  me!: GlUser;
  project!: GlProject;
  topics: TopicsConfig = EMPTY_TOPICS;
  /** The architecture team with their names (v0.25.1), for "Someone specific"; empty when topics.yml can't be read */
  people: { username: string; name: string }[] = [];

  constructor(
    public gl: GitLab,
    public target: RequestTarget,
  ) {}

  /** Who is signed in, the follow-ups project, and topics.yml (read if the person may; the form works without it). */
  async init(): Promise<void> {
    this.me = await this.gl.currentUser();
    try {
      this.project = await this.gl.project(this.target.followupsProject);
    } catch (e) {
      if (e instanceof GitLabError && e.status === 404)
        throw new Error(`You can't see ${this.target.followupsProject}. Ask the architecture team to add you to it (Guest is enough).`);
      throw e;
    }
    const file = this.target.topicsFile || 'topics.yml';
    try {
      const p = await this.gl.project(this.target.standardsProject);
      this.topics = parseTopicsYaml(await this.gl.rawFile(p.id, file, p.default_branch));
    } catch (e) {
      this.topics = { ...EMPTY_TOPICS, problems: [`Couldn't read ${file}: ${(e as Error).message}`] };
    }
    const names = architects(this.topics);
    if (names.length) {
      const found = new Map<string, string>();
      try {
        const { data } = await this.gl.graphql<{ users: { nodes: { username: string; name: string }[] } | null }>(USERS_QUERY, { usernames: names });
        for (const u of data.users?.nodes ?? []) found.set(u.username.toLowerCase(), u.name);
      } catch {
        /* names are a nicety: fall back to usernames */
      }
      this.people = names.map((u) => ({ username: u, name: found.get(u.toLowerCase()) ?? u }));
    }
  }

  /** A username's name when known (the architecture team), else the username. */
  nameOf(username: string): string {
    return this.people.find((p) => p.username.toLowerCase() === username.toLowerCase())?.name ?? username;
  }

  /** Every capacity request, newest first: the labelled ones and the person's own (one GraphQL request). */
  async list(today: string): Promise<TeamRequest[]> {
    const { data } = await this.gl.graphql<{ project: { labelled: { nodes: GqlRequest[] }; mine: { nodes: GqlRequest[] } } | null }>(REQUESTS_QUERY, {
      project: this.target.followupsProject,
      me: this.me.username,
    });
    if (!data.project) throw new Error(`You can't see ${this.target.followupsProject}.`);
    const seen = new Set<string>();
    const out: TeamRequest[] = [];
    for (const n of [...data.project.labelled.nodes, ...data.project.mine.nodes]) {
      if (seen.has(n.iid)) continue;
      seen.add(n.iid);
      const labels = n.labels.nodes.map((l) => l.title);
      if (!isCapacityRequest({ labels, description: n.description })) continue;
      out.push({
        iid: Number(n.iid),
        title: n.title,
        webUrl: n.webUrl,
        created: n.createdAt.slice(0, 10),
        author: n.author,
        form: parseEarlyForm(n.description ?? '', this.topics.topics, today),
        reply: requestReply(
          { labels, state: n.state === 'opened' || n.state === 'OPEN' ? 'opened' : 'closed' },
          n.notes.nodes.map((x) => ({ body: x.body, system: x.system, created_at: x.createdAt, author: x.author })),
        ),
      });
    }
    return out.sort((a, b) => b.created.localeCompare(a.created) || b.iid - a.iid);
  }

  /** Writes the request as an issue in the follow-ups project. GitLab drops the label for a Guest; the marker stays. */
  send(r: RequestInput): Promise<GlIssue> {
    return this.gl.createIssue(this.project.id, { title: r.title.trim(), description: requestDescription(r), labels: EARLY_REQUEST_LABEL });
  }
}
