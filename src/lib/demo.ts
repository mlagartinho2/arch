// In-memory fake of the GitLab endpoints this app uses. Powers demo mode and the tests.
import type { FetchFn, GlIssue, GlNote, GlUser } from './gitlab';
import { addDays, todayIso } from './dates';
import { LABEL_DEFS, LABELS, adoptionDescription, adoptionTitle, setMarker } from './model';
import { campaignDescription, teamIssueDescription, type Severity } from './topics';
import type { Tech } from './components';

/** Demo flowchart: shows that Mermaid blocks are drawn in Arch, as in GitLab. */
const GATEWAY_FLOW = [
  'Cut-over plan:',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Callbacks on old gateway] --> B{Contract tests green?}',
  '  B -->|Yes| C[Route 10% via new gateway]',
  '  B -->|No| A',
  '  C --> D[Route 100%]',
  '  D --> E[Switch off old route]',
  '```',
].join('\n');
import {
  newStandardDoc,
  nextVersion,
  renderStandardFile,
  renderWikiIndex,
  renderWikiPage,
  standardFilePath,
  standardTemplate,
  wikiSlug,
  type StandardDoc,
} from './standards';

interface FakeMr {
  project_id: number;
  iid: number;
  state: string;
  title: string;
  description: string;
  source_branch: string;
  target_branch: string;
  web_url: string;
  created: number;
  created_at: string;
  /** Demo only: merge automatically 30 seconds after creation */
  autoMerge: boolean;
}

interface FakeCommit {
  id: string;
  short_id: string;
  project_id: number;
  branch: string;
  title: string;
  author_name: string;
  created_at: string;
  paths: string[];
}

interface WikiPage {
  slug: string;
  title: string;
  content: string;
}

interface Db {
  seq: number;
  /** Members of every project. */
  users: GlUser[];
  /** GitLab users who are members of no project: found by /users, never assignable (GitLab drops them silently). */
  outsiders?: GlUser[];
  projects: { id: number; path_with_namespace: string; default_branch: string; web_url: string }[];
  groups: { id: number; full_path: string }[];
  issues: GlIssue[];
  notes: Record<string, GlNote[]>;
  labels: Record<number, string[]>;
  mrs: FakeMr[];
  /** "projectId:branch:path" → content */
  files: Record<string, string>;
  /** "projectId:branch" → changes made on that branch (applied to the target on merge); null content = deleted */
  changes: Record<string, { path: string; content: string | null }[]>;
  commits: FakeCommit[];
  /** "project:<id>" or "group:<id>" → pages */
  wikis: Record<string, WikiPage[]>;
  /** "projectId:secret:filename" → { type, base64 } (project uploads: pasted images, draw.io diagrams) */
  uploads?: Record<string, { type: string; data: string }>;
  /** "projectId:label" → colour given when the label was created */
  labelColors?: Record<string, string>;
  /** Epics (work items) of the architecture group and the team groups, with their child issues (capacity planner) */
  epics?: FakeEpic[];
}

interface FakeWorkItem {
  iid: number;
  title: string;
  /** Full path of the project the issue is in */
  path: string;
  state: 'OPEN' | 'CLOSED';
  labels: string[];
  assignees: string[];
  weight: number | null;
  /** Comments (the capacity planner's answers to requests) */
  notes?: string[];
}

interface FakeEpic {
  group: string;
  iid: number;
  title: string;
  labels: string[];
  /** Health status (Ultimate): onTrack, needsAttention, atRisk */
  health?: string;
  children: FakeWorkItem[];
}

const BASE = 'https://gitlab.demo.local';
const STORE_KEY = 'arch.demo-db.v11';

const users: GlUser[] = [
  { id: 1, username: 'marco', name: 'Marco' },
  { id: 2, username: 'anna.keller', name: 'Anna Keller' },
  { id: 3, username: 'jonas.weber', name: 'Jonas Weber' },
  { id: 4, username: 'sofia.ricci', name: 'Sofia Ricci' },
  { id: 5, username: 'lukas.brunner', name: 'Lukas Brunner' },
  { id: 6, username: 'priya.nair', name: 'Priya Nair' },
  { id: 7, username: 'daniel.frei', name: 'Daniel Frei' },
  { id: 8, username: 'elena.meier', name: 'Elena Meier' },
  { id: 9, username: 'tom.schmid', name: 'Tom Schmid' },
];

/** Demo topics.yml: eight decentral topics, one cross-cutting, five teams (one GitLab group each). */
export const DEMO_TOPICS_YML = `# Topics, their SMEs and each team's contacts. Read by Arch; change it through a merge request.
topics:
  - { id: architecture, name: Architecture, kind: decentral, sme: marco, categories: [architecture], round: Architecture Board, every: 14 }
  - { id: rest, name: REST services, kind: decentral, sme: marco, deputy: jonas.weber, categories: [api], round: API guild, every: 14 }
  - { id: java, name: Java, kind: decentral, sme: lukas.brunner, deputy: priya.nair, categories: [java], round: Java round, every: 14 }
  - { id: react, name: Frontends (React), kind: decentral, sme: anna.keller, categories: [react], round: Frontend round, every: 21 }
  - { id: devops, name: DevOps, kind: decentral, sme: jonas.weber, categories: [devops] }
  - { id: sre, name: SRE, kind: decentral, sme: sofia.ricci }
  - { id: ai, name: AI, kind: decentral, sme: priya.nair }
  - { id: test, name: Test management, kind: decentral, sme: elena.meier }
  - { id: vulnerabilities, name: Vulnerabilities, kind: cross-cutting, sme: daniel.frei, categories: [security] }
  - id: updates
    name: Component updates
    kind: cross-cutting
    sme: marco
    description: Java, Spring Boot and Tomcat versions of every component, against the supported versions.
    baseline:
      java: { minimum: "21", latest: "25", allowed: [{ version: "17", until: 2027-03-31 }] }
      spring-boot: { minimum: "3.5", latest: "4.0", note: latest patch within 60 days }
      tomcat: { minimum: "10.1", latest: "11.0", note: standalone (WAR) only; embedded follows Spring Boot }

teams:
  - name: Payments
    group: platform/crew-payments
    contacts: { rest: priya.nair, java: priya.nair, react: anna.keller, devops: priya.nair, sre: priya.nair, vulnerabilities: priya.nair, updates: priya.nair }
    requesters: [priya.nair]
  - name: Onboarding
    group: platform/crew-onboarding
    contacts: { rest: jonas.weber, java: jonas.weber, react: jonas.weber, devops: jonas.weber, vulnerabilities: jonas.weber, updates: jonas.weber }
    requesters: [jonas.weber]
  - name: Data
    group: platform/crew-data
    contacts: { rest: sofia.ricci, java: sofia.ricci, devops: sofia.ricci, sre: sofia.ricci, ai: sofia.ricci, vulnerabilities: sofia.ricci, updates: sofia.ricci }
    requesters: [sofia.ricci]
  - name: Cards
    group: platform/crew-cards
    contacts: { rest: anna.keller, java: anna.keller, react: anna.keller, test: elena.meier, vulnerabilities: anna.keller, updates: anna.keller }
    requesters: [anna.keller, elena.meier]   # who may ask for capacity on the request page
  - name: Lending
    group: platform/crew-lending
    contacts: { rest: tom.schmid, java: tom.schmid, devops: tom.schmid, vulnerabilities: tom.schmid, updates: tom.schmid }
    requesters: [tom.schmid]

# Capacity planner: the architecture team (SMEs and deputies), days per increment and the reserve for routine work.
capacity:
  group: architecture
  reserve: 30%
  people:
    - { user: marco, days: 60, reserve: 40% }
    - { user: lukas.brunner, days: 60 }
    - { user: anna.keller, days: 60 }
    - { user: jonas.weber, days: 60 }
    - { user: sofia.ricci, days: 40 }
    - { user: priya.nair, days: 60 }
    - { user: daniel.frei, days: 60 }
    - { user: tom.schmid, days: 30 }
`;

