#!/usr/bin/env node
// Builds a small, made-up test setup for Arch on a GitLab instance (GitLab.com Free works):
//
//   <group>/follow-ups                      Arch's issues (meetings, actions, decisions, campaigns)
//   <group>/standards                       standards as files, topics.yml, and the wiki
//   <group>/crew-payments|cards|lending/…   three "teams", each with two components (pom.xml / build.gradle.kts)
//
// Every SME and contact in topics.yml is you, since a test group has no colleagues. Running it again changes
// nothing that is already there (files are updated only if their content differs).
//
// Usage (Node 18 or later, no dependencies):
//   read -s GITLAB_TOKEN && export GITLAB_TOKEN      # a personal access token with the api scope
//   node scripts/seed-test-gitlab.mjs --group arch-pilot-<you> [--url https://gitlab.com] [--dry-run]
//
// On GitLab.com, create the top-level group in the web UI first (New group → Create group, private):
// GitLab.com doesn't let the API create top-level groups. Subgroups and projects are created here.

import { pathToFileURL } from 'node:url';

const TEAMS = [
  {
    path: 'crew-payments',
    name: 'Payments',
    components: [
      { path: 'payments-api', file: 'pom.xml', content: () => pom({ boot: '3.5.3', java: '21' }) },
      { path: 'ledger', file: 'pom.xml', content: () => pom({ java: '17', war: true, tomcat: '9.0.85' }) },
    ],
  },
  {
    path: 'crew-cards',
    name: 'Cards',
    components: [
      { path: 'cards-api', file: 'pom.xml', content: () => pom({ boot: '4.0.0', java: '25' }) },
      { path: 'cards-statements', file: 'pom.xml', content: () => pom({ boot: '3.2.4', java: '17' }) },
    ],
  },
  {
    path: 'crew-lending',
    name: 'Lending',
    components: [
      { path: 'lending-api', file: 'build.gradle.kts', content: () => gradleKts({ boot: '3.3.2', java: '21' }) },
      { path: 'loan-calculator', file: 'pom.xml', content: () => pom({ java: '21', war: true, tomcat: '10.1.30' }) },
    ],
  },
];

function pom({ boot, java, war, tomcat }) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    '  <modelVersion>4.0.0</modelVersion>',
    ...(boot
      ? ['  <parent>', '    <groupId>org.springframework.boot</groupId>', '    <artifactId>spring-boot-starter-parent</artifactId>', `    <version>${boot}</version>`, '  </parent>']
      : []),
    '  <groupId>com.example.arch-pilot</groupId>',
    '  <artifactId>service</artifactId>',
    '  <version>1.0.0</version>',
    ...(war ? ['  <packaging>war</packaging>'] : []),
    '  <properties>',
    `    <java.version>${java}</java.version>`,
    ...(tomcat ? [`    <tomcat.version>${tomcat}</tomcat.version>`] : []),
    '  </properties>',
    '</project>',
    '',
  ].join('\n');
}

function gradleKts({ boot, java }) {
  return `plugins {\n  java\n  id("org.springframework.boot") version "${boot}"\n}\n\njava {\n  toolchain { languageVersion = JavaLanguageVersion.of(${java}) }\n}\n`;
}

export function topicsYml(me, group) {
  const contacts = `{ rest: ${me}, java: ${me}, vulnerabilities: ${me}, updates: ${me} }`;
  return `# Test setup for Arch: topics, their SMEs and each team's contacts. Change it through a merge request.
# Everyone is ${me} here; put real usernames in when colleagues join.
topics:
  - { id: architecture, name: Architecture, kind: decentral, sme: ${me}, categories: [architecture], round: Architecture Board, every: 14 }
  - { id: rest, name: REST services, kind: decentral, sme: ${me}, categories: [api], round: API guild, every: 14 }
  - { id: java, name: Java, kind: decentral, sme: ${me}, round: Java round, every: 14 }
  - { id: vulnerabilities, name: Vulnerabilities, kind: cross-cutting, sme: ${me}, categories: [security] }
  - id: updates
    name: Component updates
    kind: cross-cutting
    sme: ${me}
    description: Java, Spring Boot and Tomcat versions of every component, against the supported versions.
    baseline:
      java: { minimum: "21", latest: "25", allowed: [{ version: "17", until: 2027-03-31 }] }
      spring-boot: { minimum: "3.5", latest: "4.0" }
      tomcat: { minimum: "10.1", latest: "11.0", note: standalone (WAR) only }

teams:
${TEAMS.map((t) => `  - name: ${t.name}\n    group: ${group}/${t.path}\n    contacts: ${contacts}`).join('\n')}
`;
}

