import { describe, expect, it } from 'vitest';
import { addDays, resolveDate, todayIso } from '../src/lib/dates';
import { linesWithDetails, parseLine, parseMeeting, parseNotes } from '../src/lib/parser';
import { LABEL_DEFS, addToMeetingDescription, getMarker, meetingUpdates, setMarker, type Item } from '../src/lib/model';
import { buildDigest } from '../src/lib/digest';
import { GitLab } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';

const today = '2026-11-18'; // a Wednesday
const opts = { today, me: 'marco', defaultFollowUpDays: 7 };

describe('dates', () => {
  it.each([
    ['2026-12-01', '2026-12-01'],
    ['1.12.2026', '2026-12-01'],
    ['1.12', '2026-12-01'],
    ['1.2.', '2027-02-01'],
    ['10.11', '2027-11-10'],
    ['today', today],
    ['tomorrow', '2026-11-19'],
    ['+3d', '2026-11-21'],
    ['2w', '2026-12-02'],
    ['fri', '2026-11-20'],
    ['wed', '2026-11-25'],
    ['monday', '2026-11-23'],
    ['eow', '2026-11-20'],
    ['nw', '2026-11-23'],
    ['eom', '2026-11-30'],
  ])('%s → %s', (t, want) => expect(resolveDate(t, today)).toBe(want));
  it('rejects junk', () => expect(resolveDate('soonish', today)).toBeNull());
});

describe('parser', () => {
  it('parses an action with leading assignee and due date', () => {
    expect(parseLine('- ACTION @jonas.weber: share load-test results due:fri', opts)).toMatchObject({
      type: 'action',
      assignee: 'jonas.weber',
      title: 'Share load-test results',
      due: '2026-11-20',
    });
  });
  it('mention after colon and mid-sentence', () => {
    expect(parseLine('ACTION: @anna update the C4 diagrams', opts)).toMatchObject({ assignee: 'anna', title: 'Update the C4 diagrams' });
    expect(parseLine('todo: ask @sofia to list RabbitMQ consumers', opts)).toMatchObject({
      assignee: 'sofia',
      title: 'Ask @sofia to list RabbitMQ consumers',
    });
  });
  it('TODO without mention is mine and gets the default follow-up date', () => {
    expect(parseLine('TODO write ADR for caching', opts)).toMatchObject({ assignee: undefined, due: '2026-11-25' });
    expect(parseLine('AI @me: book the room', opts)).toMatchObject({ assignee: undefined, title: 'Book the room' });
  });
  it('decisions have no assignee or due date', () => {
    expect(parseLine('* DECISION: we use Kafka for async events (@jonas agrees)', opts)).toEqual({
      type: 'decision',
      title: 'We use Kafka for async events (@jonas agrees)',
      assignee: undefined,
      due: undefined,
      details: '',
      line: 1,
    });
  });
  it('standards', () => {
    expect(parseLine('STANDARD: API error format (RFC 7807) due:1.12', opts)).toMatchObject({
      type: 'standard',
      title: 'API error format (RFC 7807)',
      due: '2026-12-01',
    });
  });
  it('ignores prose that merely starts with a keyword', () => {
    expect(parseLine('AI strategy was discussed at length', opts)).toBeNull();
    expect(parseLine('Decision makers were not present', opts)).toBeNull();
    expect(parseLine('Ask around for more input', opts)).toBeNull();
    expect(parseLine('- [ ] todo: check this', opts)).not.toBeNull();
  });
  it('collects indented details under an item', () => {
    const notes = `Board meeting
- DECISION: Use Kafka
    RabbitMQ only for legacy
    - revisit in 2027
Other notes
  indented but not under an item
- ACTION @priya: migrate callbacks due:2026-12-05`;
    const items = parseNotes(notes, opts);
    expect(items).toHaveLength(2);
    expect(items[0].details).toBe('RabbitMQ only for legacy\n- revisit in 2027');
    expect(items[1]).toMatchObject({ assignee: 'priya', due: '2026-12-05', details: '', line: 7 });
  });
});

describe('markers', () => {
  it('replaces instead of duplicating', () => {
    let d = setMarker('text', 'mr', '12:3');
    d = setMarker(d, 'mr', '12:4');
    expect(getMarker(d, 'mr')).toBe('12:4');
    expect(d.match(/fu:mr/g)).toHaveLength(1);
  });
});