// Absences (v0.24): stored as Arch writes them after an import.
const DEMO_ABSENCES_YML = `# Absences of the architecture team, imported by Arch from the HR export.
imported: 2026-11-20
absences:
  - user: anna.keller
    type: Vacation
    start: 2027-02-15
    end: 2027-02-19
  - user: daniel.frei
    type: Training
    start: 2027-03-01
    end: 2027-03-03
    half: start
    comment: Kafka summit
`;

const pom = (o: { boot?: string; java: string; war?: boolean; tomcat?: string }) => `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
${o.boot ? `  <parent>\n    <groupId>org.springframework.boot</groupId>\n    <artifactId>spring-boot-starter-parent</artifactId>\n    <version>${o.boot}</version>\n  </parent>\n` : ''}  <artifactId>service</artifactId>
${o.war ? '  <packaging>war</packaging>\n' : ''}  <properties>
    <java.version>${o.java}</java.version>
${o.tomcat ? `    <tomcat.version>${o.tomcat}</tomcat.version>\n` : ''}  </properties>
</project>
`;
const gradle = (o: { boot: string; java: string; kts?: boolean }) =>
  o.kts
    ? `plugins {\n  java\n  id("org.springframework.boot") version "${o.boot}"\n}\n\njava {\n  toolchain { languageVersion = JavaLanguageVersion.of(${o.java}) }\n}\n`
    : `plugins {\n  id 'java'\n  id 'org.springframework.boot' version '${o.boot}'\n}\n\njava {\n  sourceCompatibility = '${o.java}'\n}\n`;

/** Build files of the teams' components, by project name. */
const BUILD_FILES: Record<string, [file: string, content: string]> = {
  'payments-api': ['pom.xml', pom({ boot: '3.5.3', java: '21' })],
  'payment-callbacks': ['build.gradle.kts', gradle({ boot: '3.3.5', java: '17', kts: true })],
  ledger: ['pom.xml', pom({ java: '17', war: true, tomcat: '9.0.85' })],
  'onboarding-web': ['package.json', '{ "name": "onboarding-web", "dependencies": { "react": "^19.0.0" } }\n'],
  'kyc-service': ['build.gradle', gradle({ boot: '4.0.1', java: '25' })],
  'data-pipeline': ['pom.xml', pom({ boot: '3.4.1', java: '21' })],
  'reporting-api': ['build.gradle', gradle({ boot: '3.5.7', java: '21' })],
  'cards-api': ['pom.xml', pom({ boot: '4.0.0', java: '25' })],
  'cards-statements': ['pom.xml', pom({ boot: '3.2.4', java: '17' })],
  'cards-limits': ['build.gradle.kts', gradle({ boot: '3.5.0', java: '21', kts: true })],
  'lending-api': ['pom.xml', pom({ boot: '3.3.2', java: '21' })],
  'loan-calculator': ['pom.xml', pom({ java: '21', war: true, tomcat: '10.1.30' })],
};

/** Each team's components: the projects in its group. */
const TEAM_PROJECTS: Record<string, string[]> = {
  'platform/crew-payments': ['payments-api', 'payment-callbacks', 'ledger'],
  'platform/crew-onboarding': ['onboarding-web', 'kyc-service'],
  'platform/crew-data': ['data-pipeline', 'reporting-api'],
  'platform/crew-cards': ['cards-api', 'cards-statements', 'cards-limits'],
  'platform/crew-lending': ['lending-api', 'loan-calculator'],
};

const STD = 12;
const STD_WEB = `${BASE}/architecture/standards`;

function emptyDb(): Db {
  return {
    seq: 1000,
    users,
    projects: [
      { id: 11, path_with_namespace: 'architecture/follow-ups', default_branch: 'main', web_url: `${BASE}/architecture/follow-ups` },
      { id: STD, path_with_namespace: 'architecture/standards', default_branch: 'main', web_url: STD_WEB },
      ...Object.entries(TEAM_PROJECTS).flatMap(([group, names], g) =>
        names.map((name, n) => ({ id: 100 + g * 10 + n, path_with_namespace: `${group}/${name}`, default_branch: 'main', web_url: `${BASE}/${group}/${name}` })),
      ),
    ],
    groups: [{ id: 20, full_path: 'architecture' }, ...Object.keys(TEAM_PROJECTS).map((full_path, n) => ({ id: 30 + n, full_path }))],
    issues: [],
    notes: {},
    labels: { 11: LABEL_DEFS.map((l) => l.name), [STD]: [] },
    mrs: [],
    files: {},
    changes: {},
    commits: [],
    wikis: { [`project:${STD}`]: [], 'group:20': [] },
  };
}

const CATS: Record<string, string> = { api: 'API', react: 'React', devops: 'DevOps', security: 'Security & vulnerabilities' };

function seedStandards(db: Db, today: string): Record<string, StandardDoc> {
  const d = (n: number) => addDays(today, -n);
  const api10 = newStandardDoc(
    { id: 'api-error-format', title: 'API error format (RFC 7807)', category: 'api', tags: ['rest', 'errors'], owner: 'marco' },
    standardTemplate('API error format (RFC 7807)', 'Clients need one predictable error shape across all public REST APIs.').replace(
      '- Teams **MUST** …\n- Teams **SHOULD** …',
      '- Public REST APIs **MUST** return `application/problem+json` for every 4xx and 5xx response.\n- Responses **MUST** include `type`, `title` and `status`; **SHOULD** include `detail` and `instance`.',
    ),
    d(40),
  );
  const api11 = nextVersion(api10, { kind: 'minor', note: 'Clarified that validation errors list fields in `errors[]`', date: d(10) });
  const react10 = newStandardDoc(
    { id: 'react-state-management', title: 'React state management', category: 'react', tags: ['frontend', 'state'], owner: 'anna.keller' },
    standardTemplate('React state management', 'Keep server state and UI state apart so caching and refetching stay predictable.'),
    d(30),
  );
  const ops10 = newStandardDoc(
    { id: 'container-image-baseline', title: 'Container image baseline', category: 'devops', tags: ['docker', 'ci'], owner: 'lukas.brunner' },
    standardTemplate('Container image baseline', 'Every service image starts from an approved, regularly patched base.'),
    d(60),
  );
  const ops20 = nextVersion(ops10, { kind: 'major', note: 'Distroless base images required; Alpine no longer allowed', date: d(3) });
  const sec10 = newStandardDoc(
    { id: 'dependency-vulnerability-sla', title: 'Dependency vulnerability SLA', category: 'security', tags: ['cve', 'sla'], owner: 'marco' },
    standardTemplate('Dependency vulnerability SLA', 'Known vulnerabilities in dependencies are fixed within a fixed time per severity.'),
    d(20),
  );
  let n = 0;
  const commit = (doc: StandardDoc, date: string, title: string) => {
    const path = standardFilePath('standards', doc.meta.category, doc.meta.id);
    db.files[`${STD}:main:${path}`] = renderStandardFile(doc);
    const id = `c0ffee${String(++n).padStart(2, '0')}deadbeef`;
    db.commits.push({ id, short_id: id.slice(0, 8), project_id: STD, branch: 'main', title, author_name: 'Marco', created_at: `${date}T10:00:00Z`, paths: [path] });
  };
  commit(api10, d(40), 'Add standard API error format (RFC 7807) v1.0');
  commit(api11, d(10), 'Update standard API error format (RFC 7807) v1.1');
  commit(react10, d(30), 'Add standard React state management v1.0');
  commit(ops10, d(60), 'Add standard Container image baseline v1.0');
  commit(ops20, d(3), 'Update standard Container image baseline v2.0');
  commit(sec10, d(20), 'Add standard Dependency vulnerability SLA v1.0');

  // Wiki: up to date except the container baseline, still on 1.0 (merged three days ago, not published yet).
  const page = (doc: StandardDoc) => {
    const path = standardFilePath('standards', doc.meta.category, doc.meta.id);
    const slug = wikiSlug('standards', doc.meta.category, doc.meta.id);
    return {
      slug,
      title: slug,
      content: renderWikiPage(doc, {
        categoryLabel: CATS[doc.meta.category],
        sourceUrl: `${STD_WEB}/-/blob/main/${path}`,
        historyUrl: `${STD_WEB}/-/commits/main/${path}`,
      }),
    };
  };
  db.wikis[`project:${STD}`] = [
    page(api11),
    page(react10),
    page(ops10),
    page(sec10),
    { slug: 'standards', title: 'standards', content: renderWikiIndex([api11, react10, ops10, sec10], 'standards', (k) => CATS[k] ?? k) },
  ];

  // An open change in review: React state management 1.1.
  const react11 = nextVersion(react10, { kind: 'minor', note: 'Recommend TanStack Query for server state', date: d(1) });
  const branch = 'standard/react-state-management-1-1-demo';
  const rpath = standardFilePath('standards', 'react', 'react-state-management');
  db.changes[`${STD}:${branch}`] = [{ path: rpath, content: renderStandardFile(react11) }];
  db.files[`${STD}:${branch}:${rpath}`] = renderStandardFile(react11);
  db.mrs.push({
    project_id: STD,
    iid: 1,
    state: 'opened',
    title: 'Standard: React state management v1.1',
    description: `**Change:** Recommend TanStack Query for server state\n\n<!-- arch:proposal id=react-state-management version=1.1 kind=change -->`,
    source_branch: branch,
    target_branch: 'main',
    web_url: `${STD_WEB}/-/merge_requests/1`,
    created: Date.now(),
    created_at: `${d(1)}T09:00:00Z`,
    autoMerge: false,
  });
  return { api11, ops20 };
}