function standard({ id, title, category, tags, me, body }) {
  return `---
id: ${id}
title: ${title}
category: ${category}
tags: [${tags.join(', ')}]
version: 1.0
status: active
owner: ${me}
updated: ${new Date().toISOString().slice(0, 10)}
---

# ${title}

${body}

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | ${new Date().toISOString().slice(0, 10)} | Initial version |
`;
}

const STANDARDS = (me) => [
  {
    path: 'standards/api/api-error-format.md',
    content: standard({
      id: 'api-error-format',
      title: 'API error format (RFC 7807)',
      category: 'api',
      tags: ['rest', 'errors'],
      me,
      body: '## Context\nClients need one predictable error shape across all public REST APIs.\n\n## The standard\n- Public REST APIs **MUST** return `application/problem+json` for every 4xx and 5xx response.\n- Responses **MUST** include `type`, `title` and `status`.\n\n## How to adopt\n1. Use the shared error handler.',
    }),
  },
  {
    path: 'standards/security/dependency-vulnerability-sla.md',
    content: standard({
      id: 'dependency-vulnerability-sla',
      title: 'Dependency vulnerability SLA',
      category: 'security',
      tags: ['cve', 'sla'],
      me,
      body: '## The standard\n- Critical vulnerabilities in dependencies **MUST** be fixed within 7 days, high ones within 30 days.\n\n## How to adopt\n1. Turn on dependency scanning in CI.',
    }),
  },
];

/**
 * Creates (or finds) the test setup. `fetch` and `log` can be replaced, for tests.
 * Returns what Arch's Settings need.
 */
