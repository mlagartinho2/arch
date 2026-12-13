import { describe, expect, it } from 'vitest';
import { GitLab, type FetchFn } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { DEMO_TOPICS_YML, createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { parseTopicsYaml, topicsPeople } from '../src/lib/topics';
import {
  EARLY_TEMPLATE,
  EARLY_TEMPLATE_PATH,
  earlyImpact,
  earlyRequests,
  parseEarlyForm,
  answerNote,
  answerText,
  capacityRequests,
  requestImpact,
  capacityOverview,
  daysByTeam,
  incrementBars,
  overviewMarkdown,
  overviewSlug,
  epicsQuery,
  incrementDates,
  incrementFromLabels,
  incrementOf,
  inScope,
  incrementWindow,
  issueStatus,
  loadBand,
  loadMarkdown,
  normalizeGroupPath,
  parseScope,
  parseShare,
  personLoad,
  planIssuesFromEpics,
  scopeIncrements,
  scopeKey,
  scopeLabel,
  shiftIncrement,
  teamLoad,
  toggleScope,
  type CapacityConfig,
  type PlanIssue,
} from '../src/lib/capacity';

const today = '2026-12-11';

describe('increments', () => {
  it('maps dates to calendar quarters and moves between them', () => {
    expect(incrementOf('2026-12-11')).toBe('26Q4');
    expect(incrementOf('2027-01-01')).toBe('27Q1');
    expect(incrementOf('2027-06-30')).toBe('27Q2');
    expect(shiftIncrement('26Q4', 1)).toBe('27Q1');
    expect(shiftIncrement('27Q1', -1)).toBe('26Q4');
    expect(shiftIncrement('26Q4', 5)).toBe('28Q1');
    expect(incrementDates('27Q1')).toEqual({ start: '2027-01-01', end: '2027-03-31' });
    expect(incrementDates('26Q4')).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    expect(incrementWindow(today)).toEqual(['26Q3', '26Q4', '27Q1', '27Q2', '27Q3']);
  });

  it('reads the Increment label of an epic', () => {
    expect(incrementFromLabels(['Team::A', 'Increment::27Q2'])).toBe('27Q2');
    expect(incrementFromLabels(['Increment::27q3'])).toBe('27Q3');
    expect(incrementFromLabels(['Increment::2027Q1', 'other'])).toBeUndefined();
  });
});

describe('the capacity block of topics.yml', () => {
  it('reads the demo block: reserve default and per-person overrides', () => {
    const cfg = parseTopicsYaml(DEMO_TOPICS_YML);
    expect(cfg.problems).toEqual([]);
    const cap = cfg.capacity!;
    expect(cap.group).toBe('architecture');
    expect(cap.reserve).toBe(0.3);
    expect(cap.people).toHaveLength(8);
    expect(cap.people.find((p) => p.username === 'marco')).toEqual({ username: 'marco', days: 60, reserve: 0.4 });
    expect(cap.people.find((p) => p.username === 'tom.schmid')).toEqual({ username: 'tom.schmid', days: 30, reserve: undefined });
    expect(topicsPeople(cfg)).toContain('tom.schmid');
  });

  it('reads shares as 30%, 30 or 0.3', () => {
    expect(parseShare('30%')).toBe(0.3);
    expect(parseShare('30')).toBe(0.3);
    expect(parseShare('0.3')).toBe(0.3);
    expect(parseShare('0')).toBe(0);
    expect(parseShare('150%')).toBeUndefined();
    expect(parseShare('lots')).toBeUndefined();
  });

  it('reports what it cannot use and keeps the rest; no block means no planner', () => {
    const yml = `topics:\n  - { id: java, name: Java }\ncapacity:\n  reserve: lots\n  people:\n    - { user: a, days: 50 }\n    - { user: a, days: 20 }\n    - { days: 10 }\n    - { user: b }\n`;
    const cfg = parseTopicsYaml(yml);
    expect(cfg.capacity!.reserve).toBe(0.3);
    expect(cfg.capacity!.people.map((p) => p.username)).toEqual(['a', 'b']);
    expect(cfg.problems).toEqual([
      'capacity: reserve "lots" must be a share such as 30%',
      'capacity: a is listed twice',
      'capacity: person 3 has no user',
      'capacity: b needs days per increment (e.g. days: 60)',
    ]);
    expect(parseTopicsYaml('topics:\n  - { id: java, name: Java }\n').capacity).toBeUndefined();
  });
});

describe('status and load', () => {
  it('sorts issues by what every team shares', () => {
    expect(issueStatus(true, ['status::Backlog'])).toBe('not-started');
    expect(issueStatus(true, [])).toBe('not-started');
    expect(issueStatus(true, ['status::In Progress'])).toBe('in-progress');
    expect(issueStatus(false, ['status::Done'])).toBe('done');
    expect(issueStatus(false, ['status::Review'])).toBe('dropped');
    expect(issueStatus(false, [])).toBe('dropped');
  });

  const cfg: CapacityConfig = {
    group: 'arch',
    reserve: 0.3,
    people: [
      { username: 'a', days: 60 },
      { username: 'b', days: 40, reserve: 0.5 },
    ],
  };
  const epic = (team: string | null, increment = '27Q1') => ({ iid: 1, title: 'E', webUrl: `e-${team}`, group: team ?? 'arch', increment, team });
  let n = 0;
  const issue = (o: Partial<PlanIssue> & { assignees: string[] }): PlanIssue => ({
    key: `k${++n}`,
    iid: n,
    title: `I${n}`,
    webUrl: `u${n}`,
    path: 'p',
    open: true,
    labels: [],
    status: 'not-started',
    epic: epic(null),
    ...o,
  });
  const issues = [
    issue({ assignees: ['a'], weight: 10 }),
    issue({ assignees: ['a', 'x'], weight: 30, epic: epic('Payments'), status: 'in-progress' }),
    issue({ assignees: ['a', 'b'], weight: 8, epic: epic('Cards') }), // shared: 4 each
    issue({ assignees: ['a'], epic: epic('Cards') }), // no weight
    issue({ assignees: ['a'], weight: 5, epic: epic('Cards'), status: 'dropped', open: false }),
    issue({ assignees: ['a'], weight: 99, epic: epic(null, '27Q2') }), // other increment
  ];

  it('books weight per person, after the reserve, without dropped issues', () => {
    const a = personLoad(cfg, 'a', '27Q1', issues);
    expect(a).toMatchObject({ days: 60, reserveDays: 18, available: 42, own: 10, team: 34, booked: 44, pct: 105, unsized: 1 });
    expect(a.byStatus).toEqual({ 'not-started': 14, 'in-progress': 30, done: 0, dropped: 5 });
    const b = personLoad(cfg, 'b', '27Q1', issues);
    expect(b).toMatchObject({ reserve: 0.5, available: 20, team: 4, booked: 4, pct: 20 });
    const t = teamLoad(cfg, '27Q1', issues);
    expect(t).toMatchObject({ available: 62, booked: 48, own: 10, team: 38, over: ['a'], unsized: 1 });
    expect(loadBand(105)).toBe('over');
    expect(loadBand(95)).toBe('high');
    expect(loadBand(50)).toBe('ok');
    expect(daysByTeam(cfg, a.issues).map((x) => [x.team, x.days])).toEqual([
      [null, 10],
      ['Payments', 30],
      ['Cards', 4],
    ]);
    const md = loadMarkdown(t, (u) => u.toUpperCase());
    expect(md).toContain('48d of 62d booked (77%)');
    expect(md).toContain('| A | 42d | 10d | 34d | 44d | 105% | 1 |');
  });

  it('adds up several quarters, and Now takes in-progress work from other quarters', () => {
    const two = personLoad(cfg, 'a', { incs: ['27Q1', '27Q2'] }, issues);
    expect(two).toMatchObject({ days: 120, available: 84, booked: 143, increment: '27Q1 + 27Q2' });
    const late = issue({ assignees: ['a'], weight: 7, epic: epic(null, '26Q4'), status: 'in-progress' });
    const waiting = issue({ assignees: ['a'], weight: 3, epic: epic(null, '26Q4') });
    const all = [...issues, late, waiting];
    const now = personLoad(cfg, 'a', { incs: ['27Q1'], inProgress: true }, all);
    expect(now.booked).toBe(51); // 44 + the 7 days in progress from 26Q4, not the 3 waiting
    expect(now.days).toBe(60);
    expect(inScope(late, { incs: ['27Q1'] })).toBe(false);
    expect(teamLoad(cfg, { incs: ['27Q1'], inProgress: true }, all).booked).toBe(55);
  });
});

describe('scope (which quarters a screen shows)', () => {
  const t = '2026-11-26'; // 26Q4
  it('reads and writes the route part', () => {
    expect(parseScope(undefined, t)).toEqual({ incs: ['26Q4'] });
    expect(parseScope('now', t)).toEqual({ incs: ['26Q4'], inProgress: true });
    expect(parseScope('27Q1+26Q4+27Q1+junk', t)).toEqual({ incs: ['26Q4', '27Q1'] });
    expect(parseScope('junk', t)).toEqual({ incs: ['26Q4'] });
    expect(scopeKey({ incs: ['26Q4'], inProgress: true }, t)).toBe('now');
    expect(scopeKey({ incs: ['26Q4', '27Q1'] }, t)).toBe('26Q4+27Q1');
    expect(scopeLabel({ incs: ['26Q4', '27Q1'] }, t)).toBe('26Q4 + 27Q1');
    expect(scopeLabel({ incs: ['26Q4'], inProgress: true }, t)).toMatch(/^Now/);
  });
  it('click picks one quarter, Ctrl/Shift-click adds or removes one', () => {
    const s = { incs: ['26Q4'] };
    expect(toggleScope(s, '27Q1', false)).toEqual({ incs: ['27Q1'] });
    const two = toggleScope(s, '27Q1', true);
    expect(two.incs).toEqual(['26Q4', '27Q1']);
    expect(toggleScope(two, '26Q4', true).incs).toEqual(['27Q1']);
    expect(toggleScope(s, '26Q4', true).incs).toEqual(['26Q4']); // one always stays
  });
  it('loads the whole window for Now, so in-progress work elsewhere is found', () => {
    expect(scopeIncrements({ incs: ['26Q4', '27Q1'] }, t)).toEqual(['26Q4', '27Q1']);
    const now = scopeIncrements({ incs: ['26Q4'], inProgress: true }, t);
    expect(now).toEqual(expect.arrayContaining(['26Q3', '26Q4', '27Q1']));
  });
});

describe('reading the plan from GitLab (GraphQL)', () => {
  it('turns epics and their child work items into plan issues', () => {
    const out = planIssuesFromEpics(
      [
        {
          iid: '7',
          title: 'Epic',
          webUrl: 'https://g/epics/7',
          widgets: [
            {},
            { labels: { nodes: [{ title: 'Increment::27Q1' }] } },
            { healthStatus: 'atRisk' },
            {
              children: {
                nodes: [
                  {
                    iid: '3',
                    title: 'Issue',
                    webUrl: 'https://g/p/-/issues/3',
                    state: 'CLOSED',
                    namespace: { fullPath: 'g/commons/p' },
                    widgets: [{ assignees: { nodes: [{ username: 'a' }] } }, { weight: null }, { labels: { nodes: [{ title: 'status::Done' }] } }],
                  },
                  { iid: '4', title: 'Sub-epic', webUrl: 'x', workItemType: { name: 'Epic' } },
                ],
              },
            },
          ],
        },
      ],
      'g',
      'Payments',
      '27Q1',
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ iid: 3, path: 'g/commons/p', open: false, status: 'done', assignees: ['a'], weight: undefined });
    expect(out[0].epic).toMatchObject({ iid: 7, increment: '27Q1', team: 'Payments', group: 'g', health: 'atRisk' });
    expect(epicsQuery(['27Q1', '27Q2'])).toContain('i1: workItems(types: [EPIC], labelName: ["Increment::27Q2"], first: 50)');
    expect(epicsQuery(['27Q1'])).toContain('... on WorkItemWidgetHealthStatus { healthStatus }');
  });

  const setup = async (wrap?: (f: FetchFn) => FetchFn) => {
    const fake = createFakeGitLab(seedDb(today));
    const calls: string[] = [];
    const counting: FetchFn = (input, init) => {
      if (input.endsWith('/api/graphql')) calls.push(JSON.parse(String(init?.body)).variables.group);
      return fake.fetch(input, init);
    };
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', wrap ? wrap(counting) : counting), demoSettings);
    await svc.init();
    return { svc, calls };
  };

  it('reads every group once for all the increments, and caches until cleared', async () => {
    const { svc, calls } = await setup();
    expect(svc.planGroups().map((g) => [g.path, g.team])).toEqual([
      ['architecture', null],
      ['platform/crew-payments', 'Payments'],
      ['platform/crew-onboarding', 'Onboarding'],
      ['platform/crew-data', 'Data'],
      ['platform/crew-cards', 'Cards'],
      ['platform/crew-lending', 'Lending'],
    ]);
    const plan = await svc.loadPlan(incrementWindow(today));
    expect(plan.problems).toEqual([]);
    expect(calls).toHaveLength(6);
    const lukas = personLoad(svc.topics.capacity!, 'lukas.brunner', '26Q4', plan.issues);
    expect(lukas).toMatchObject({ own: 14, team: 40, booked: 54, available: 42, unsized: 1 });
    expect(plan.issues.find((i) => i.title === 'GraphQL gateway evaluation')?.status).toBe('dropped');
    await svc.loadPlan(['26Q4']);
    expect(calls).toHaveLength(6); // cached
    svc.clearPlan();
    await svc.loadPlan(['26Q4']);
    expect(calls).toHaveLength(12);
  });

  it('falls back to one increment per request when GitLab finds the query too complex', async () => {
    const { svc, calls } = await setup((f) => async (input, init) => {
      const body = input.endsWith('/api/graphql') ? JSON.parse(String(init?.body)) : null;
      if (body && body.query.includes('i1:'))
        return new Response(JSON.stringify({ errors: [{ message: 'Query has complexity of 300, which exceeds max complexity of 250' }] }), { status: 200 });
      return f(input, init);
    });
    const plan = await svc.loadPlan(['26Q4', '27Q1']);
    expect(plan.problems).toEqual([]);
    expect(calls).toHaveLength(12); // the combined query is refused before the fake; then one request per increment and group
    expect(plan.issues.some((i) => i.epic.increment === '27Q1')).toBe(true);
  });

  it('reports a group it cannot read, and still shows the others', async () => {
    const { svc } = await setup();
    svc.topics = { ...svc.topics, teams: [...svc.topics.teams, { name: 'Ghost', group: 'platform/ghost', contacts: {} }] };
    const plan = await svc.loadPlan(['26Q4']);
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toMatch(/^platform\/ghost: no group "platform\/ghost" that you can see\. Use the path from the group's URL/);
    expect(plan.issues.length).toBeGreaterThan(30);
  });

  it('sends the token as PRIVATE-TOKEN, like the REST calls, and says when GraphQL answered as nobody', async () => {
    const headers: Record<string, string>[] = [];
    const { svc } = await setup((f) => async (input, init) => {
      if (!input.endsWith('/api/graphql')) return f(input, init);
      headers.push(init?.headers as Record<string, string>);
      // What GitLab does when a proxy drops the token: private groups come back as null, with no error.
      return new Response(JSON.stringify({ data: { currentUser: null, group: null } }), { status: 200 });
    });
    const plan = await svc.loadPlan(['26Q4']);
    expect(headers[0]['PRIVATE-TOKEN']).toBe('t');
    expect(headers[0].Authorization).toBeUndefined();
    expect(plan.problems[0]).toContain("answered as if you weren't signed in");
  });

  it('accepts group paths as people paste them', () => {
    for (const v of ['acme/architecture', '/acme/architecture/', '@acme/architecture', 'groups/acme/architecture', 'https://gitlab.example.com/groups/acme/architecture', 'https://gitlab.example.com/groups/acme/architecture/-/epics?label_name=x', 'https://gitlab.example.com/acme/architecture'])
      expect(normalizeGroupPath(v)).toBe('acme/architecture');
    const cfg = parseTopicsYaml('topics:\n  - { id: java, name: Java }\nteams:\n  - { name: Payments, group: https://g.example.com/groups/platform/crew-payments }\ncapacity:\n  group: groups/acme/architecture\n  people:\n    - { user: a, days: 60 }\n');
    expect(cfg.capacity!.group).toBe('acme/architecture');
    expect(cfg.teams[0].group).toBe('platform/crew-payments');
  });
});

describe('capacity overview (for management)', () => {
  const setup = async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    const plan = await svc.loadPlan(incrementWindow(today));
    const cfg = svc.topics.capacity!;
    const domainsOf = (u: string) => svc.topics.topics.filter((t) => t.sme === u).map((t) => t.name);
    return { svc, plan, cfg, domainsOf };
  };

  it('says where the days go: ours, other teams, reserve, free, by domain and team, and our epics', async () => {
    const { plan, cfg, domainsOf } = await setup();
    const ov = capacityOverview(cfg, '26Q4', plan.issues, domainsOf);
    const t = ov.load;
    // Everything adds up: capacity plus the overload = ours + teams + reserve + free.
    expect(round(t.own + t.team + t.reserveDays + ov.free)).toBe(round(t.days + ov.overBy));
    expect(ov.overBy).toBeGreaterThan(0);
    expect(ov.teamPct).toBe(Math.round((t.team / t.booked) * 100));
    expect(round(ov.byTeam.reduce((n, x) => n + x.days, 0))).toBe(round(t.team));
    expect(round(ov.byDomain.reduce((n, d) => n + d.own + d.team, 0))).toBe(round(t.booked));
    expect(ov.byDomain.find((d) => d.name === 'Java')).toBeTruthy();
    const kafka = ov.initiatives.find((i) => i.epic.title === 'Event-driven integration (Kafka)')!;
    expect(kafka).toMatchObject({ planned: 24, done: 4, pct: 17 });
    expect(kafka.epic.health).toBe('onTrack');
    expect(ov.initiatives.every((i) => i.epic.team === null && i.epic.increment === '26Q4')).toBe(true);
    const bars = incrementBars(cfg, ['26Q4', '27Q1'], plan.issues);
    expect(bars[0]).toMatchObject({ increment: '26Q4', booked: t.booked, available: t.available });
  });

  it('writes Markdown for the wiki, and publishes it to the group wiki, replacing the page the second time', async () => {
    const { svc, plan, cfg, domainsOf } = await setup();
    const ov = capacityOverview(cfg, '26Q4', plan.issues, domainsOf);
    const md = overviewMarkdown(ov, { label: '26Q4', bars: incrementBars(cfg, ['26Q4'], plan.issues), name: (u) => u.toUpperCase(), when: '2026-12-11 09:00', people: 8 });
    expect(md.startsWith('<!-- arch:capacity -->')).toBe(true);
    expect(md).toContain('# Architecture team capacity: 26Q4');
    expect(md).toContain('```mermaid\npie showData');
    expect(md).toContain('| [Event-driven integration (Kafka)](');
    expect(md).toContain('| On track |');
    expect(md).toContain('| LUKAS.BRUNNER | 42d |');
    expect(overviewSlug('26Q4+27Q1')).toBe('capacity/26Q4-27Q1');

    const url = await svc.publishOverview('26Q4', md);
    expect(url).toBe('https://gitlab.demo.local/groups/architecture/-/wikis/capacity/26Q4');
    await svc.publishOverview('26Q4', md + 'again');
    const pages = await svc.gl.wikiPages({ kind: 'group', path: 'architecture' });
    expect(pages.filter((p) => p.slug === 'capacity/26Q4')).toHaveLength(1);
    expect(pages.find((p) => p.slug === 'capacity/26Q4')?.content).toMatch(/again$/);
  });
});