export function seedDb(today = todayIso(), opts: { labels?: boolean } = { labels: true }): Db {
  const db = emptyDb();
  if (!opts.labels) db.labels[11] = [];
  const u = (name: string) => users.find((x) => x.username === name)!;
  let iid = 0;
  const mk = (p: {
    title: string;
    labels: string[];
    assignee?: string;
    author?: string;
    due?: number | null;
    closed?: boolean;
    desc?: string;
    ago?: number;
  }) => {
    iid++;
    const created = `${addDays(today, -(p.ago ?? 3))}T09:00:00Z`;
    const issue: GlIssue = {
      id: 5000 + iid,
      iid,
      project_id: 11,
      title: p.title,
      description: p.desc ?? '',
      state: p.closed ? 'closed' : 'opened',
      labels: p.labels,
      assignees: p.assignee ? [u(p.assignee)] : [],
      author: u(p.author ?? 'marco'),
      due_date: p.due === undefined || p.due === null ? null : addDays(today, p.due),
      created_at: created,
      updated_at: created,
      closed_at: p.closed ? created : null,
      web_url: `${BASE}/architecture/follow-ups/-/issues/${iid}`,
      user_notes_count: 0,
    };
    db.issues.push(issue);
    return issue;
  };
  const docs = seedStandards(db, today);
  db.files[`${STD}:main:topics.yml`] = DEMO_TOPICS_YML;
  db.files['11:main:plans/absences.yml'] = DEMO_ABSENCES_YML;
  for (const p of db.projects) {
    const f = BUILD_FILES[p.path_with_namespace.split('/').pop()!];
    if (f) db.files[`${p.id}:main:${f[0]}`] = f[1];
  }

  const m1 = mk({
    title: 'Architecture Board (' + addDays(today, -6) + ')',
    labels: [LABELS.meeting],
    closed: true,
    ago: 6,
    desc: `**Date:** ${addDays(today, -6)}  \n**Attendees:** Anna, Jonas, Sofia, Lukas\n\n## Notes\n\nDiscussed async messaging and API error formats.\n`,
  });
  const m2 = mk({
    title: 'Payments crew sync (' + addDays(today, -2) + ')',
    labels: [LABELS.meeting],
    closed: true,
    ago: 2,
    desc: `**Date:** ${addDays(today, -2)}  \n**Attendees:** Jonas, Priya\n\n## Notes\n\nGateway migration status.\n`,
  });
  const from = (m: GlIssue) => (d: string) => setMarker(`From meeting #${m.iid}\n\n${d}`.trim(), 'meeting', String(m.iid));
  mk({ title: 'Use Kafka for all async domain events', labels: [LABELS.decision, 'topic::architecture'], closed: true, ago: 6, desc: from(m1)('RabbitMQ stays only for legacy integrations until 2027.') });
  mk({ title: 'Public APIs return RFC 7807 problem+json errors', labels: [LABELS.decision, 'topic::rest'], closed: true, ago: 6, desc: from(m1)('') });
  mk({ title: 'Payments keeps its own Postgres cluster', labels: [LABELS.decision], closed: true, ago: 2, desc: from(m2)('Revisit when the shared platform DB offers PITR.') });
  mk({
    title: 'Write ADR for Kafka adoption',
    labels: [LABELS.action, 'topic::architecture'],
    assignee: 'marco',
    due: -1,
    ago: 6,
    desc: from(m1)(
      `## Scope\n\nRecord the decision #${m2.iid + 1} as an ADR before the next board.\n\n- [x] Context and options (Kafka, RabbitMQ, SNS)\n- [ ] Consequences for @sofia.ricci's inventory services\n- [ ] Migration plan for legacy integrations`,
    ),
  });
  mk({ title: 'Share load-test results of the new gateway', labels: [LABELS.action, 'topic::rest', 'topic:sre'], assignee: 'jonas.weber', due: -2, ago: 6, desc: from(m1)('') });
  mk({ title: 'Inventory services still on RabbitMQ', labels: [LABELS.action, 'topic::architecture'], assignee: 'sofia.ricci', due: 2, ago: 6, desc: from(m1)('') });
  mk({ title: 'Migrate payment-callbacks to the new API gateway', labels: [LABELS.action, 'topic::rest', 'topic:devops'], assignee: 'priya.nair', due: 5, ago: 2, desc: from(m2)(GATEWAY_FLOW) });
  mk({ title: "Review Priya's gateway migration plan", labels: [LABELS.action], assignee: 'marco', due: 0, ago: 2, desc: from(m2)('') });
  mk({ title: 'Book slot at the next Tech Council for the API guidelines', labels: [LABELS.action], assignee: 'marco', due: 9, ago: 1 });
  mk({ title: 'Confirm budget for the observability POC', labels: [LABELS.action, 'topic::sre'], assignee: 'lukas.brunner', due: 12, ago: 4 });

  // Adoption cycle for API error format v1.0 (Payments done, Onboarding overdue, Data in progress), and v2.0 of the container baseline.
  const adopt = (doc: StandardDoc, version: string, team: string, handle: string, who: string, due: number, closed = false, ago = 30) =>
    mk({
      title: adoptionTitle(doc.meta.title, version, team),
      labels: [LABELS.adoption],
      assignee: who,
      due,
      closed,
      ago,
      desc: adoptionDescription({
        stdId: doc.meta.id,
        stdTitle: doc.meta.title,
        version,
        categoryLabel: CATS[doc.meta.category],
        wikiUrl: `${STD_WEB}/-/wikis/${wikiSlug('standards', doc.meta.category, doc.meta.id)}`,
        team,
        teamHandle: handle,
        responsible: who,
        due: addDays(today, due),
        changes: [],
        firstAdoption: true,
      }),
    });
  adopt(docs.api11, '1.0', 'Payments', '@platform/crew-payments', 'priya.nair', -12, true);
  adopt(docs.api11, '1.0', 'Onboarding', '@platform/crew-onboarding', 'jonas.weber', -3);
  adopt(docs.api11, '1.0', 'Data', '@platform/crew-data', 'sofia.ricci', 10);
  adopt(docs.ops20, '2.0', 'Payments', '@platform/crew-payments', 'priya.nair', 20, false, 2);
  mk({ title: 'Old: document service ownership', labels: [LABELS.action], assignee: 'anna.keller', due: -10, closed: true, ago: 15 });

  // Topics: a Java round, a vulnerability campaign and a Java initiative (each with one issue per team).
  const java = mk({
    title: 'Java round (' + addDays(today, -8) + ')',
    labels: [LABELS.meeting, 'topic::java'],
    closed: true,
    ago: 8,
    desc: `**Date:** ${addDays(today, -8)}  \n**Attendees:** Lukas, Priya, Jonas, Sofia, Anna, Tom\n\n## Notes\n\nJava 21 migration status per team; virtual threads pilot.\n`,
  });
  mk({ title: 'Collect Java 21 blockers per team', labels: [LABELS.action, 'topic::java'], assignee: 'lukas.brunner', due: 6, ago: 8, desc: from(java)('') });
  const campaign = (o: {
    title: string;
    lead: string;
    related: string[];
    who: string;
    due: number;
    ago: number;
    severity?: string;
    link?: string;
    text: string;
    teams: [team: string, group: string, contact: string, state: 'open' | 'fixed' | 'not-affected', due?: number, components?: string[]][];
    check?: { tech: Tech; minimum: string };
  }) => {
    const labels = [`topic::${o.lead}`, ...o.related.map((r) => `topic:${r}`), ...(o.severity ? [`severity::${o.severity}`] : [])];
    const parent = mk({
      title: o.title,
      labels: [LABELS.campaign, ...labels],
      assignee: o.who,
      due: o.due,
      ago: o.ago,
      desc: (() => {
        const d = campaignDescription({ text: o.text, severity: o.severity as Severity | undefined, link: o.link });
        return o.check ? setMarker(d, 'check', `${o.check.tech}:${o.check.minimum}`) : d;
      })(),
    });
    const list: string[] = [];
    for (const [team, group, contact, state, due, comps] of o.teams) {
      const it = mk({
        title: `${team}: ${o.title}`,
        labels: [LABELS.campaignTeam, ...labels],
        assignee: contact,
        due: due ?? o.due,
        ago: o.ago,
        closed: state !== 'open',
        desc: teamIssueDescription({
          campaignIid: parent.iid,
          text: o.text,
          team,
          contact,
          due: addDays(today, due ?? o.due),
          components: comps ?? TEAM_PROJECTS[group],
          link: o.link,
          check: o.check,
          paths: comps?.map((c) => `${group}/${c}`),
        }),
      });
      if (state === 'not-affected') it.description = setMarker(it.description ?? '', 'outcome', 'not-affected');
      list.push(`- #${it.iid} ${team} → @${contact}`);
    }
    parent.description = `${(parent.description ?? '').trimEnd()}\n\n### Teams\n\n${list.join('\n')}\n`;
  };
  campaign({
    title: 'Upgrade jackson-databind to the patched release',
    lead: 'vulnerabilities',
    related: ['java', 'rest'],
    who: 'daniel.frei',
    due: -5,
    ago: 12,
    severity: 'high',
    link: 'https://github.com/advisories?query=jackson-databind',
    text: '## Why\n\nA deserialization flaw in jackson-databind lets crafted JSON run code on the server.\n\n## What to do\n\n- [ ] Upgrade jackson-databind to the patched release in every service\n- [ ] Deploy to production',
    teams: [
      ['Payments', 'platform/crew-payments', 'priya.nair', 'fixed'],
      ['Onboarding', 'platform/crew-onboarding', 'jonas.weber', 'open'],
      ['Data', 'platform/crew-data', 'sofia.ricci', 'not-affected'],
      ['Cards', 'platform/crew-cards', 'anna.keller', 'open'],
      ['Lending', 'platform/crew-lending', 'tom.schmid', 'open', 4],
    ],
  });
  campaign({
    title: 'Migrate services to Java 21',
    lead: 'java',
    related: ['devops'],
    who: 'lukas.brunner',
    due: 60,
    ago: 20,
    text: '## Why\n\nJava 17 support ends for our runtime images next year.\n\n## What to do\n\n- [ ] Build and test on Java 21\n- [ ] Switch the base image to the Java 21 runtime',
    teams: [
      ['Payments', 'platform/crew-payments', 'priya.nair', 'fixed'],
      ['Onboarding', 'platform/crew-onboarding', 'jonas.weber', 'open'],
      ['Data', 'platform/crew-data', 'sofia.ricci', 'open'],
      ['Cards', 'platform/crew-cards', 'anna.keller', 'open', -4],
      ['Lending', 'platform/crew-lending', 'tom.schmid', 'open'],
    ],
  });
  campaign({
    title: 'Move WAR apps off Tomcat 9',
    lead: 'updates',
    related: ['java', 'devops'],
    who: 'marco',
    due: 85,
    ago: 9,
    check: { tech: 'tomcat', minimum: '10.1' },
    text: '## Why\n\nTomcat 9 is out of support for our platform.\n\n## What to do\n\n- [ ] Move standalone (WAR) deployments to Tomcat 10.1 or later (Jakarta EE namespaces)',
    teams: [
      ['Payments', 'platform/crew-payments', 'priya.nair', 'open', undefined, ['ledger']],
      ['Lending', 'platform/crew-lending', 'tom.schmid', 'fixed', undefined, ['loan-calculator']],
    ],
  });
  // Early capacity requests (v0.22): teams that need us before they have an epic, from the issue template.
  const early = (title: string, author: string, form: string, ago: number) =>
    mk({ title, labels: ['capacity-request'], author, ago, desc: `${form}\n\n## What you need\n\n${title}.\n` });
  early('Security architecture for the open banking API', 'priya.nair', `Team: Payments\nQuarter: ${quarter(today, 2)}\nDays: 15\nWho: Vulnerabilities\nLink: (your epic or roadmap item, if there is one)`, 2);
  early('LLM vendor evaluation for customer insights', 'sofia.ricci', `Team: Data\nQuarter: ${quarter(today, 1)}\nDays: 10\nWho: @priya.nair`, 4);
  early('Help with the mobile app architecture', 'anna.keller', 'Team: Cards\nQuarter: next year\nDays: a few\nWho: Mobile', 1);
  // Answered and closed (v0.25): shown to the Cards team on the request page.
  mk({ title: 'Kafka topic naming review', labels: ['capacity-request', 'arch::declined'], author: 'elena.meier', ago: 20, closed: true, desc: `<!-- arch:capacity-request -->\nTeam: Cards\nQuarter: ${quarter(today, 0)}\nDays: 2\nWho: Architecture\n\n## What you need\n\nA review of our topic names.\n` });
  db.seq = 2000;
  db.issues.forEach((i) => (db.notes[`11:${i.iid}`] = []));
  const note = (title: string, who: string, body: string, daysAgo: number, system = false) => {
    const i = db.issues.find((x) => x.title === title)!;
    db.notes[`11:${i.iid}`].unshift({ id: ++db.seq, body, author: u(who), created_at: `${addDays(today, -daysAgo)}T10:00:00Z`, system });
    if (!system) i.user_notes_count++;
  };
  note('Write ADR for Kafka adoption', 'marco', 'changed the description', 5, true);
  note('Write ADR for Kafka adoption', 'marco', `changed due date to ${addDays(today, -1)}`, 4, true);
  note('Write ADR for Kafka adoption', 'marco', "Follow-up moved: waiting for the platform team's numbers.", 4);
  note('Write ADR for Kafka adoption', 'sofia.ricci', 'Numbers are in the capacity sheet. Two services still need a consumer group each.', 2);
  note('Share load-test results of the new gateway', 'jonas.weber', 'Running the last scenario on Thursday, results by Friday.', 3);
  note('Kafka topic naming review', 'marco', "<!-- arch:request=declined -->\nThe architecture team can't take this on: the event naming standard covers it. Ask us in the weekly office hours if something is unclear.", 18);
  db.epics = seedEpics(today);
  return db;
}

