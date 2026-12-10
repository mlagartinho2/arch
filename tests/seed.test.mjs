// The test-GitLab seeder (scripts/seed-test-gitlab.mjs), against a small in-memory GitLab.
import { describe, expect, it } from 'vitest';
import { SEED_LABELS, localDate, seed, topicsYml } from '../scripts/seed-test-gitlab.mjs';
import { labelDef, toItem } from '../src/lib/model';
import { matrixCell } from '../src/lib/topics';
import { parseTopicsYaml } from '../src/lib/topics';
import { parseGradle, parsePom } from '../src/lib/components';

function fakeGitLab({ topLevelGroupsByApi = false } = {}) {
  const groups = [{ id: 1, full_path: 'arch-pilot-marco' }];
  const projects = [];
  const files = new Map();
  const calls = [];
  const users = [{ id: 7, username: 'marco' }, { id: 8, username: 'marco.test' }];
  const members = [];
  const labels = [];
  const issues = [];
  let next = 100;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname.replace('/api/v4', ''));
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push(`${method} ${path}`);
    if (init.headers['PRIVATE-TOKEN'] !== 't') return json({ message: '401 Unauthorized' }, 401);
    let m;
    if (path === '/user') return json(users[0]);
    if (path === '/users') return json(users.filter((x) => x.username === u.searchParams.get('username')));
    if ((m = path.match(/^\/projects\/(\d+)\/members\/all\/(\d+)$/))) {
      const x = members.find((y) => y.project === Number(m[1]) && y.user_id === Number(m[2]));
      return x ? json(x) : json({ message: '404 Not found' }, 404);
    }
    if ((m = path.match(/^\/projects\/(\d+)\/members$/)) && method === 'POST') {
      members.push({ project: Number(m[1]), ...body });
      return json(body, 201);
    }
    if ((m = path.match(/^\/projects\/(\d+)\/labels$/))) {
      if (method === 'POST') {
        labels.push(body);
        return json(body, 201);
      }
      return json(labels.filter((l) => l.name.includes(u.searchParams.get('search') ?? '')));
    }
    if ((m = path.match(/^\/projects\/(\d+)\/issues$/))) {
      if (method === 'POST') {
        const iid = issues.length + 1;
        const assignee = users.find((x) => x.id === body.assignee_ids?.[0]);
        const issue = { iid, project_id: Number(m[1]), state: 'opened', title: body.title, description: body.description, labels: body.labels.split(','), due_date: body.due_date, assignees: assignee ? [assignee] : [], web_url: '', created_at: '', updated_at: '' };
        issues.push(issue);
        return json(issue, 201);
      }
      return json(issues.filter((i) => i.title.includes(u.searchParams.get('search') ?? '')));
    }
    if ((m = path.match(/^\/groups\/(.+)$/)) && method === 'GET') {
      const g = groups.find((x) => x.full_path === m[1]);
      return g ? json(g) : json({ message: '404 Group Not Found' }, 404);
    }
    if (path === '/groups' && method === 'POST') {
      const parent = groups.find((g) => g.id === body.parent_id);
      if (!parent && !topLevelGroupsByApi) return json({ message: 'You do not have permission to create a top-level group' }, 403);
      const g = { id: next++, full_path: parent ? `${parent.full_path}/${body.path}` : body.path };
      groups.push(g);
      return json(g, 201);
    }
    if ((m = path.match(/^\/projects\/(\d+)\/repository\/files\/(.+)$/))) {
      const key = `${m[1]}:${m[2]}`;
      if (method === 'GET') return files.has(key) ? json({ content: Buffer.from(files.get(key)).toString('base64') }) : json({ message: '404 File Not Found' }, 404);
      if (method === 'POST' && files.has(key)) return json({ message: 'A file with this name already exists' }, 400);
      files.set(key, body.content);
      return json({ file_path: m[2] }, method === 'POST' ? 201 : 200);
    }
    if ((m = path.match(/^\/projects\/(.+)$/)) && method === 'GET') {
      const p = projects.find((x) => x.path_with_namespace === m[1]);
      return p ? json(p) : json({ message: '404 Project Not Found' }, 404);
    }
    if (path === '/projects' && method === 'POST') {
      const ns = groups.find((g) => g.id === body.namespace_id);
      const p = { id: next++, path_with_namespace: `${ns.full_path}/${body.path}`, default_branch: body.default_branch };
      projects.push(p);
      return json(p, 201);
    }
    return json({ message: `no route ${method} ${path}` }, 404);
  };
  return { fetch, groups, projects, files, calls, members, labels, issues };
}

const quiet = () => {};

