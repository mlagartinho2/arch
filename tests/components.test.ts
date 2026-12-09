import { describe, expect, it } from 'vitest';
import { GitLab } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { compareVersions, componentStatus, meets, parseGradle, parsePom, versionStatus, type Component } from '../src/lib/components';
import { parseTopicsYaml } from '../src/lib/topics';

const today = '2026-11-26';

describe('versions', () => {
  it('compares dotted versions as numbers', () => {
    expect(compareVersions('3.10.0', '3.5')).toBe(1);
    expect(compareVersions('3.5', '3.5.0')).toBe(0);
    expect(compareVersions('17', '21')).toBe(-1);
    expect(compareVersions('2.7.18.RELEASE', '3.0')).toBe(-1);
  });

  it('rates a version against the baseline', () => {
    const rule = { minimum: '21', latest: '25', allowed: [{ version: '17', until: '2027-03-31' }] };
    const c = (java: string): Component => ({ path: 'g/x', name: 'x', team: 'T', webUrl: '', branch: 'main', build: 'maven', versions: { java }, war: false });
    expect(versionStatus(c('25'), 'java', rule, today).status).toBe('current');
    expect(versionStatus(c('21'), 'java', rule, today).status).toBe('behind');
    expect(versionStatus(c('17'), 'java', rule, today)).toEqual({ status: 'allowed', until: '2027-03-31' });
    expect(versionStatus(c('17'), 'java', rule, '2027-04-01').status).toBe('below');
    expect(versionStatus(c('11'), 'java', rule, today).status).toBe('below');
    // Tomcat counts only for a WAR; Spring Boot only where the build uses it.
    expect(versionStatus(c('21'), 'tomcat', { minimum: '10.1', allowed: [] }, today).status).toBe('n/a');
    expect(versionStatus(c('21'), 'spring-boot', { minimum: '3.5', allowed: [] }, today).status).toBe('n/a');
    expect(componentStatus({ ...c('21'), versions: { java: '21', 'spring-boot': '3.3.1' } }, { java: rule, 'spring-boot': { minimum: '3.5', allowed: [] } }, today)).toBe('below');
    expect(meets({ ...c('21'), war: true, versions: { java: '21', tomcat: '9.0.1' } }, { tech: 'tomcat', minimum: '10.1' })).toBe(false);
    expect(meets(c('21'), { tech: 'tomcat', minimum: '10.1' })).toBe(true); // a JAR has no standalone Tomcat
  });
});

describe('build files', () => {
  it('reads a pom: parent, properties, ${…} and packaging', () => {
    const pom = `<project>
      <!-- <java.version>11</java.version> -->
      <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>\${boot}</version></parent>
      <packaging>war</packaging>
      <properties><boot>3.4.2</boot><java.version>17</java.version><tomcat.version>10.1.33</tomcat.version></properties>
    </project>`;
    expect(parsePom(pom)).toEqual({ versions: { 'spring-boot': '3.4.2', java: '17', tomcat: '10.1.33' }, war: true });
    const bom = `<project><properties><maven.compiler.release>21</maven.compiler.release></properties>
      <dependencyManagement><dependencies><dependency><groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-dependencies</artifactId><version>3.5.1</version><type>pom</type></dependency></dependencies></dependencyManagement></project>`;
    expect(parsePom(bom)).toEqual({ versions: { 'spring-boot': '3.5.1', java: '21' }, war: false });
    expect(parsePom('<project><properties><java.version>1.8</java.version></properties></project>').versions).toEqual({ java: '8' });
  });

  it('reads Gradle, Groovy and Kotlin', () => {
    expect(parseGradle(`plugins {\n  id 'war'\n  id 'org.springframework.boot' version '3.3.5'\n}\nsourceCompatibility = JavaVersion.VERSION_17\next['tomcat.version'] = '10.1.20'`)).toEqual({
      versions: { 'spring-boot': '3.3.5', java: '17', tomcat: '10.1.20' },
      war: true,
    });
    expect(parseGradle(`plugins {\n  id("org.springframework.boot") version "4.0.1"\n}\njava { toolchain { languageVersion = JavaLanguageVersion.of(25) } }`)).toEqual({
      versions: { 'spring-boot': '4.0.1', java: '25' },
      war: false,
    });
    expect(parseGradle(`// id 'org.springframework.boot' version '2.7.0'\nkotlin { jvmToolchain(21) }`).versions).toEqual({ java: '21' });
  });

  it('reads the baseline from topics.yml, versions as text', () => {
    const cfg = parseTopicsYaml(`topics:
  - id: updates
    name: Component updates
    baseline:
      spring-boot: { minimum: 3.10, latest: "4.0" }
      java: { minimum: 21, allowed: [{ version: 17, until: 2027-03-31 }, { version: 11 }] }
      cobol: { minimum: 1 }
`);
    expect(cfg.topics[0].baseline).toEqual({
      'spring-boot': { minimum: '3.10', latest: '4.0', allowed: [], note: undefined },
      java: { minimum: '21', latest: undefined, allowed: [{ version: '17', until: '2027-03-31' }], note: undefined },
    });
    expect(cfg.problems).toEqual([
      'Topic "updates": an allowed java version needs "version" and "until" (YYYY-MM-DD)',
      'Topic "updates": baseline for unknown technology "cobol" (java, spring-boot, tomcat)',
    ]);
  });
});