/** "26Q4" for a date, and n quarters later (the fake can't import capacity.ts helpers without a cycle, so it repeats them). */
function quarter(today: string, n: number): string {
  const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 1);
  const q = (d.getFullYear() % 100) * 4 + Math.floor(d.getMonth() / 3) + n;
  return `${String(Math.floor(q / 4)).padStart(2, '0')}Q${(q % 4) + 1}`;
}

/**
 * Epics for the capacity planner, relative to today's increment (0 = current): our initiatives in `architecture`,
 * the teams' epics in their groups, child issues in each group's Commons project. Status codes: n = not started,
 * p = in progress (status::In Progress), d = done (closed, status::Done), x = dropped (closed without it).
 */
function seedEpics(today: string): FakeEpic[] {
  type Child = [title: string, who: string, weight: number | null, st: 'n' | 'p' | 'd' | 'x'];
  const E: [group: string, inc: number, title: string, children: Child[]][] = [
    // ---- our initiatives ----
    ['architecture', 0, 'Event-driven integration (Kafka)', [
      ['Consumer group guideline', 'lukas.brunner', 8, 'p'], ['Kafka schema registry standard', 'lukas.brunner', 6, 'n'],
      ['Event catalogue in the wiki', 'marco', 4, 'd'], ['Kafka on the platform: runbook', 'jonas.weber', 6, 'n'],
    ]],
    ['architecture', 0, 'API error format v2 rollout', [
      ['Error format v2: migration guide', 'marco', 6, 'n'], ['API error format v2 linter rule', 'tom.schmid', 4, 'p'],
      ['Review error format v2 adoption', 'marco', 5, 'p'],
    ]],
    ['architecture', 0, 'Container image hardening', [
      ['Image hardening: base images', 'jonas.weber', 8, 'n'], ['Image scanning policy', 'daniel.frei', 12, 'p'],
      ['Hardening exceptions process', 'daniel.frei', 10, 'n'], ['Distroless pilot', 'daniel.frei', 8, 'd'],
    ]],
    ['architecture', 0, 'AI coding assistant guidelines', [
      ['AI coding assistant guidelines', 'priya.nair', 10, 'n'], ['Prompt hygiene for frontends', 'anna.keller', 8, 'n'],
    ]],
    ['architecture', 0, 'Tomcat 9 off-boarding', [['Tomcat 9 off-boarding: inventory', 'marco', 6, 'n'], ['SRE checklist for WAR apps', 'sofia.ricci', 6, 'p']]],
    ['architecture', -1, 'Observability baseline', [
      ['Tracing headers standard', 'sofia.ricci', 8, 'd'], ['Dashboards per domain', 'sofia.ricci', 6, 'd'], ['Log retention review', 'jonas.weber', 4, 'x'],
      ['Consumer lag alerting', 'lukas.brunner', 6, 'd'], ['OpenTelemetry collector setup', 'jonas.weber', 10, 'p'],
    ]],
    ['architecture', 1, 'Event-driven integration (Kafka), part 2', [['Outbox pattern standard', 'lukas.brunner', 8, 'n'], ['Kafka cost review', 'marco', 4, 'n']]],
    ['architecture', 1, 'Frontend architecture refresh', [['Micro-frontends decision', 'anna.keller', 12, 'n'], ['Design tokens standard', 'anna.keller', null, 'n']]],
    ['architecture', 2, 'Zero-trust networking', [['Service mesh evaluation', 'daniel.frei', 15, 'n'], ['mTLS rollout plan', 'jonas.weber', 10, 'n']]],
    // ---- other teams ----
    ['platform/crew-payments', 0, 'Java 21 everywhere', [['Java 21 migration support', 'lukas.brunner', 12, 'p'], ['Virtual threads spike', 'lukas.brunner', 3, 'd']]],
    ['platform/crew-payments', 0, 'Instant payouts', [
      ['Payout API contract review', 'marco', 3, 'n'], ['Release train for Payments', 'jonas.weber', 14, 'p'], ['Payout SLOs', 'sofia.ricci', 6, 'n'],
      ['Implement payout endpoint', 'priya.nair', null, 'n'],
    ]],
    ['platform/crew-onboarding', 0, 'Self-service onboarding v2', [
      ['Spring Boot 3.4 upgrade review', 'lukas.brunner', 9, 'n'], ['REST guideline for Onboarding v2', 'marco', 9, 'p'],
      ['Pipeline template for blue/green', 'jonas.weber', null, 'n'], ['Onboarding UI review', 'anna.keller', 6, 'p'],
    ]],
    ['platform/crew-data', 0, 'Nightly settlement rewrite', [
      ['Batch framework choice', 'lukas.brunner', 8, 'n'], ['Runner autoscaling', 'jonas.weber', 8, 'n'], ['Model registry for Data', 'priya.nair', 9, 'n'],
      ['GraphQL gateway evaluation', 'marco', 4, 'x'], ['Settlement SLOs', 'sofia.ricci', 6, 'd'],
    ]],
    ['platform/crew-cards', 0, 'Tokenisation', [
      ['Card vault Java client', 'lukas.brunner', 8, 'n'], ['API contract review: tokenisation', 'marco', 3, 'n'],
      ['Pipeline audit Cards', 'jonas.weber', 6, 'd'], ['Chatbot PoC review', 'priya.nair', 3, 'x'], ['Cards frontend review', 'anna.keller', 8, 'n'],
      ['Threat model for the card vault', 'daniel.frei', 8, 'p'],
    ]],
    ['platform/crew-lending', 0, 'Test automation', [
      ['Testcontainers rollout', 'lukas.brunner', null, 'n'], ['Feature store review', 'priya.nair', 12, 'p'], ['SBOM in CI', 'jonas.weber', 6, 'd'],
      ['Lending REST review', 'tom.schmid', 6, 'n'], ['Loan UI accessibility review', 'anna.keller', null, 'n'],
    ]],
    ['platform/crew-payments', -1, 'Payment callbacks', [['Callback retry design', 'lukas.brunner', 10, 'd'], ['Callbacks gateway cut-over', 'marco', 6, 'd'], ['Contract tests', 'tom.schmid', 5, 'd']]],
    ['platform/crew-cards', -1, 'Statements', [['Statements batch review', 'lukas.brunner', 8, 'd'], ['PDF rendering choice', 'anna.keller', 6, 'x']]],
    ['platform/crew-payments', 1, 'Instant payouts, phase 2', [['Payout fraud checks design', 'daniel.frei', 10, 'n'], ['Payout capacity test', 'sofia.ricci', 8, 'n']]],
    ['platform/crew-data', 1, 'Customer insights platform', [['Guidance on LLM vendor evaluation', 'priya.nair', 8, 'n'], ['Data contracts standard', 'lukas.brunner', 10, 'n']]],
    ['platform/crew-onboarding', 1, 'KYC provider switch', [['KYC API review', 'marco', 5, 'n'], ['KYC pipeline', 'jonas.weber', 8, 'n']]],
    ['platform/crew-lending', 2, 'Cloud migration', [['Security architecture for the cloud move', 'daniel.frei', 18, 'n'], ['Landing zone review', 'jonas.weber', 12, 'n']]],
    ['platform/crew-cards', 3, 'Cards in the cloud', [['Cards cloud readiness review', 'lukas.brunner', 4, 'n']]],
  ];
  let iid = 0;
  const per: Record<string, number> = {};
  // Requests already answered (v0.21): the rest of the other teams' open issues wait for an answer.
  const ANSWERED: Record<string, string> = {
    'Java 21 migration support': 'arch::accepted',
    'Release train for Payments': 'arch::accepted',
    'Threat model for the card vault': 'arch::accepted',
    'Feature store review': 'arch::accepted',
    'Onboarding UI review': 'arch::accepted',
    'REST guideline for Onboarding v2': 'arch::accepted',
    'KYC API review': 'arch::planning',
  };
  const HEALTH: Record<string, string> = {
    'Event-driven integration (Kafka)': 'onTrack',
    'API error format v2 rollout': 'onTrack',
    'Container image hardening': 'needsAttention',
    'Tomcat 9 off-boarding': 'atRisk',
  };
  return E.map(([group, inc, title, children]) => ({
    group,
    iid: ++iid,
    title,
    ...(group === 'architecture' && inc === 0 && HEALTH[title] ? { health: HEALTH[title] } : {}),
    labels: [`Increment::${quarter(today, inc)}`],
    children: children.map(([t, who, weight, st]) => ({
      iid: (per[group] = (per[group] ?? 0) + 1),
      title: t,
      path: `${group}/commons`,
      state: st === 'd' || st === 'x' ? 'CLOSED' : 'OPEN',
      labels: [
        ...(st === 'p' ? ['status::In Progress'] : st === 'd' ? ['status::Done'] : st === 'x' ? ['status::Ready'] : ['status::Backlog']),
        ...(ANSWERED[t] ? [ANSWERED[t]] : []),
      ],
      assignees: [who],
      weight,
    })),
  }));
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function page<T>(list: T[], q: URLSearchParams) {
  const per = Number(q.get('per_page') ?? 20);
  const pg = Number(q.get('page') ?? 1);
  return json(list.slice((pg - 1) * per, pg * per), 200, { 'x-next-page': pg * per < list.length ? String(pg + 1) : '' });
}

/** `as`: the signed-in user (default: the first, Marco); the request page's demo signs in as someone from a team. */
export function createFakeGitLab(initial?: Db, persist = false, opts: { as?: string } = {}) {
  const db: Db = initial ?? loadPersisted() ?? seedDb();
  const save = () => {
    if (!persist) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(db));
    } catch {
      /* ignore */
    }
  };
  const proj = (idOrPath: string) => {
    const dec = decodeURIComponent(idOrPath);
    return db.projects.find((p) => String(p.id) === dec || p.path_with_namespace === dec);
  };
  const me = (opts.as && db.users.find((u) => u.username === opts.as)) || db.users[0];

  /** Apply a merge request's branch changes to its target branch. */
  const merge = (pid: number, iid: number) => {
    const mr = db.mrs.find((x) => x.project_id === pid && x.iid === iid);
    if (!mr || mr.state !== 'opened') return;
    for (const c of db.changes[`${pid}:${mr.source_branch}`] ?? []) {
      const key = `${pid}:${mr.target_branch}:${c.path}`;
      if (c.content === null) delete db.files[key];
      else db.files[key] = c.content;
    }
    for (const c of db.commits) if (c.project_id === pid && c.branch === mr.source_branch) c.branch = mr.target_branch;
    mr.state = 'merged';
    save();
  };
  const maybeAutoMerge = (mr: FakeMr) => {
    if (mr.autoMerge && mr.state === 'opened' && Date.now() - mr.created > 30000) merge(mr.project_id, mr.iid);
  };
  const mrJson = (mr: FakeMr) => ({ ...mr, description: mr.description });

  const wikiKey = (kind: string, idOrPath: string): string | null => {
    const dec = decodeURIComponent(idOrPath);
    if (kind === 'projects') {
      const p = proj(idOrPath);
      return p ? `project:${p.id}` : null;
    }
    const g = db.groups.find((x) => String(x.id) === dec || x.full_path === dec);
    return g ? `group:${g.id}` : null;
  };

  /** Answers the app's GraphQL: the capacity planner's (ArchIncrementEpics, epic notes) and the request page's (v0.25). */
  const graphql = (query: string, vars: Record<string, unknown>) => {
    // The request page (v0.25.1): names of several users at once.
    if (/query ArchUsers/.test(query)) {
      const want = ((vars.usernames as string[]) ?? []).map((x) => x.toLowerCase());
      return { data: { users: { nodes: [...db.users, ...(db.outsiders ?? [])].filter((x) => want.includes(x.username.toLowerCase())).map((x) => ({ username: x.username, name: x.name })) } } };
    }
    // The request page (v0.25): capacity requests in the follow-ups project, labelled or written by the person, with their comments.
    if (/query ArchCapacityRequests/.test(query)) {
      const p = proj(String(vars.project ?? ''));
      if (!p) return { data: { project: null } };
      const node = (i: GlIssue) => ({
        iid: String(i.iid),
        title: i.title,
        webUrl: i.web_url,
        state: i.state,
        createdAt: i.created_at,
        description: i.description,
        author: { username: i.author.username, name: i.author.name },
        labels: { nodes: i.labels.map((title) => ({ title })) },
        notes: {
          nodes: [...(db.notes[`${p.id}:${i.iid}`] ?? [])]
            .reverse()
            .map((n) => ({ body: n.body, system: n.system, createdAt: n.created_at, author: { username: n.author.username, name: n.author.name } })),
        },
      });
      const all = db.issues.filter((i) => i.project_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
      return {
        data: {
          project: {
            labelled: { nodes: all.filter((i) => i.labels.includes('capacity-request')).slice(0, 100).map(node) },
            mine: { nodes: all.filter((i) => i.author.username === vars.me).slice(0, 100).map(node) },
          },
        },
      };
    }
    // Quarter Planning (v0.23): a note with quick actions on an epic, and reading an epic's labels back.
    const epicByGid = (gid: unknown) => (db.epics ?? []).find((e) => `gid://gitlab/WorkItem/${1000 + e.iid}` === gid);
    if (/mutation ArchEpicNote/.test(query)) {
      const e = epicByGid(vars.id);
      if (!e) return { data: { createNote: null }, errors: [{ message: "The resource that you are attempting to access does not exist or you don't have permission to perform this action" }] };
      for (const m of String(vars.body).matchAll(/^\/label ~"([^"]+)"\s*$/gm)) {
        const l = m[1];
        const scope = l.includes('::') ? l.slice(0, l.lastIndexOf('::') + 2) : null;
        e.labels = [...e.labels.filter((x) => !scope || !x.startsWith(scope)), l];
      }
      save();
      return { data: { createNote: { errors: [], note: { id: `gid://gitlab/Note/${++db.seq}` } } } };
    }
    if (/query ArchWorkItemLabels/.test(query)) {
      const e = epicByGid(vars.id);
      return { data: { workItem: e ? { widgets: [{ labels: { nodes: e.labels.map((title) => ({ title })) } }] } : null } };
    }
    const group = String(vars.group ?? '');
    const known = db.groups.some((g) => g.full_path === group) || (db.epics ?? []).some((e) => e.group === group);
    if (!known) return { data: { currentUser: { username: me.username }, group: null } };
    const after = vars.after ? Number(vars.after) : 0;
    const out: Record<string, unknown> = {};
    for (const m of query.matchAll(/(i\d+): workItems\(types: \[EPIC\], labelName: \["([^"]+)"\], first: (\d+)/g)) {
      const all = (db.epics ?? []).filter((e) => e.group === group && e.labels.includes(m[2]));
      const first = Number(m[3]);
      const slice = all.slice(after, after + first);
      out[m[1]] = {
        pageInfo: { hasNextPage: after + first < all.length, endCursor: String(after + first) },
        nodes: slice.map((e) => ({
          id: `gid://gitlab/WorkItem/${1000 + e.iid}`,
          iid: String(e.iid),
          title: e.title,
          webUrl: `${BASE}/groups/${e.group}/-/epics/${e.iid}`,
          widgets: [
            { labels: { nodes: e.labels.map((title) => ({ title })) } },
            { healthStatus: e.health ?? null },
            {
              children: {
                nodes: e.children.map((c) => ({
                  iid: String(c.iid),
                  title: c.title,
                  webUrl: `${BASE}/${c.path}/-/issues/${c.iid}`,
                  state: c.state,
                  workItemType: { name: 'Issue' },
                  namespace: { fullPath: c.path },
                  widgets: [
                    { assignees: { nodes: c.assignees.map((username) => ({ username })) } },
                    { weight: c.weight },
                    { labels: { nodes: c.labels.map((title) => ({ title })) } },
                  ],
                })),
              },
            },
          ],
        })),
      };
    }
    return { data: { currentUser: { username: me.username }, group: out } };
  };

  const fetchFn: FetchFn = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname.replace(/^\/api\/v4/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const form = typeof FormData !== 'undefined' && init?.body instanceof FormData ? init.body : null;
    const body = init?.body && !form ? JSON.parse(String(init.body)) : {};
    const q = url.searchParams;
    let m: RegExpMatchArray | null;
    const now = new Date().toISOString();

    // ---------- GraphQL: epics (work items) by Increment label, with their child issues ----------
    if (url.pathname === '/api/graphql' && method === 'POST') return json(graphql(String(body.query ?? ''), body.variables ?? {}));

    if (path === '/user') return json(me);
    if (path === '/users') return json([...db.users, ...(db.outsiders ?? [])].filter((u) => u.username === q.get('username')));

    // ---------- wikis (project or group) ----------
    if ((m = path.match(/^\/(projects|groups)\/([^/]+)\/wikis(?:\/(.+))?$/))) {
      const key = wikiKey(m[1], m[2]);
      if (!key) return json({ message: '404 Not Found' }, 404);
      const pages = (db.wikis[key] ??= []);
      const slug = m[3] ? decodeURIComponent(m[3]) : undefined;
      if (!slug && method === 'GET') {
        const withContent = q.get('with_content') === '1' || q.get('with_content') === 'true';
        return json(pages.map((p) => ({ slug: p.slug, title: p.title, format: 'markdown', ...(withContent ? { content: p.content } : {}) })));
      }
      if (!slug && method === 'POST') {
        const s = String(body.title).trim().replace(/\s+/g, '-');
        if (pages.some((p) => p.slug === s)) return json({ message: 'Duplicate page' }, 400);
        const pg = { slug: s, title: body.title, content: body.content };
        pages.push(pg);
        save();
        return json({ ...pg, format: 'markdown' }, 201);
      }
      const pg = pages.find((p) => p.slug === slug);
      if (!pg) return json({ message: '404 Wiki Page Not Found' }, 404);
      if (method === 'GET') return json({ ...pg, format: 'markdown' });
      if (method === 'PUT') {
        if (body.content !== undefined) pg.content = body.content;
        if (body.title !== undefined) pg.title = body.title;
        save();
        return json({ ...pg, format: 'markdown' });
      }
      if (method === 'DELETE') {
        db.wikis[key] = pages.filter((p) => p !== pg);
        save();
        return new Response(null, { status: 204 });
      }
    }

    // ---------- a group's projects (a team's components) ----------
    if ((m = path.match(/^\/groups\/([^/]+)$/)) && method === 'GET') {
      const dec = decodeURIComponent(m[1]);
      const g = db.groups.find((x) => String(x.id) === dec || x.full_path === dec);
      return g ? json({ ...g, web_url: `${BASE}/groups/${g.full_path}` }) : json({ message: '404 Group Not Found' }, 404);
    }
    if ((m = path.match(/^\/groups\/([^/]+)\/projects$/)) && method === 'GET') {
      const dec = decodeURIComponent(m[1]);
      const g = db.groups.find((x) => String(x.id) === dec || x.full_path === dec);
      if (!g) return json({ message: '404 Group Not Found' }, 404);
      return page(
        db.projects.filter((x) => x.path_with_namespace.startsWith(`${g.full_path}/`)).map((x) => ({ ...x, name: x.path_with_namespace.split('/').pop() })),
        q,
      );
    }

    // ---------- a team's Commons issue (an epic's child): answers to capacity requests ----------
    if ((m = path.match(/^\/projects\/([^/]+)\/issues\/(\d+)(\/notes)?$/))) {
      const wpath = decodeURIComponent(m[1]);
      const wi = (db.epics ?? []).flatMap((e) => e.children).find((c) => c.path === wpath && c.iid === Number(m![2]));
      if (wi) {
        if (!m[3] && method === 'PUT') {
          const add = String(body.add_labels ?? '').split(',').filter(Boolean);
          const rm = String(body.remove_labels ?? '').split(',').filter(Boolean);
          // Scoped labels: adding scope::value replaces the issue's other label of that scope.
          if (body.weight !== undefined) wi.weight = body.weight === null ? null : Number(body.weight);
          const scopes = add.filter((l) => l.includes('::')).map((l) => l.slice(0, l.lastIndexOf('::') + 2));
          wi.labels = wi.labels.filter((l) => !rm.includes(l) && !scopes.some((sc) => l.startsWith(sc)));
          for (const l of add) if (!wi.labels.includes(l)) wi.labels.push(l);
          save();
          return json({ iid: wi.iid, title: wi.title, labels: wi.labels, state: wi.state === 'OPEN' ? 'opened' : 'closed' });
        }
        if (m[3] && method === 'POST') {
          // Quick actions: /unassign @user takes the person off the issue; the rest is the comment.
          const text: string[] = [];
          for (const line of String(body.body).split('\n')) {
            const un = line.match(/^\/unassign\s+@(\S+)\s*$/);
            const as = line.match(/^\/assign\s+@(\S+)\s*$/);
            if (un) wi.assignees = wi.assignees.filter((u) => u !== un[1]);
            else if (as) wi.assignees = wi.assignees.includes(as[1]) ? wi.assignees : [...wi.assignees, as[1]];
            else text.push(line);
          }
          (wi.notes ??= []).push(text.join('\n').trim());
          save();
          return json({ id: ++db.seq, body: text.join('\n').trim(), author: me, created_at: now, system: false }, 201);
        }
        if (m[3]) return json((wi.notes ?? []).map((b, n) => ({ id: n + 1, body: b, author: me, created_at: '', system: false })).reverse()); // newest first
      }
    }
    if (!(m = path.match(/^\/projects\/([^/]+)(\/.*)?$/))) return json({ message: '404 Not Found' }, 404);
    const p = proj(m[1]);
    if (!p) return json({ message: '404 Project Not Found' }, 404);
    const sub = m[2] ?? '';

    if (sub === '' && method === 'GET') return json(p);
    // ---------- project uploads ----------
    if (sub === '/uploads' && method === 'POST') {
      const file = form?.get('file');
      if (!file || typeof file === 'string') return json({ message: 'file is missing' }, 400);
      const name = (file as File).name || 'file';
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const secret = (db.seq++).toString(16).padStart(8, '0') + Math.random().toString(16).slice(2, 10).padEnd(8, '0');
      (db.uploads ??= {})[`${p.id}:${secret}:${name}`] = { type: file.type || 'application/octet-stream', data: btoa(bin) };
      save();
      const url = `/uploads/${secret}/${name}`;
      const image = /\.(svg|png|jpe?g|gif|webp)$/i.test(name);
      return json({ alt: name, url, full_path: `/-/project/${p.id}${url}`, markdown: `${image ? '!' : ''}[${name}](${url})` }, 201);
    }
    if ((m = sub.match(/^\/uploads\/([^/]+)\/([^/]+)$/)) && method === 'GET') {
      const up = db.uploads?.[`${p.id}:${decodeURIComponent(m[1])}:${decodeURIComponent(m[2])}`];
      if (!up) return json({ message: '404 Not Found' }, 404);
      const bin = atob(up.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, { status: 200, headers: { 'content-type': up.type } });
    }
    if (sub === '/members/all') {
      const query = (q.get('query') ?? '').toLowerCase();
      return json(db.users.filter((u) => u.username.includes(query) || u.name.toLowerCase().includes(query)));
    }
    if (sub === '/labels') {
      if (method === 'POST') {
        if ((db.labels[p.id] ?? []).includes(body.name)) return json({ message: 'Label already exists' }, 409);
        db.labels[p.id] = [...(db.labels[p.id] ?? []), body.name];
        if (body.color) (db.labelColors ??= {})[`${p.id}:${body.name}`] = body.color;
        save();
        return json({ name: body.name, color: body.color }, 201);
      }
      return json((db.labels[p.id] ?? []).map((name) => ({ name, color: db.labelColors?.[`${p.id}:${name}`] })));
    }
    if (sub === '/issues' && method === 'GET') {
      const state = q.get('state') ?? 'all';
      const labels = (q.get('labels') ?? '').split(',').filter(Boolean);
      const after = q.get('updated_after');
      return page(
        db.issues.filter(
          (i) =>
            i.project_id === p.id &&
            (state === 'all' || i.state === state) &&
            labels.every((l) => i.labels.includes(l)) &&
            (!after || i.updated_at >= after),
        ),
        q,
      );
    }
    if (sub === '/issues' && method === 'POST') {
      const iid = Math.max(0, ...db.issues.filter((i) => i.project_id === p.id).map((i) => i.iid)) + 1;
      const issue: GlIssue = {
        id: ++db.seq,
        iid,
        project_id: p.id,
        title: body.title,
        description: body.description ?? '',
        state: 'opened',
        labels: (body.labels ?? '').split(',').filter(Boolean),
        assignees: (body.assignee_ids ?? []).map((id: number) => db.users.find((u) => u.id === id)).filter(Boolean),
        author: me,
        due_date: body.due_date ?? null,
        created_at: now,
        updated_at: now,
        closed_at: null,
        web_url: `${p.web_url}/-/issues/${iid}`,
        user_notes_count: 0,
      };
      db.issues.push(issue);
      db.notes[`${p.id}:${iid}`] = [];
      save();
      return json(issue, 201);
    }
    if ((m = sub.match(/^\/issues\/(\d+)(\/.*)?$/))) {
      const issue = db.issues.find((i) => i.project_id === p.id && i.iid === Number(m![1]));
      if (!issue) return json({ message: '404 Issue Not Found' }, 404);
      const rest = m[2] ?? '';
      const key = `${p.id}:${issue.iid}`;
      if (rest === '' && method === 'GET') return json(issue);
      if (rest === '' && method === 'PUT') {
        const sys: string[] = [];
        if (body.title !== undefined && body.title !== issue.title) sys.push(`changed title from **${issue.title}** to **${body.title}**`);
        if (body.description !== undefined && body.description !== issue.description) sys.push('changed the description');
        if (body.due_date !== undefined && body.due_date !== issue.due_date) sys.push(body.due_date ? `changed due date to ${body.due_date}` : 'removed due date');
        if (body.assignee_ids) sys.push(body.assignee_ids.length ? `assigned to @${db.users.find((x) => x.id === body.assignee_ids[0])?.username}` : 'removed the assignee');
        if (body.state_event === 'close' && issue.state !== 'closed') sys.push('closed');
        if (body.state_event === 'reopen' && issue.state !== 'opened') sys.push('reopened');
        db.notes[key] ??= [];
        for (const b of sys) db.notes[key].unshift({ id: ++db.seq, body: b, author: me, created_at: now, system: true });
        if (body.title !== undefined) issue.title = body.title;
        if (body.description !== undefined) issue.description = body.description;
        if (body.due_date !== undefined) issue.due_date = body.due_date;
        if (body.assignee_ids) issue.assignees = body.assignee_ids.map((id: number) => db.users.find((u) => u.id === id)!).filter(Boolean);
        if (body.labels !== undefined) issue.labels = String(body.labels).split(',').filter(Boolean);
        if (body.remove_labels) {
          const rm = String(body.remove_labels).split(',');
          issue.labels = issue.labels.filter((l) => !rm.includes(l));
        }
        if (body.add_labels) {
          for (const l of String(body.add_labels).split(',')) if (!issue.labels.includes(l)) issue.labels.push(l);
        }
        if (body.state_event === 'close') {
          issue.state = 'closed';
          issue.closed_at = now;
        }
        if (body.state_event === 'reopen') {
          issue.state = 'opened';
          issue.closed_at = null;
        }
        issue.updated_at = now;
        save();
        return json(issue);
      }
      if (rest === '/notes') {
        db.notes[key] ??= [];
        if (method === 'POST') {
          const note: GlNote = { id: ++db.seq, body: body.body, author: me, created_at: now, system: false };
          db.notes[key].unshift(note);
          issue.user_notes_count++;
          issue.updated_at = now;
          save();
          return json(note, 201);
        }
        return json(db.notes[key]);
      }
      if (rest === '/links' && method === 'POST') return json({}, 201);
    }

    // ---------- repository ----------
    if (sub === '/repository/tree' && method === 'GET') {
      const ref = q.get('ref') ?? p.default_branch;
      const prefix = (q.get('path') ?? '').replace(/\/+$/, '');
      const blobs = Object.keys(db.files)
        .filter((k) => k.startsWith(`${p.id}:${ref}:`))
        .map((k) => k.slice(`${p.id}:${ref}:`.length))
        .filter((f) => !prefix || f.startsWith(`${prefix}/`))
        .sort()
        .map((f) => ({ id: f, name: f.split('/').pop()!, type: 'blob', path: f }));
      if (prefix && !blobs.length) return json({ message: '404 Tree Not Found' }, 404);
      return page(blobs, q);
    }
    if ((m = sub.match(/^\/repository\/files\/([^/]+)\/raw$/)) && method === 'GET') {
      const file = decodeURIComponent(m[1]);
      let ref = q.get('ref') ?? p.default_branch;
      const c = db.commits.find((x) => x.id === ref && x.project_id === p.id);
      if (c) ref = c.branch; // demo: a commit reads as its branch's current content
      const content = db.files[`${p.id}:${ref}:${file}`];
      if (content === undefined) return json({ message: '404 File Not Found' }, 404);
      return new Response(content, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (sub === '/repository/commits' && method === 'GET') {
      const ref = q.get('ref_name') ?? p.default_branch;
      const file = q.get('path');
      return json(
        db.commits
          .filter((c) => c.project_id === p.id && c.branch === ref && (!file || c.paths.includes(file)))
          .sort((a, b) => b.created_at.localeCompare(a.created_at)),
      );
    }
    if (sub === '/repository/commits' && method === 'POST') {
      const branch: string = body.branch;
      const bkey = `${p.id}:${branch}`;
      if (!db.changes[bkey]) {
        const start = body.start_branch ?? p.default_branch;
        for (const k of Object.keys(db.files).filter((k) => k.startsWith(`${p.id}:${start}:`))) {
          db.files[`${p.id}:${branch}:${k.slice(`${p.id}:${start}:`.length)}`] = db.files[k];
        }
        db.changes[bkey] = [];
      }
      const paths: string[] = [];
      for (const a of body.actions) {
        if (a.action === 'delete' || a.action === 'move') {
          const old = a.action === 'move' ? a.previous_path : a.file_path;
          const prev = db.files[`${p.id}:${branch}:${old}`];
          delete db.files[`${p.id}:${branch}:${old}`];
          db.changes[bkey].push({ path: old, content: null });
          paths.push(old);
          if (a.action === 'move') {
            const content = a.content ?? prev ?? '';
            db.files[`${p.id}:${branch}:${a.file_path}`] = content;
            db.changes[bkey].push({ path: a.file_path, content });
            paths.push(a.file_path);
          }
        } else {
          if (a.action === 'create' && db.files[`${p.id}:${branch}:${a.file_path}`] !== undefined) {
            return json({ message: 'A file with this name already exists' }, 400);
          }
          db.files[`${p.id}:${branch}:${a.file_path}`] = a.content;
          db.changes[bkey].push({ path: a.file_path, content: a.content });
          paths.push(a.file_path);
        }
      }
      const id = `${(++db.seq).toString(16)}cafe${Date.now().toString(16)}`;
      db.commits.push({ id, short_id: id.slice(0, 8), project_id: p.id, branch, title: String(body.commit_message).split('\n')[0], author_name: me.name, created_at: now, paths });
      save();
      return json({ id }, 201);
    }
    if (sub === '/merge_requests' && method === 'POST') {
      const iid = Math.max(0, ...db.mrs.filter((x) => x.project_id === p.id).map((x) => x.iid)) + 1;
      const mr: FakeMr = {
        project_id: p.id,
        iid,
        state: 'opened',
        title: body.title,
        description: body.description ?? '',
        source_branch: body.source_branch,
        target_branch: body.target_branch,
        web_url: `${p.web_url}/-/merge_requests/${iid}`,
        created: Date.now(),
        created_at: now,
        autoMerge: true,
      };
      db.mrs.push(mr);
      save();
      return json(mrJson(mr), 201);
    }
    if (sub === '/merge_requests' && method === 'GET') {
      const state = q.get('state') ?? 'all';
      const list = db.mrs.filter((x) => x.project_id === p.id);
      list.forEach(maybeAutoMerge);
      return page(list.filter((x) => state === 'all' || x.state === state).map(mrJson), q);
    }
    if ((m = sub.match(/^\/merge_requests\/(\d+)$/))) {
      const mr = db.mrs.find((x) => x.project_id === p.id && x.iid === Number(m![1]));
      if (!mr) return json({ message: '404' }, 404);
      maybeAutoMerge(mr);
      return json(mrJson(mr));
    }
    return json({ message: `Demo does not implement ${method} ${path}` }, 404);
  };
  return { fetch: fetchFn, db, merge };
}

function loadPersisted(): Db | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Db) : null;
  } catch {
    return null;
  }
}

export function resetDemo() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
}