export async function seed({ base, token, group, fetch = globalThis.fetch, log = console.log, dryRun = false }) {
  base = base.replace(/\/+$/, '');
  const enc = encodeURIComponent;
  let writes = 0;

  async function api(method, path, body) {
    let res;
    try {
      res = await fetch(`${base}/api/v4${path}`, {
        method,
        headers: { 'PRIVATE-TOKEN': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error(`Couldn't reach ${base} (${e.cause?.code ?? e.cause?.message ?? e.message}). Check the URL and your network or proxy.`);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const why = typeof data === 'object' && data ? JSON.stringify(data.message ?? data.error ?? data) : String(data).slice(0, 200);
      const err = new Error(`${method} ${path} → ${res.status} ${why}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  const find = (path) =>
    api('GET', path).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    });
  async function write(method, path, body, what) {
    writes++;
    if (dryRun) {
      log(`  would ${what}`);
      return null;
    }
    log(`  ${what}`);
    return api(method, path, body);
  }

  const me = await api('GET', '/user');
  log(`Signed in as @${me.username} on ${base}${dryRun ? ' (dry run: nothing is changed)' : ''}`);

  async function ensureGroup(fullPath, name, parent) {
    const found = await find(`/groups/${enc(fullPath)}`);
    if (found) return found;
    try {
      const created = await write(
        'POST',
        '/groups',
        { name, path: fullPath.split('/').pop(), visibility: 'private', ...(parent ? { parent_id: parent.id } : {}) },
        `create group ${fullPath}`,
      );
      return created ?? { id: -1, full_path: fullPath };
    } catch (e) {
      if (!parent) {
        throw new Error(
          `The group "${fullPath}" doesn't exist, and GitLab didn't let the API create it (${e.message}). ` +
            'On GitLab.com, create it in the web UI first (New group → Create group, private), then run this again.',
        );
      }
      throw e;
    }
  }

  async function ensureProject(ns, path, extra = {}) {
    const full = `${ns.full_path}/${path}`;
    const found = await find(`/projects/${enc(full)}`);
    if (found) return found;
    const created = await write(
      'POST',
      '/projects',
      { name: path, path, namespace_id: ns.id, visibility: 'private', initialize_with_readme: true, default_branch: 'main', ...extra },
      `create project ${full}`,
    );
    return created ?? { id: -1, path_with_namespace: full, default_branch: 'main' };
  }

  async function ensureFile(project, path, content, message) {
    const branch = project.default_branch || 'main';
    if (project.id === -1) return write('POST', '', null, `add ${path} to ${project.path_with_namespace}`);
    const found = await find(`/projects/${project.id}/repository/files/${enc(path)}?ref=${enc(branch)}`);
    if (found) {
      const now = typeof atob === 'function' ? new TextDecoder().decode(Uint8Array.from(atob(found.content ?? ''), (c) => c.charCodeAt(0))) : '';
      if (now === content) return null;
      return write('PUT', `/projects/${project.id}/repository/files/${enc(path)}`, { branch, content, commit_message: `Update ${path}` }, `update ${path} in ${project.path_with_namespace}`);
    }
    return write('POST', `/projects/${project.id}/repository/files/${enc(path)}`, { branch, content, commit_message: message }, `add ${path} to ${project.path_with_namespace}`);
  }

  const top = await ensureGroup(group, group.split('/').pop());
  log(`Group ${top.full_path}`);

  const followups = await ensureProject(top, 'follow-ups', { description: "Arch's issues: meetings, actions, decisions, adoption and campaigns (test data)" });
  const standards = await ensureProject(top, 'standards', { description: 'Standards, topics.yml and the wiki (test data)', wiki_access_level: 'enabled' });
  await ensureFile(standards, 'topics.yml', topicsYml(me.username, top.full_path), 'Add topics.yml for Arch');
  for (const s of STANDARDS(me.username)) await ensureFile(standards, s.path, s.content, `Add ${s.path}`);

  for (const t of TEAMS) {
    const g = await ensureGroup(`${top.full_path}/${t.path}`, t.name, top);
    for (const c of t.components) {
      const p = await ensureProject(g, c.path, { description: `${t.name} team component (test data)` });
      await ensureFile(p, c.file, c.content(), `Add ${c.file}`);
    }
  }

  const settings = {
    'GitLab URL': base,
    'Follow-ups project': followups.path_with_namespace,
    'Standards repository': standards.path_with_namespace,
    'Standards folder': 'standards',
    'Topics file': 'topics.yml',
  };
  log(`\n${writes ? (dryRun ? `${writes} changes would be made.` : `Done: ${writes} changes.`) : 'Everything was already there.'}`);
  log('\nIn Arch → Settings:');
  for (const [k, v] of Object.entries(settings)) log(`  ${k.padEnd(22)} ${v}`);
  log('  Token                  the same personal access token\nThen click "Create labels" on the banner.');
  return { settings, writes, me: me.username };
}

// ---------- command line ----------

const isMain = typeof process !== 'undefined' && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const group = opt('group');
  const token = process.env.GITLAB_TOKEN;
  if (!group || !token || args.includes('--help')) {
    console.error('Usage: GITLAB_TOKEN=<token with api scope> node scripts/seed-test-gitlab.mjs --group <group path> [--url https://gitlab.com] [--dry-run]');
    process.exit(group && token ? 0 : 1);
  }
  seed({ base: opt('url') ?? 'https://gitlab.com', token, group, dryRun: args.includes('--dry-run') }).catch((e) => {
    console.error(`\n✗ ${e.message}`);
    process.exit(1);
  });
}