describe('reading components and following update campaigns', () => {
  const setup = async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    return { svc, fake };
  };

  it('reads every project of every team group', async () => {
    const { svc } = await setup();
    const scan = await svc.scanComponents();
    expect(scan.errors).toEqual([]);
    expect(scan.components).toHaveLength(12);
    const by = (n: string) => scan.components.find((c) => c.name === n)!;
    expect(by('payment-callbacks')).toMatchObject({ team: 'Payments', build: 'gradle', file: 'build.gradle.kts', versions: { 'spring-boot': '3.3.5', java: '17' } });
    expect(by('ledger')).toMatchObject({ build: 'maven', war: true, versions: { java: '17', tomcat: '9.0.85' } });
    expect(by('onboarding-web').build).toBe('node');
    const baseline = svc.topics.topics.find((t) => t.id === 'updates')!.baseline!;
    const counts: Record<string, number> = {};
    for (const c of scan.components) counts[componentStatus(c, baseline, today)] = (counts[componentStatus(c, baseline, today)] ?? 0) + 1;
    expect(counts).toEqual({ current: 2, behind: 4, below: 5, 'n/a': 1 });
  });

  it('closes a team issue when its components meet the target, and reopens it when they no longer do', async () => {
    const { svc, fake } = await setup();
    let items = await svc.loadItems();
    const camp = items.find((i) => i.title === 'Move WAR apps off Tomcat 9')!;
    expect(camp.check).toEqual({ tech: 'tomcat', minimum: '10.1' });
    const payments = items.find((i) => i.campaign?.iid === camp.iid && i.campaign.team === 'Payments')!;
    expect(payments.campaign!.components).toEqual(['platform/crew-payments/ledger']);

    let scan = await svc.scanComponents();
    expect(await svc.syncUpdateCampaigns(items, scan, today)).toEqual({ closed: 0, reopened: 0 });

    // Payments moves ledger to Tomcat 10.1; Lending's loan-calculator falls back to 9.
    const pid = (name: string) => fake.db.projects.find((p) => p.path_with_namespace.endsWith(`/${name}`))!.id;
    fake.db.files[`${pid('ledger')}:main:pom.xml`] = fake.db.files[`${pid('ledger')}:main:pom.xml`].replace('9.0.85', '10.1.34');
    fake.db.files[`${pid('loan-calculator')}:main:pom.xml`] = fake.db.files[`${pid('loan-calculator')}:main:pom.xml`].replace('10.1.30', '9.0.90');
    scan = await svc.scanComponents();
    expect(await svc.syncUpdateCampaigns(items, scan, today)).toEqual({ closed: 1, reopened: 1 });
    items = await svc.loadItems();
    const after = (team: string) => items.find((i) => i.campaign?.iid === camp.iid && i.campaign.team === team)!;
    expect(after('Payments').open).toBe(false);
    expect(after('Lending').open).toBe(true);
    const notes = fake.db.notes[`11:${after('Lending').iid}`].map((n) => n.body);
    expect(notes).toContain('↩️ Reopened by Arch: loan-calculator is on Tomcat 9.0.90 (needs Tomcat 10.1 or later).');

    // An approved exception counts as done until its date.
    await svc.approveException(after('Lending'), 'platform/crew-lending/loan-calculator', '2027-01-31', 'vendor release in January');
    items = await svc.loadItems();
    expect(after('Lending').campaign!.exceptions).toEqual({ 'platform/crew-lending/loan-calculator': '2027-01-31' });
    expect(await svc.syncUpdateCampaigns(items, scan, today)).toEqual({ closed: 1, reopened: 0 });
  });

  it('checks a new update campaign against the last reading at once', async () => {
    const { svc, fake } = await setup();
    await svc.scanComponents();
    const team = (n: string) => svc.topics.teams.find((t) => t.name === n)!;
    const res = await svc.createCampaign({
      title: 'Tomcat 10.1 everywhere',
      due: '2026-12-23',
      topics: { lead: 'updates', related: [] },
      leadPerson: 'marco',
      text: 'Move to Tomcat 10.1.',
      check: { tech: 'tomcat', minimum: '10.1' },
      teams: [
        { team: team('Payments'), contact: 'jonas.weber', components: ['platform/crew-payments/ledger'] },
        { team: team('Lending'), contact: 'sofia.ricci', components: ['platform/crew-lending/loan-calculator'] },
      ],
    });
    expect(res.errors).toEqual([]);
    expect(res.closed).toBe(1);
    const state = (team: string) => fake.db.issues.find((i) => i.iid === res.issues.find((x) => x.campaign?.team === team)!.iid)!.state;
    expect(state('Lending')).toBe('closed');
    expect(state('Payments')).toBe('opened');
  });
});