describe('service against fake GitLab', () => {
  const setup = async (labels = true) => {
    const fake = createFakeGitLab(seedDb(today, { labels }));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    return { svc, fake };
  };

  it('bootstraps labels', async () => {
    const { svc } = await setup(false);
    expect(svc.missingLabels.length).toBe(LABEL_DEFS.length);
    await svc.ensureLabels();
    await svc.init();
    expect(svc.missingLabels).toEqual([]);
  });

  it('captures a meeting end to end', async () => {
    const { svc, fake } = await setup();
    const notes = `- DECISION: Adopt OpenTelemetry
- ACTION @lukas.brunner: confirm budget due:fri
- TODO: draft OTel rollout plan
- STANDARD: Tracing headers`;
    const drafts = parseNotes(notes, opts);
    const r = await svc.captureMeeting({ title: 'Observability', date: today, attendees: 'Lukas', notes }, drafts);
    expect(r.errors).toEqual([]);
    expect(r.created.map((c) => c.kind)).toEqual(['decision', 'action', 'action', 'action']);
    const decision = r.created[0];
    expect(decision.open).toBe(false);
    expect(r.created[1].assignee?.username).toBe('lukas.brunner');
    expect(r.created[2].assignee?.username).toBe('marco');
    // A STANDARD line becomes an action to write the standard, linked to the meeting.
    expect(r.created[3]).toMatchObject({ title: 'Write standard: Tracing headers', newStandard: true });
    expect(r.created[3].meetingIid).toBe(r.meetingIid);
    const meeting = fake.db.issues.find((i) => i.iid === r.meetingIid)!;
    expect(meeting.state).toBe('closed');
    expect(meeting.description).toContain('### Decisions\n- #');
    const items = await svc.loadItems();
    expect(items.filter((i) => i.meetingIid === r.meetingIid)).toHaveLength(4);
  });

  it('reports an unknown assignee without aborting the meeting', async () => {
    const { svc } = await setup();
    const drafts = parseNotes('- ACTION @nobody: x\n- TODO: y', opts);
    const r = await svc.captureMeeting({ title: 'M', date: today, attendees: '', notes: '' }, drafts);
    expect(r.created).toHaveLength(1);
    expect(r.errors[0]).toMatch(/@nobody not found/);
    expect(r.failed).toEqual([{ line: 1, error: 'GitLab user @nobody not found' }]);
  });

  it('keeps the failed lines with their details, in order, to retry', () => {
    const notes = 'Intro\nACTION @nobody: x\n  detail one\n  - detail two\nTODO: y\nDONE #999\n  not a detail of an update';
    expect(linesWithDetails(notes, [6, 2])).toBe('ACTION @nobody: x\n  detail one\n  - detail two\nDONE #999\n  not a detail of an update');
    expect(linesWithDetails(notes, [])).toBe('');
  });

  it("keeps an owner who isn't a project member: assigned to you, named in the description, with a warning", async () => {
    const { svc, fake } = await setup();
    fake.db.outsiders = [{ id: 99, username: 'dominic', name: 'Dominic' }];
    const drafts = parseNotes('- ACTION @dominic: check the logs due:fri', opts);
    const r = await svc.captureMeeting({ title: 'M', date: today, attendees: '', notes: '' }, drafts);
    expect(r.errors).toEqual([]);
    expect(r.created[0].assignee?.username).toBe('marco');
    expect(r.created[0].description).toContain('**Owner:** @dominic (not a member of this project');
    expect(r.warnings).toEqual(['Check the logs: @dominic is not a member of architecture/follow-ups, so GitLab can\'t assign it to them; assigned to you instead']);
    // Reassigning to them says why instead of leaving the item without an owner.
    await expect(svc.assign(r.created[0], 'dominic')).rejects.toThrow(/not a member of architecture\/follow-ups/);
  });

  it('adds items to a saved meeting: created, linked, listed in its outcomes, notes kept', async () => {
    const { svc, fake } = await setup();
    const first = await svc.captureMeeting({ title: 'Platform sync', date: today, attendees: '', notes: 'Talked.' }, parseNotes('- DECISION: Use cosign', opts));
    const meeting = (await svc.loadItems()).find((i) => i.iid === first.meetingIid) ?? (await svc.fetch({ projectId: 11, iid: first.meetingIid }))!;
    // Someone edits the meeting in GitLab meanwhile: that edit must survive.
    const issue = fake.db.issues.find((i) => i.iid === first.meetingIid)!;
    issue.description = issue.description!.replace('Talked.', 'Talked a lot.');
    const notes = '- ACTION @anna.keller: size the cluster due:fri\n- DECISION: Keep RabbitMQ for now';
    const parsed = parseMeeting(notes, opts);
    const r = await svc.addToMeeting(meeting, notes, parsed.items, parsed.updates, today);
    expect(r.errors).toEqual([]);
    expect(r.created.map((c) => [c.kind, c.meetingIid])).toEqual([['action', first.meetingIid], ['decision', first.meetingIid]]);
    const desc = fake.db.issues.find((i) => i.iid === first.meetingIid)!.description!;
    expect(desc).toContain('Talked a lot.');
    expect(desc).toContain(`### Added ${today}\n\n- ACTION @anna.keller: size the cluster due:fri`);
    expect(desc.indexOf('### Added')).toBeLessThan(desc.indexOf('## Outcomes'));
    expect(desc).toMatch(new RegExp(`### Decisions\\n- #\\d+ Use cosign\\n- #${r.created[1].iid} Keep RabbitMQ for now\\n`));
    expect(desc).toContain(`### Actions\n- #${r.created[0].iid} Size the cluster`);
    const items = await svc.loadItems();
    expect(items.filter((i) => i.meetingIid === first.meetingIid)).toHaveLength(3);
  });

  it('nudges the assignee and pushes the follow-up date', async () => {
    const { svc, fake } = await setup();
    const it0 = (await svc.loadItems()).find((i) => i.assignee?.username === 'jonas.weber')!;
    const upd = await svc.nudge(it0, 'any update?', 3);
    expect(fake.db.notes[`11:${it0.iid}`].filter((n) => !n.system)[0].body).toBe('@jonas.weber any update?');
    expect(upd!.due! > today).toBe(true);
  });

  it('nudging counts from the later of today and the due date (L24)', async () => {
    const { svc } = await setup();
    const it0 = (await svc.loadItems()).find((i) => i.assignee?.username === 'jonas.weber')!;
    const soon = await svc.setDue(it0, addDays(todayIso(), 2));
    expect((await svc.nudge(soon!, 'any update?'))!.due).toBe(addDays(todayIso(), 5));
    const late = await svc.setDue(it0, addDays(todayIso(), -4));
    expect((await svc.nudge(late!, 'any update?'))!.due).toBe(addDays(todayIso(), 3));
  });
});

