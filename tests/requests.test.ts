// The request page (v0.25): one form for every capacity request, the team's view of the answers, and the sign-in.
import { describe, expect, it } from 'vitest';
import {
  earlyRequests,
  isCapacityRequest,
  parseEarlyForm,
  replyState,
  REQUEST_FORM_MARKER,
  requestDescription,
  requestInputProblems,
  requestQuarters,
  requestReply,
  type RequestInput,
} from '../src/lib/capacity';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { GitLab, type FetchFn } from '../src/lib/gitlab';
import { authorizeUrl, codeChallenge, refreshToken, tokenFrom } from '../src/lib/oauth';
import { guessTeam, RequestService } from '../src/lib/requestService';
import { Service } from '../src/lib/service';
import { demoSettings } from '../src/lib/settings';
import { parseTopicsYaml, requestersConfigured, requesterProblem, requestTeams, topicsPeople } from '../src/lib/topics';

const today = '2026-12-14';
const topics = [
  { id: 'ai', name: 'AI', sme: 'priya.nair' },
  { id: 'vulnerabilities', name: 'Vulnerabilities', sme: 'daniel.frei' },
];
const input: RequestInput = {
  title: 'LLM vendor review',
  team: 'Data',
  increment: '27Q1',
  days: 10,
  domains: ['AI', 'Vulnerabilities'],
  users: ['priya.nair'],
  link: 'platform/crew-data&14',
  neededBy: '2027-02-15',
  priority: 'Important',
  details: 'Three vendors.\n\nContact: Sofia.',
};

describe('the request form', () => {
  it('writes the lines Arch reads back, with the marker first and the details after', () => {
    const d = requestDescription(input);
    expect(d.split('\n').slice(0, 9)).toEqual([
      REQUEST_FORM_MARKER,
      '- **Team:** Data',
      '- **Quarter:** 27Q1',
      '- **Days:** 10',
      '- **Who:** AI, Vulnerabilities, @priya.nair',
      '- **Link:** platform/crew-data&14',
      '- **Needed by:** 2027-02-15',
      '- **Priority:** Important',
      '',
    ]);
    expect(d).toContain('## What you need\n\nThree vendors.\n\nContact: Sofia.');
    expect(parseEarlyForm(d, topics, today)).toEqual({
      team: 'Data',
      increment: '27Q1',
      days: 10,
      users: ['priya.nair'],
      domains: ['ai', 'vulnerabilities'],
      link: 'platform/crew-data&14',
      neededBy: '2027-02-15',
      priority: 'Important',
      problems: [],
    });
    // Optional lines are left out; a line break in a field can't start a new line.
    const short = requestDescription({ ...input, team: 'Data\nQuarter: 20Q1', link: '', neededBy: undefined, priority: undefined, details: '' });
    expect(short).not.toContain('Link:');
    expect(short).toContain('- **Team:** Data Quarter: 20Q1\n- **Quarter:** 27Q1');
    expect(short).toContain('_No details given._');
  });

  it('says what is still missing, and offers this quarter and the next four', () => {
    expect(requestInputProblems(input)).toEqual([]);
    expect(requestInputProblems({ ...input, title: ' ', team: '', days: NaN, domains: [], users: [], neededBy: 'soon' })).toEqual([
      'what you need',
      'your team',
      'roughly how many days',
      'an expertise or someone specific',
      'a date like 2027-02-15 for "needed by"',
    ]);
    expect(requestQuarters(today)).toEqual(['26Q4', '27Q1', '27Q2', '27Q3', '27Q4']);
    expect(parseEarlyForm('Team: X\nQuarter: 27Q1\nDays: 1\nNeeded by: March', topics, today).problems).toEqual(['needed by "March" isn\'t a date like 2027-02-15']);
  });

  it('knows a request by its label or by the marker (GitLab drops a Guest\'s labels)', () => {
    expect(isCapacityRequest({ labels: ['capacity-request'], description: '' })).toBe(true);
    expect(isCapacityRequest({ labels: [], description: `${REQUEST_FORM_MARKER}\nTeam: Data` })).toBe(true);
    expect(isCapacityRequest({ labels: [], description: 'Team: Data' })).toBe(false);
    const issue = { iid: 1, title: 't', web_url: 'u', state: 'opened', labels: [], description: requestDescription(input), author: { username: 'a' }, created_at: '2026-12-14T09:00:00Z' };
    expect(earlyRequests([issue], topics, today).map((r) => r.form.priority)).toEqual(['Important']);
  });

  it("reads the team's answer: the latest marked comment, without its quick actions", () => {
    const notes = [
      { body: 'changed the description', system: true, created_at: '2026-12-01T10:00:00Z', author: { username: 'marco' } },
      { body: '<!-- arch:request=planning -->\nAt Quarter Planning.', created_at: '2026-12-02T10:00:00Z', author: { username: 'marco', name: 'Marco' } },
      { body: "<!-- arch:request=declined -->\nWe can't: full.\n\n/unassign @priya.nair", created_at: '2026-12-03T10:00:00Z', author: { username: 'marco', name: 'Marco' } },
      { body: 'Thanks!', created_at: '2026-12-04T10:00:00Z', author: { username: 'sofia.ricci' } },
    ];
    const r = requestReply({ labels: ['arch::declined'], state: 'closed' }, notes);
    expect(r).toEqual({ answer: 'declined', closed: true, message: "We can't: full.", by: 'marco', byName: 'Marco', at: '2026-12-03' });
    expect(replyState(r)).toBe('declined');
    expect(replyState(requestReply({ labels: [], state: 'opened' }, []))).toBe('waiting');
    expect(replyState(requestReply({ labels: [], state: 'closed' }, []))).toBe('closed');
  });
});