const round = (n: number) => Math.round(n * 10) / 10;

describe('requests: other teams asking for our capacity', () => {
  const setup = async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    const cfg = svc.topics.capacity!;
    const load = async () => (await svc.loadPlan(incrementWindow(today).filter((i) => i >= '26Q4'))).issues;
    return { svc, cfg, load };
  };

  it("lists other teams' open issues assigned to us, with their answer and what accepting does to the load", async () => {
    const { cfg, load } = await setup();
    const all = await load();
    const rs = capacityRequests(cfg, all, '26Q4');
    expect(rs.every((r) => r.issue.epic.team !== null && r.issue.open)).toBe(true);
    expect(rs.filter((r) => !r.answer)).toHaveLength(22);
    expect(rs.filter((r) => r.answer === 'planning').map((r) => r.issue.title)).toEqual(['KYC API review']);
    expect(rs.filter((r) => r.answer === 'accepted')).toHaveLength(6);
    expect(rs.map((r) => r.issue.title)).not.toContain('Virtual threads spike'); // done
    expect(rs.map((r) => r.issue.title)).not.toContain('GraphQL gateway evaluation'); // dropped
    const batch = rs.find((r) => r.issue.title === 'Batch framework choice')!;
    expect(requestImpact(cfg, batch, all)).toEqual([expect.objectContaining({ username: 'lukas.brunner', days: 8, pct: 129, without: 110 })]);
    expect(answerText('accepted', batch)).toBe('Accepted by the architecture team: @lukas.brunner will work on this in 26Q4.');
    expect(answerNote('declined', batch, 'No time.')).toBe('<!-- arch:request=declined -->\nNo time.\n\n/unassign @lukas.brunner');
  });

  it('answers on the team issue: label and comment, a decline unassigns us, and the plan follows', async () => {
    const { svc, cfg, load } = await setup();
    let all = await load();
    const find = (t: string) => capacityRequests(cfg, all, '26Q4').find((r) => r.issue.title === t);
    await svc.answerRequest(find('Batch framework choice')!, 'declined', "Can't: full.");
    await svc.answerRequest(find('KYC API review')!, 'accepted', 'Yes.');
    all = await load(); // from the cache, updated in place
    expect(find('Batch framework choice')).toBeUndefined();
    expect(personLoad(cfg, 'lukas.brunner', '26Q4', all).booked).toBe(46);
    expect(find('KYC API review')?.answer).toBe('accepted');
    // GitLab has it too: read again from the fake.
    svc.clearPlan();
    all = await load();
    expect(find('Batch framework choice')).toBeUndefined();
    const kyc = find('KYC API review')!;
    expect(kyc.issue.labels).toContain('arch::accepted');
    expect(kyc.issue.labels).not.toContain('arch::planning');
    const notes = await svc.gl.notes(kyc.issue.path, kyc.issue.iid);
    expect(notes[0].body).toBe('<!-- arch:request=accepted -->\nYes.');
  });
});