describe('connecting', () => {
  it('says which setting is wrong when a project is not found', async () => {
    const fake = createFakeGitLab(seedDb('2026-11-26'));
    const gl = new GitLab('https://gitlab.demo.local', 't', fake.fetch);
    const svc = new Service(gl, { ...demoSettings, followupsProject: 'arch-pilot-marco/follow-ups' });
    await expect(svc.init()).rejects.toThrow(
      'Follow-ups project "arch-pilot-marco/follow-ups" wasn\'t found on https://gitlab.demo.local. Use its full path as in its URL',
    );
    await expect(new Service(gl, { ...demoSettings, followupsProject: ' ' }).init()).rejects.toThrow('Follow-ups project is empty');
  });
});

describe('settings in the browser', () => {
  it('keeps the real GitLab settings when the demo is tried, and offers them again', async () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    const { saveSettings, loadSettings, loadRealSettings, defaultSettings } = await import('../src/lib/settings');
    const real = { ...defaultSettings, baseUrl: 'https://gitlab.com', token: 'glpat-x', followupsProject: 'arch-pilot-marco/follow-ups' };
    saveSettings(real);
    saveSettings({ ...demoSettings });
    expect(loadSettings().demo).toBe(true);
    expect(loadRealSettings()).toMatchObject({ baseUrl: 'https://gitlab.com', followupsProject: 'arch-pilot-marco/follow-ups', demo: false });
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });
});

