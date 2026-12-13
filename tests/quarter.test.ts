import { describe, expect, it } from 'vitest';
import { GitLab } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { earlyRequests } from '../src/lib/capacity';
import { handoverCandidates, handoverNote, moveEpicNote, planPath, planSnapshot, planYaml, quarterPeople } from '../src/lib/quarter';

const today = '2026-12-11'; // 26Q4: Quarter Planning for 27Q1

const setup = async () => {
  const fake = createFakeGitLab(seedDb(today));
  const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
  await svc.init();
  await svc.loadItems();
  const cfg = svc.topics.capacity!;
  const load = async () => (await svc.loadPlan(['26Q4', '27Q1'])).issues;
  const early = () => earlyRequests(svc.earlyIssues, svc.topics.topics, today);
  return { svc, cfg, load, early };
};

describe('quarter planning', () => {
  it('shows the next quarter per person, with carry-over from the current one, requests and early requests', async () => {
    const { cfg, load, early } = await setup();
    const all = await load();
    const ps = quarterPeople(cfg, '27Q1', all, early(), true);
    const lukas = ps.find((p) => p.username === 'lukas.brunner')!;
    expect(lukas.load.booked).toBe(18); // Outbox pattern standard 8 + Data contracts standard 10
    expect(lukas.carry.map((i) => i.title)).toContain('Consumer group guideline'); // in progress in 26Q4
    expect(lukas.carry.map((i) => i.title)).not.toContain('Virtual threads spike'); // done
    expect(lukas.planned).toBe(Math.round((lukas.load.booked + lukas.carryDays) * 10) / 10);
    expect(lukas.requests.map((i) => i.title)).toEqual(['Data contracts standard']);
    const priya = ps.find((p) => p.username === 'priya.nair')!;
    expect(priya.early.map((r) => r.title)).toEqual(['LLM vendor evaluation for customer insights']);
    expect(priya.earlyDays).toBe(10);
    const without = quarterPeople(cfg, '27Q1', all, early(), false).find((p) => p.username === 'lukas.brunner')!;
    expect(without.planned).toBe(18);

    const c = handoverCandidates(cfg, lukas.carry.find((i) => i.title === 'Consumer group guideline')!, ps);
    expect(c.map((x) => x.username)).not.toContain('lukas.brunner');
    expect(c[0].after).toBeLessThanOrEqual(c[c.length - 1].after);
  });

  it('writes the notes with quick actions, and the plan file per year', () => {
    expect(moveEpicNote('27Q2', 'Later.')).toBe('<!-- arch:planning=move -->\nLater.\n\n/label ~"Increment::27Q2"');
    expect(handoverNote(['a', 'b'], 'b', 'Balance.')).toBe('<!-- arch:planning=handover -->\nBalance.\n\n/assign @b\n/unassign @a');
    expect(planPath('27Q1')).toBe('plans/2027.yml');
    const snap = { committed: '2026-12-11', available: 42, planned: 40, people: [{ username: 'a', available: 42, own: 10, teams: 20, carry: 10, planned: 40 }], epics: [{ title: 'Kafka: part 2', url: 'u', team: null, days: 10 }] };
    const one = planYaml(null, '27Q1', snap);
    expect(one).toContain('# Quarter plans of the architecture team');
    expect(one).toContain('27Q1:\n  committed: 2026-12-11');
    expect(one).toContain('title: "Kafka: part 2"');
    const two = planYaml(one, '27Q2', snap);
    const again = planYaml(two, '27Q1', { ...snap, planned: 41 });
    expect(again.indexOf('27Q1:')).toBeLessThan(again.indexOf('27Q2:'));
    expect(again.match(/27Q1:/g)).toHaveLength(1);
    expect(again).toContain('planned: 41');
    expect(planYaml('key: [broken', '27Q1', snap)).toContain('# key: [broken');
  });

  it('moves our epic, hands an issue over, sets a weight and commits the plan, through the fake GitLab', async () => {
    const { svc, cfg, load, early } = await setup();
    let all = await load();
    const outbox = all.find((i) => i.title === 'Outbox pattern standard')!;
    expect(outbox.epic.gid).toMatch(/^gid:\/\/gitlab\/WorkItem\/\d+$/);
    await svc.moveEpic(outbox.epic, '27Q2', 'Later.');
    all = await load();
    expect(all.find((i) => i.title === 'Outbox pattern standard')).toBeUndefined();
    expect((await svc.loadPlan(['27Q2'])).issues.find((i) => i.title === 'Outbox pattern standard')?.epic.increment).toBe('27Q2');

    const java = all.find((i) => i.title === 'Java 21 migration support')!;
    await svc.handOver(java, ['lukas.brunner'], 'priya.nair', 'Balance.');
    const test = all.find((i) => i.title === 'Testcontainers rollout')!;
    await svc.setWeight(test, 4);
    // GitLab has all three: read again.
    svc.clearPlan();
    all = await load();
    expect(all.find((i) => i.title === 'Java 21 migration support')?.assignees).toEqual(['priya.nair']);
    expect(all.find((i) => i.title === 'Testcontainers rollout')?.weight).toBe(4);
    expect((await svc.loadPlan(['27Q2'])).issues.some((i) => i.title === 'Outbox pattern standard')).toBe(true);

    const ps = quarterPeople(cfg, '27Q1', all, early(), true);
    const snap = planSnapshot(cfg, '27Q1', ps, all, true, today);
    expect(snap.people).toHaveLength(cfg.people.length);
    expect(snap.planned).toBe(Math.round(ps.reduce((n, p) => n + p.planned, 0) * 10) / 10);
    const url = await svc.commitPlan('27Q1', snap);
    expect(url).toMatch(/merge_requests\/\d+$/);
    expect(await svc.commitPlan('27Q1', { ...snap, planned: 1 })).toBe(url); // the open merge request is updated
    const file = await svc.gl.rawFile(svc.project.id, 'plans/2027.yml', 'arch/plan-27Q1');
    expect(file).toContain('planned: 1\n');
  });

  it("refuses a move GitLab didn't apply", async () => {
    const { svc, load } = await setup();
    const all = await load();
    const outbox = all.find((i) => i.title === 'Outbox pattern standard')!;
    await expect(svc.moveEpic({ ...outbox.epic, gid: 'gid://gitlab/WorkItem/1' }, '27Q2', 'x')).rejects.toThrow(/didn't take the comment/);
  });
});