describe('early requests: before a team has an issue', () => {
  const topics = [
    { id: 'java', name: 'Java', sme: 'lukas.brunner' },
    { id: 'vulnerabilities', name: 'Vulnerabilities', sme: 'daniel.frei' },
  ];
  it("reads the template's lines, and says what is missing", () => {
    expect(parseEarlyForm('Team: Payments\n**Quarter:** 27q3\n- Days: 12d\nWho: Java, @priya.nair\nLink: https://x/epics/4\n\n## What you need\nTeam: not this', topics, today)).toEqual({
      team: 'Payments',
      increment: '27Q3',
      days: 12,
      users: ['priya.nair'],
      domains: ['java'],
      link: 'https://x/epics/4',
      problems: [],
    });
    // The untouched template: every placeholder counts as empty.
    expect(parseEarlyForm(EARLY_TEMPLATE, topics, today).problems).toEqual(['no team', 'no quarter', 'no days']);
    expect(parseEarlyForm('Team: Cards\nQuarter: soon\nDays: a few\nWho: Mobile', topics, today).problems).toEqual([
      'quarter "soon" isn\'t like 27Q3',
      'days "a few" isn\'t a number',
      '"Mobile" is neither a domain nor @someone',
    ]);
    expect(parseEarlyForm('Team: X\nQuarter: 26Q1\nDays: 3', topics, today).problems).toEqual(['26Q1 is over']);
  });

  it("lists open labelled issues, books the named people or the domain's SME, and shows the load if accepted", () => {
    const issue = (iid: number, desc: string, labels = ['capacity-request'], state = 'opened') => ({
      iid,
      title: `R${iid}`,
      web_url: `u${iid}`,
      state,
      labels,
      description: desc,
      author: { username: 'x' },
      created_at: '2026-12-01T09:00:00Z',
    });
    const rs = earlyRequests(
      [
        issue(1, 'Team: A\nQuarter: 27Q2\nDays: 10\nWho: Vulnerabilities'),
        issue(2, 'Team: B\nQuarter: 27Q1\nDays: 8\nWho: @a, @b', ['capacity-request', 'arch::planning']),
        issue(3, 'Team: C', ['capacity-request'], 'closed'),
        issue(4, 'Team: D', ['fu::action']),
      ],
      topics,
      today,
    );
    expect(rs.map((r) => [r.iid, r.people, r.answer])).toEqual([
      [2, ['a', 'b'], 'planning'],
      [1, ['daniel.frei'], undefined],
    ]);
    const cfg: CapacityConfig = { reserve: 0.5, people: [{ username: 'a', days: 40 }] };
    expect(earlyImpact(cfg, rs[0], [])).toEqual([
      { username: 'a', tracked: true, days: 4, pct: 0, after: 20 },
      { username: 'b', tracked: false, days: 0, pct: 0, after: 0 },
    ]);
  });

  it('comes with the follow-ups issues, proposes the template in a merge request, and answers on the issue', async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    await svc.loadItems();
    const list = () => earlyRequests(svc.earlyIssues, svc.topics.topics, today);
    expect(list().map((r) => r.title)).toEqual([
      'LLM vendor evaluation for customer insights',
      'Security architecture for the open banking API',
      'Help with the mobile app architecture',
    ]);

    expect(await svc.hasEarlyTemplate()).toBe(false);
    const mr = await svc.proposeEarlyTemplate();
    expect(mr).toMatch(/\/merge_requests\/\d+$/);
    expect(await svc.proposeEarlyTemplate()).toBe(mr); // the open one is reused
    expect(await svc.gl.rawFile(svc.project.id, EARLY_TEMPLATE_PATH, 'arch/capacity-request-template')).toBe(EARLY_TEMPLATE);
    expect((await svc.gl.labels(svc.project.id)).map((l) => l.name)).toContain('capacity-request');

    const [llm, sec] = list();
    await svc.answerEarly(llm, 'accepted', 'Yes.');
    await svc.answerEarly(sec, 'declined', 'No: full.');
    expect(list().map((r) => [r.title, r.answer])).toEqual([
      ['LLM vendor evaluation for customer insights', 'accepted'],
      ['Help with the mobile app architecture', undefined],
    ]);
    const declined = await svc.gl.issue(svc.project.id, sec.iid);
    expect(declined.state).toBe('closed');
    expect(declined.labels).toContain('arch::declined');
    expect((await svc.gl.notes(svc.project.id, sec.iid))[0].body).toBe('<!-- arch:request=declined -->\nNo: full.');
    await svc.answerEarly(list()[0], 'close', 'Planned.');
    expect(list()).toHaveLength(1);
    // Reading the project again gives the same.
    await svc.loadItems();
    expect(list().map((r) => r.title)).toEqual(['Help with the mobile app architecture']);
  });
});