describe('adding to a saved meeting (pure)', () => {
  const base = `**Date:** 2026-11-26\n\n## Notes\n\nTalked.\n\n## Outcomes\n### Actions\n- #3 First\n\n### Updated\n- #7 Old — done\n\n<!-- fu:series=x -->\n`;
  it('adds notes before the outcomes and lines to the existing lists, keeping markers', () => {
    const out = addToMeetingDescription(base, { date: '2026-11-27', notes: 'ACTION: Second', decisions: ['- #9 Chosen'], actions: ['- #8 Second'], updated: ['- #4 Other — pushed'] });
    expect(out).toBe(
      `**Date:** 2026-11-26\n\n## Notes\n\nTalked.\n\n### Added 2026-11-27\n\nACTION: Second\n\n## Outcomes\n### Actions\n- #3 First\n- #8 Second\n\n### Updated\n- #7 Old — done\n- #4 Other — pushed\n\n### Decisions\n- #9 Chosen\n<!-- fu:series=x -->\n`,
    );
    expect(meetingUpdates(out).map((u) => u.iid)).toEqual([7, 4]);
  });
  it('creates the outcomes when the meeting has none', () => {
    expect(addToMeetingDescription('## Notes\n\nx\n', { date: 'd', notes: '', decisions: [], actions: ['- #1 A'], updated: [] })).toBe('## Notes\n\nx\n\n## Outcomes\n### Actions\n- #1 A\n');
  });
});

describe('weekly digest', () => {
  const u = (username: string) => ({ id: username.length, username, name: username });
  const it0 = (p: Partial<Item> & { iid: number }): Item => ({
    projectId: 11, kind: 'action', title: `Item ${p.iid}`, description: '', open: true, author: u('marco'), labels: [], webUrl: '',
    createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z', notesCount: 0, ...p,
  });
  const items: Item[] = [
    it0({ iid: 1, title: 'Late one', assignee: u('anna'), due: '2026-11-15' }),
    it0({ iid: 2, title: 'Mine, late', assignee: u('marco'), due: '2026-11-17' }),
    it0({ iid: 3, title: 'Anna again', assignee: u('anna'), due: '2026-11-20' }),
    it0({ iid: 4, title: 'Jonas', assignee: u('jonas') }),
    it0({ iid: 5, kind: 'decision', title: 'Use Kafka', open: false, createdAt: '2026-11-16T09:00:00Z', meetingIid: 9 }),
    it0({ iid: 6, kind: 'decision', title: 'Old decision', open: false, createdAt: '2026-10-01T09:00:00Z' }),
    it0({ iid: 7, kind: 'adoption', title: 'Payments: adopt', assignee: u('priya'), due: '2026-11-10', adoption: { std: 'api-errors', version: '1.1', team: 'Payments' } }),
    it0({ iid: 8, kind: 'adoption', title: 'Cards: adopt', open: false, closedAt: '2026-11-17T08:00:00Z', adoption: { std: 'api-errors', version: '1.1', team: 'Cards' } }),
    it0({ iid: 10, title: 'Done', open: false, closedAt: '2026-11-14T08:00:00Z' }),
  ];

  it('lists overdue items, who owes what, the week\'s decisions and adoptions', () => {
    const d = buildDigest(items, { today, me: 'marco', project: 'arch/follow-ups' });
    expect(d.from).toBe('2026-11-12');
    expect(d.counts).toEqual({ overdue: 3, waiting: 4, people: 3, decisions: 1, adoptionsOpen: 1, adopted: 1, closed: 1 });
    expect(d.markdown).toContain('## Weekly digest, 2026-11-12 to 2026-11-18');
    expect(d.markdown).toContain('### Overdue (3)\n\n- arch/follow-ups#7 Payments: adopt, @priya, 8 days late\n- arch/follow-ups#1 Late one, @anna, 3 days late\n- arch/follow-ups#2 Mine, late, @marco, 1 day late');
    expect(d.markdown).toContain('**@anna** (2)\n\n- arch/follow-ups#1 Late one,');
    expect(d.markdown).toContain('### Decisions this week (1)\n\n- arch/follow-ups#5 Use Kafka (in #9)');
    expect(d.markdown).not.toContain('Old decision');
    expect(d.markdown).toContain('- **api-errors v1.1**: Cards adopted, Payments late (due 2026-11-10)');
    expect(d.markdown).toContain('1 action was closed this week.');
  });

  it('says so when there is nothing to report', () => {
    expect(buildDigest([], { today, me: 'marco', project: 'p' }).markdown).toContain('Nothing overdue, nobody to chase');
  });

  it('posts the digest as a comment on the configured issue', async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    const target = fake.db.issues.find((i) => i.project_id === 11)!;
    const url = await svc.postDigest(target.iid, '## Weekly digest');
    expect(url).toBe(target.web_url);
    expect(fake.db.notes[`11:${target.iid}`].filter((n) => !n.system).map((n) => n.body)).toContain('## Weekly digest');
    await expect(svc.postDigest(99999, 'x')).rejects.toThrow();
  });
});