describe('who may ask (topics.yml requesters, v0.25.1)', () => {
  const yml = (teams: string) => `topics:\n  - { id: java, name: Java, sme: lukas.brunner }\nteams:\n${teams}\ncapacity:\n  people:\n    - { user: lukas.brunner, days: 60 }\n`;
  it('reads requesters as a list or a line, and reports an empty list', () => {
    const cfg = parseTopicsYaml(yml('  - { name: Cards, requesters: [anna.keller, "@elena.meier"] }\n  - { name: Data, requesters: sofia.ricci tom.schmid }\n  - { name: Lending, requesters: [] }'));
    expect(cfg.teams.map((t) => t.requesters)).toEqual([['anna.keller', 'elena.meier'], ['sofia.ricci', 'tom.schmid'], undefined]);
    expect(cfg.problems).toEqual(['Team Lending: "requesters" lists nobody']);
    expect(topicsPeople(cfg)).toContain('elena.meier');
  });
  it("gives each person their teams; the architecture team may ask for any, and so may anyone when no team lists requesters", () => {
    const cfg = parseTopicsYaml(yml('  - { name: Cards, requesters: [anna.keller, elena.meier] }\n  - { name: Data, requesters: [elena.meier] }\n  - { name: Lending }'));
    expect(requestersConfigured(cfg)).toBe(true);
    expect(requestTeams(cfg, 'Elena.Meier')).toEqual(['Cards', 'Data']);
    expect(requestTeams(cfg, 'anna.keller')).toEqual(['Cards']);
    expect(requestTeams(cfg, 'someone')).toEqual([]);
    expect(requestTeams(cfg, 'lukas.brunner')).toEqual(['Cards', 'Data', 'Lending']);
    expect(requesterProblem(cfg, 'anna.keller', 'cards')).toBeUndefined();
    expect(requesterProblem(cfg, 'anna.keller', 'Data')).toBe("@anna.keller isn't one of Data's requesters");
    expect(requesterProblem(cfg, 'anna.keller', 'Mobile')).toBe('"Mobile" isn\'t a team in topics.yml');
    const open = parseTopicsYaml(yml('  - { name: Cards }'));
    expect(requestersConfigured(open)).toBe(false);
    expect(requestTeams(open, 'someone')).toEqual(['Cards']);
    expect(requesterProblem(open, 'someone', 'Mobile')).toBeUndefined();
  });
});

