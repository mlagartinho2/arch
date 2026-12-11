import { describe, expect, it } from 'vitest';
import { GitLab } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { DEMO_TOPICS_YML, createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { LABEL_COLORS, labelDef, toItem, type Item } from '../src/lib/model';
import {
  campaignView,
  contactFor,
  itemTopics,
  matrixCell,
  myTopics,
  nextRound,
  parseTopicsYaml,
  roundsOf,
  topicsPeople,
  teamIssueState,
  teamsLate,
  topicOverdue,
  topicOfMeeting,
  withTopics,
} from '../src/lib/topics';

const today = '2026-11-26';

const setup = async () => {
  const fake = createFakeGitLab(seedDb(today));
  const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
  await svc.init();
  return { svc, fake, items: await svc.loadItems() };
};

describe('topics.yml', () => {
  it('reads the demo file', () => {
    const cfg = parseTopicsYaml(DEMO_TOPICS_YML);
    expect(cfg.problems).toEqual([]);
    expect(cfg.topics.map((t) => t.id)).toEqual(['architecture', 'rest', 'java', 'react', 'devops', 'sre', 'ai', 'test', 'vulnerabilities', 'updates']);
    expect(cfg.topics.find((t) => t.id === 'vulnerabilities')).toMatchObject({ kind: 'cross-cutting', sme: 'daniel.frei', categories: ['security'] });
    expect(cfg.topics.find((t) => t.id === 'java')).toMatchObject({ round: 'Java round', every: 14, deputy: 'priya.nair' });
    expect(cfg.teams.map((t) => [t.name, t.group])).toContainEqual(['Cards', 'platform/crew-cards']);
    expect(myTopics(cfg, 'marco').map((t) => t.id)).toEqual(['architecture', 'rest', 'updates']);
  });

  it('reports what it cannot use, and keeps the rest', () => {
    const cfg = parseTopicsYaml(`topics:
  - { id: Java!, name: Bad }
  - { id: java, name: Java, kind: sideways, sme: "@lukas" }
  - { id: java, name: Twice }
teams:
  - { contacts: { java: x } }
  - { name: Cards, contacts: { java: "@anna", cobol: bob } }
`);
    expect(cfg.topics).toHaveLength(1);
    expect(cfg.topics[0]).toMatchObject({ id: 'java', kind: 'decentral', sme: 'lukas' });
    expect(cfg.teams).toEqual([{ name: 'Cards', group: undefined, contacts: { java: 'anna' } }]);
    expect(cfg.problems).toEqual([
      'Topic 1: "id" must be lower-case letters, digits and dashes',
      'Topic "java": kind must be decentral or cross-cutting',
      'Topic "java" is listed twice',
      'Team 1 has no name',
      'Team Cards: contact for unknown topic "cobol"',
    ]);
    expect(parseTopicsYaml('topics: [').problems[0]).toMatch(/^topics.yml is not valid YAML/);
  });
});

describe('topics on items', () => {
  it('reads and replaces the lead and related topic labels', () => {
    const labels = ['fu::action', 'topic::rest', 'topic:devops', 'other'];
    expect(itemTopics(labels)).toEqual({ lead: 'rest', related: ['devops'] });
    expect(withTopics(labels, 'java', ['rest', 'java'])).toEqual(['fu::action', 'other', 'topic::java', 'topic:rest']);
    expect(withTopics(labels, undefined, [])).toEqual(['fu::action', 'other']);
  });

  it('finds the contact for the lead topic, else for a related one', () => {
    const team = { name: 'Data', contacts: { java: 'sofia', ai: 'priya' } };
    expect(contactFor(team, 'java', [])).toBe('sofia');
    expect(contactFor(team, 'react', ['ai'])).toBe('priya');
    expect(contactFor(team, 'react', [])).toBeUndefined();
  });
});

describe('topics against the demo data', () => {
  it('builds the matrix, campaigns and rounds', async () => {
    const { svc, items } = await setup();
    const cfg = svc.topics;
    expect(cfg.problems).toEqual([]);
    const team = (n: string) => cfg.teams.find((t) => t.name === n)!;
    const topic = (id: string) => cfg.topics.find((t) => t.id === id)!;
    const cats = new Map([
      ['api-error-format', 'api'],
      ['container-image-baseline', 'devops'],
    ]);
    // Cards owes Java two late issues: its Java 21 issue and the jackson-databind fix (Java is related there).
    const cards = matrixCell(items, team('Cards'), topic('java'), cats, today);
    expect(cards.state).toBe('late');
    expect(cards.items.map((i) => i.title).sort()).toEqual(['Cards: Migrate services to Java 21', 'Cards: Upgrade jackson-databind to the patched release']);
    // Onboarding's adoption of the API error format (REST's category) is overdue.
    expect(matrixCell(items, team('Onboarding'), topic('rest'), cats, today).items.some((i) => i.adoption?.std === 'api-error-format')).toBe(true);
    expect(matrixCell(items, team('Payments'), topic('react'), cats, today).state).toBe('clear');
    expect(matrixCell(items, team('Data'), topic('react'), cats, today).state).toBe('none');

    const camp = items.find((i) => i.kind === 'campaign' && i.title.startsWith('Upgrade jackson'))!;
    const v = campaignView(camp, items, today);
    expect([v.fixed, v.late, v.notAffected, v.open, v.affected]).toEqual([1, 2, 1, 1, 4]);
    expect(v.issues.map((i) => [i.campaign!.team, teamIssueState(i, today)])).toEqual([
      ['Cards', 'late'],
      ['Data', 'not-affected'],
      ['Lending', 'open'],
      ['Onboarding', 'late'],
      ['Payments', 'fixed'],
    ]);

    const rounds = roundsOf(items, topic('java'));
    expect(rounds.map((r) => r.title)).toEqual(['Java round (2026-11-18)']);
    expect(nextRound(topic('java'), rounds, today)).toBe('2026-12-02');
    expect(topicOfMeeting(cfg, 'java round')?.id).toBe('java');
    expect(topicOfMeeting(cfg, 'Payments crew sync')).toBeUndefined();
    // Nav badges: overdue per topic (labels or adoption of its standards) and teams with a late matrix cell.
    expect(topicOverdue(items, topic('rest'), cats, today)).toBeGreaterThan(topicOverdue(items, topic('rest'), new Map(), today));
    expect(topicOverdue(items, topic('ai'), cats, today)).toBe(0);
    expect(teamsLate(items, cfg, cats, today)).toBe(cfg.teams.filter((t) => cfg.topics.some((tp) => matrixCell(items, t, tp, cats, today).state === 'late')).length);
    expect(teamsLate(items, cfg, cats, today)).toBeGreaterThan(0);
    // Teams come from topics.yml; the responsible person for a category is the contact for its topic.
    expect(svc.crews('api').map((c) => [c.name, c.lead])).toContainEqual(['Cards', 'anna.keller']);
  });

  it('creates a campaign: one issue per team, with its components, contacts and topic labels', async () => {
    const { svc, fake } = await setup();
    const t = svc.topics;
    const team = (n: string) => t.teams.find((x) => x.name === n)!;
    const res = await svc.createCampaign({
      title: 'Replace Node 18 base images',
      severity: 'high',
      due: '2026-12-10',
      link: 'https://example.com/advisory',
      topics: { lead: 'vulnerabilities', related: ['react'] },
      leadPerson: 'daniel.frei',
      text: '## What to do\n\n- [ ] Move to Node 22',
      teams: [
        { team: team('Cards'), contact: 'anna.keller' },
        { team: team('Lending'), contact: 'nobody.here' },
      ],
    });
    expect(res.errors).toEqual(['Lending: @nobody.here is not a GitLab user; the issue is unassigned']);
    expect(res.campaign.kind).toBe('campaign');
    expect(res.campaign.labels).toEqual(['fu::campaign', 'topic::vulnerabilities', 'topic:react', 'severity::high']);
    expect(res.campaign.assignee?.username).toBe('daniel.frei');
    expect(res.campaign.description).toContain(`- #${res.issues[0].iid} Cards → @anna.keller`);

    const [cards, lending] = res.issues;
    expect(cards.campaign).toEqual({ iid: res.campaign.iid, team: 'Cards' });
    expect(cards.labels).toEqual(['fu::campaign-team', 'topic::vulnerabilities', 'topic:react', 'severity::high']);
    expect(cards.assignee?.username).toBe('anna.keller');
    expect(cards.due).toBe('2026-12-10');
    expect(cards.description).toContain('- [ ] cards-api\n- [ ] cards-statements\n- [ ] cards-limits');
    expect(cards.description).toContain('**Reference:** https://example.com/advisory');
    expect(lending.assignee).toBeUndefined();

    const na = (await svc.markNotAffected(cards, 'no Node services'))!;
    expect(na.campaign?.outcome).toBe('not-affected');
    expect(na.open).toBe(false);
    const notes = fake.db.notes[`11:${cards.iid}`];
    expect(notes.some((n) => n.body === '➖ Not affected: no Node services')).toBe(true);
  });

  it('creates new domain and severity labels with their own colours (L26)', async () => {
    const { svc, fake } = await setup();
    const colors = () => fake.db.labelColors ?? {};
    const t = svc.topics;
    await svc.createCampaign({
      title: 'Rotate secrets',
      severity: 'critical',
      due: '2026-12-10',
      topics: { lead: 'vulnerabilities', related: ['react'] },
      leadPerson: 'marco',
      text: 'Rotate them',
      teams: [{ team: t.teams.find((x) => x.name === 'Cards')!, contact: 'anna.keller' }],
    });
    expect(colors()['11:topic::vulnerabilities']).toBe(LABEL_COLORS.topicLead);
    expect(colors()['11:topic:react']).toBe(LABEL_COLORS.topicRelated);
    expect(colors()['11:severity::critical']).toBe(LABEL_COLORS.severity.critical);
    const created = fake.db.labels[11].length;
    await svc.createCampaign({ title: 'Again', severity: 'critical', due: '2026-12-10', topics: { lead: 'vulnerabilities', related: [] }, leadPerson: 'marco', text: 'x', teams: [] });
    expect(fake.db.labels[11].length).toBe(created); // known labels aren't created twice
    expect(labelDef('fu::action')?.color).toBe('#d9534f');
    expect(labelDef('severity::unknown')).toBeNull();
    expect(labelDef('team-x')).toBeNull();
  });

  it('gives items captured in a topic round the topic', async () => {
    const { svc } = await setup();
    const r = await svc.captureMeeting(
      { title: 'Java round', date: today, attendees: '', notes: '- ACTION @lukas.brunner: check JDK builds' },
      [{ type: 'action', title: 'check JDK builds', assignee: 'lukas.brunner', line: 0 } as never],
      undefined,
      [],
      'java',
    );
    expect(r.created[0].labels).toContain('topic::java');
    const meeting = toItem((await svc.gl.issue(svc.project.id, r.meetingIid)) as never) as Item;
    expect(meeting.labels).toContain('topic::java');
  });
});

describe('people list', () => {
  it('topicsPeople: SMEs, deputies and contacts, each once', () => {
    const cfg = parseTopicsYaml(DEMO_TOPICS_YML);
    const people = topicsPeople(cfg);
    expect(people).toContain('daniel.frei');
    expect(people).toContain('priya.nair');
    expect(new Set(people).size).toBe(people.length);
  });

  it('loadPeople: every project member, plus topics.yml people GitLab knows; unknown ones left out', async () => {
    const { svc, fake } = await setup();
    fake.db.outsiders = [{ id: 99, username: 'dominic', name: 'Dominic Roth' }];
    svc.topics = { ...svc.topics, teams: [...svc.topics.teams, { name: 'New', contacts: { java: 'dominic', ai: 'ghost' } }] };
    const people = await svc.loadPeople();
    const names = new Map(people.map((u) => [u.username, u.name]));
    for (const u of fake.db.users) expect(names.get(u.username)).toBe(u.name);
    expect(names.get('dominic')).toBe('Dominic Roth');
    expect(names.has('ghost')).toBe(false);
  });
});