describe('seed-test-gitlab', () => {
  it('builds the test group once; a second run changes nothing', async () => {
    const gl = fakeGitLab();
    const r = await seed({ base: 'https://gitlab.example/', token: 't', group: 'arch-pilot-marco', fetch: gl.fetch, log: quiet });
    expect(r.settings).toEqual({
      'GitLab URL': 'https://gitlab.example',
      'Follow-ups project': 'arch-pilot-marco/follow-ups',
      'Standards repository': 'arch-pilot-marco/standards',
      'Standards folder': 'standards',
      'Topics file': 'topics.yml',
    });
    expect(gl.groups.map((g) => g.full_path)).toEqual(['arch-pilot-marco', 'arch-pilot-marco/crew-payments', 'arch-pilot-marco/crew-cards', 'arch-pilot-marco/crew-lending']);
    expect(gl.projects).toHaveLength(8);
    // 3 subgroups, 2 projects, 3 files in standards, 6 components with a build file each, 4 labels, 3 issues
    expect(r.writes).toBe(3 + 2 + 3 + 6 * 2 + 4 + 3);

    const again = await seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', fetch: gl.fetch, log: quiet });
    expect(again.writes).toBe(0);
    const before = gl.calls.length;
    await seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', fetch: gl.fetch, log: quiet, dryRun: true });
    expect(gl.calls.slice(before).every((c) => c.startsWith('GET'))).toBe(true);
  });

  it('writes a topics.yml and build files that Arch reads without problems', async () => {
    const gl = fakeGitLab();
    await seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', fetch: gl.fetch, log: quiet });
    const std = gl.projects.find((p) => p.path_with_namespace.endsWith('/standards'));
    const cfg = parseTopicsYaml(gl.files.get(`${std.id}:topics.yml`));
    expect(cfg.problems).toEqual([]);
    expect(cfg.teams.map((t) => [t.name, t.group])).toEqual([
      ['Payments', 'arch-pilot-marco/crew-payments'],
      ['Cards', 'arch-pilot-marco/crew-cards'],
      ['Lending', 'arch-pilot-marco/crew-lending'],
    ]);
    expect(cfg.topics.find((t) => t.id === 'updates').baseline['spring-boot'].minimum).toBe('3.5');
    const file = (name, f) => gl.files.get(`${gl.projects.find((p) => p.path_with_namespace.endsWith(`/${name}`)).id}:${f}`);
    expect(parsePom(file('ledger', 'pom.xml'))).toEqual({ versions: { java: '17', tomcat: '9.0.85' }, war: true });
    expect(parsePom(file('cards-api', 'pom.xml')).versions).toEqual({ 'spring-boot': '4.0.0', java: '25' });
    expect(parseGradle(file('lending-api', 'build.gradle.kts')).versions).toEqual({ 'spring-boot': '3.3.2', java: '21' });
    expect(topicsYml('marco', 'g')).toContain('group: g/crew-cards');
  });

  it('adds late follow-ups that show Remind and Nudge; --member owns them (L23)', async () => {
    const gl = fakeGitLab();
    const r = await seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', member: '@marco.test', fetch: gl.fetch, log: quiet });
    expect(r.owner).toBe('marco.test');
    const fu = gl.projects.find((p) => p.path_with_namespace.endsWith('/follow-ups'));
    expect(gl.members).toEqual([{ project: fu.id, user_id: 8, access_level: 30 }]);
    // The labels get Arch's colours.
    for (const l of gl.labels) expect(l.color).toBe(labelDef(l.name).color);
    expect(gl.labels.map((l) => l.name)).toEqual(SEED_LABELS.map((l) => l.name));

    const items = gl.issues.map(toItem);
    const action = items.find((i) => i.kind === 'action' && !i.campaign);
    expect(action).toMatchObject({ due: localDate(-3), assignee: { username: 'marco.test' } });
    const std = gl.projects.find((p) => p.path_with_namespace.endsWith('/standards'));
    const cfg = parseTopicsYaml(gl.files.get(`${std.id}:topics.yml`));
    const cell = matrixCell(items, cfg.teams.find((t) => t.name === 'Cards'), cfg.topics.find((t) => t.id === 'java'), new Map(), localDate());
    expect(cell).toMatchObject({ state: 'late', late: 1 });

    const again = await seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', member: 'marco.test', fetch: gl.fetch, log: quiet });
    expect(again.writes).toBe(0);
    await expect(seed({ base: 'https://gitlab.example', token: 't', group: 'arch-pilot-marco', member: 'nobody', fetch: gl.fetch, log: quiet })).rejects.toThrow('@nobody is not a user');
  });

  it('explains what to do when the top-level group is missing and the API may not create it', async () => {
    const gl = fakeGitLab();
    await expect(seed({ base: 'https://gitlab.example', token: 't', group: 'someone-else', fetch: gl.fetch, log: quiet })).rejects.toThrow(
      /doesn't exist, and GitLab didn't let the API create it .*create it in the web UI first/,
    );
    await expect(seed({ base: 'https://gitlab.example', token: 'wrong', group: 'arch-pilot-marco', fetch: gl.fetch, log: quiet })).rejects.toThrow('GET /user → 401');
  });
});