describe('the request page against GitLab', () => {
  const target = { baseUrl: 'https://gitlab.demo.local', followupsProject: 'architecture/follow-ups', standardsProject: 'architecture/standards', topicsFile: 'topics.yml' };

  it("sends a request as the team's person, and Arch's Requests screen sees it", async () => {
    const db = seedDb(today);
    const fake = createFakeGitLab(db, false, { as: 'sofia.ricci' });
    const rq = new RequestService(new GitLab(target.baseUrl, 't', fake.fetch), target);
    await rq.init();
    expect(rq.me.username).toBe('sofia.ricci');
    expect(guessTeam(rq.topics, rq.me.username)).toBe('Data');
    // The architecture team's names, read in one GraphQL request, for "Someone specific".
    expect(rq.people).toContainEqual({ username: 'priya.nair', name: 'Priya Nair' });
    expect(rq.nameOf('lukas.brunner')).toBe('Lukas Brunner');
    expect(rq.nameOf('nobody')).toBe('nobody');
    const before = await rq.list(today);
    expect(before.find((r) => r.title === 'LLM vendor evaluation for customer insights')?.reply).toEqual({ closed: false });
    const fake2 = createFakeGitLab(db, false, { as: 'elena.meier' });
    const rq2 = new RequestService(new GitLab(target.baseUrl, 't', fake2.fetch), target);
    await rq2.init();
    expect((await rq2.list(today)).find((r) => r.title === 'Kafka topic naming review')?.reply).toEqual(expect.objectContaining({ answer: 'declined', closed: true, byName: 'Marco' }));

    const issue = await rq.send({ ...input, domains: ['AI'] });
    expect(issue.labels).toEqual(['capacity-request']);
    expect(issue.author.username).toBe('sofia.ricci');
    const after = await rq.list(today);
    expect(after[0]).toEqual(expect.objectContaining({ iid: issue.iid, title: 'LLM vendor review', reply: { closed: false } }));
    expect(after[0].form.domains).toEqual(['ai']);

    // Arch (signed in as Marco) answers it; the team reads the answer back.
    const svc = new Service(new GitLab(target.baseUrl, 't', createFakeGitLab(db).fetch), demoSettings);
    await svc.init();
    await svc.loadItems();
    const mine = earlyRequests(svc.earlyIssues, svc.topics.topics, today).find((r) => r.iid === issue.iid)!;
    expect(mine.people).toEqual(['priya.nair']);
    await svc.answerEarly(mine, 'accepted', 'Yes: Priya in 27Q1.');
    const answered = (await rq.list(today)).find((r) => r.iid === issue.iid)!;
    expect(answered.reply).toEqual(expect.objectContaining({ answer: 'accepted', message: 'Yes: Priya in 27Q1.' }));
  });

  it("finds a Guest's request without its label, through the marker", async () => {
    const db = seedDb(today);
    const fake = createFakeGitLab(db, false, { as: 'elena.meier' });
    const rq = new RequestService(new GitLab(target.baseUrl, 't', fake.fetch), target);
    await rq.init();
    const i = await rq.send(input);
    db.issues.find((x) => x.iid === i.iid)!.labels = []; // what GitLab does for a Guest
    expect((await rq.list(today)).map((r) => r.iid)).toContain(i.iid);
    const svc = new Service(new GitLab(target.baseUrl, 't', createFakeGitLab(db).fetch), demoSettings);
    await svc.init();
    await svc.loadItems();
    expect(svc.earlyIssues.map((x) => x.iid)).toContain(i.iid);
  });

  it('says so when the person cannot see the follow-ups project', async () => {
    const fake = createFakeGitLab(seedDb(today), false, { as: 'sofia.ricci' });
    const rq = new RequestService(new GitLab(target.baseUrl, 't', fake.fetch), { ...target, followupsProject: 'nope/nope' });
    await expect(rq.init()).rejects.toThrow(/can't see nope\/nope/);
  });
});

describe('Sign in with GitLab (OAuth with PKCE)', () => {
  it('derives the S256 challenge (RFC 7636 example) and builds the authorize address', async () => {
    expect(await codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    const u = new URL(authorizeUrl({ baseUrl: 'https://gitlab.x/', clientId: 'abc', redirectUri: 'https://pages.x/arch/request.html' }, 'st', 'ch'));
    expect(u.origin + u.pathname).toBe('https://gitlab.x/oauth/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: 'abc',
      redirect_uri: 'https://pages.x/arch/request.html',
      response_type: 'code',
      state: 'st',
      scope: 'api',
      code_challenge: 'ch',
      code_challenge_method: 'S256',
    });
  });

  it('renews the token, and sends an OAuth token as a bearer token', async () => {
    expect(tokenFrom({ access_token: 'a', expires_in: 60 }, 1000)).toEqual({ accessToken: 'a', expiresAt: 61000 });
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('/oauth/token') ? { access_token: 'new', refresh_token: 'r2', expires_in: 7200 } : { id: 1, username: 'x', name: 'X' }), { status: 200 });
    };
    const t = await refreshToken({ baseUrl: 'https://gitlab.x', clientId: 'abc', redirectUri: 'https://p/request.html' }, 'r1', fetchFn);
    expect(t).toEqual(expect.objectContaining({ accessToken: 'new', refreshToken: 'r2' }));
    expect(new URLSearchParams(String(seen[0].init?.body)).get('grant_type')).toBe('refresh_token');
    await new GitLab('https://gitlab.x', 'new', fetchFn, 'oauth').currentUser();
    expect(seen[1].init?.headers).toEqual({ Authorization: 'Bearer new' });
    await new GitLab('https://gitlab.x', 'pat', fetchFn).currentUser();
    expect(seen[2].init?.headers).toEqual({ 'PRIVATE-TOKEN': 'pat' });
  });
});
