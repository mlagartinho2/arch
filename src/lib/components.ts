// Component updates: which Java, Spring Boot and Tomcat version each team's components are on, against a baseline.
// A component is a project in a team's GitLab group; its versions are read from pom.xml or build.gradle(.kts) on its
// default branch. Pure functions here; Service.scanComponents does the reading.

export type Tech = 'java' | 'spring-boot' | 'tomcat';
export const TECHS: Tech[] = ['java', 'spring-boot', 'tomcat'];
export const TECH_LABEL: Record<Tech, string> = { java: 'Java', 'spring-boot': 'Spring Boot', tomcat: 'Tomcat' };

/** One technology's rule: below `minimum` is not allowed (except `allowed` versions until their date); `latest` is current. */
export interface BaselineRule {
  minimum: string;
  latest?: string;
  allowed: { version: string; until: string }[];
  note?: string;
}
export type Baseline = Partial<Record<Tech, BaselineRule>>;

export interface Component {
  /** Full path, e.g. platform/crew-cards/cards-api */
  path: string;
  name: string;
  team: string;
  webUrl: string;
  branch: string;
  build: 'maven' | 'gradle' | 'node' | 'none';
  /** The file the versions were read from */
  file?: string;
  versions: Partial<Record<Tech, string>>;
  /** Packaged as a WAR: runs on a standalone Tomcat, so Tomcat counts. Otherwise Tomcat is embedded and follows Spring Boot. */
  war: boolean;
  error?: string;
}

export interface ComponentScan {
  at: string;
  components: Component[];
  errors: string[];
}

// ---------- versions ----------

/** Compares dotted versions numerically: "3.10" > "3.5", "21" > "17", "3.5" = "3.5.0". Qualifiers (-SNAPSHOT, .RELEASE) are ignored. */
export function compareVersions(a: string, b: string): number {
  const nums = (v: string) => (v.match(/\d+/g) ?? []).map(Number);
  const x = nums(a);
  const y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** "3.5.2" starts with "3.5"; "17.0.9" starts with "17". */
const sameLine = (version: string, line: string) => {
  const v = version.match(/\d+/g) ?? [];
  const l = line.match(/\d+/g) ?? [];
  return l.length > 0 && l.every((n, i) => v[i] === n);
};

export type VersionStatus = 'current' | 'behind' | 'allowed' | 'below' | 'unknown' | 'n/a';

export const STATUS_LABEL: Record<VersionStatus, string> = {
  current: 'Current',
  behind: 'Behind, allowed',
  allowed: 'Exception',
  below: 'Below baseline',
  unknown: 'Unknown',
  'n/a': '—',
};

/** Where a technology doesn't apply to a component: no Java build, or Tomcat in a JAR (embedded, follows Spring Boot). */
export function applies(c: Component, tech: Tech): boolean {
  if (c.build !== 'maven' && c.build !== 'gradle') return false;
  if (tech === 'spring-boot') return Boolean(c.versions['spring-boot']);
  if (tech === 'tomcat') return c.war;
  return true;
}

export function versionStatus(c: Component, tech: Tech, rule: BaselineRule | undefined, today: string): { status: VersionStatus; until?: string } {
  if (!applies(c, tech)) return { status: 'n/a' };
  const v = c.versions[tech];
  if (!v) return { status: 'unknown' };
  if (!rule) return { status: 'current' };
  if (rule.latest && compareVersions(v, rule.latest) >= 0) return { status: 'current' };
  if (compareVersions(v, rule.minimum) >= 0) return rule.latest ? { status: 'behind' } : { status: 'current' };
  const ok = rule.allowed.find((a) => sameLine(v, a.version) && a.until >= today);
  return ok ? { status: 'allowed', until: ok.until } : { status: 'below' };
}

const RANK: Record<VersionStatus, number> = { below: 5, unknown: 4, allowed: 3, behind: 2, current: 1, 'n/a': 0 };

/** The component's status: its worst technology. Not a Java component: n/a. */
export function componentStatus(c: Component, baseline: Baseline, today: string): VersionStatus {
  if (c.error) return 'unknown';
  let worst: VersionStatus = 'n/a';
  for (const t of TECHS) {
    const s = versionStatus(c, t, baseline[t], today).status;
    if (RANK[s] > RANK[worst]) worst = s;
  }
  return worst;
}

/** Does the component meet a campaign's target ("spring-boot ≥ 3.5")? A technology that doesn't apply counts as met. */
export function meets(c: Component, check: { tech: Tech; minimum: string }): boolean | undefined {
  if (c.error) return undefined;
  if (!applies(c, check.tech)) return true;
  const v = c.versions[check.tech];
  return v ? compareVersions(v, check.minimum) >= 0 : undefined;
}

// ---------- reading build files ----------

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>\\s*([^<\\s]+)\\s*</${name}>`))?.[1];

/** Strips XML comments, then reads properties and resolves ${…} once. */
export function parsePom(xml: string): { versions: Partial<Record<Tech, string>>; war: boolean } {
  const s = xml.replace(/<!--[\s\S]*?-->/g, '');
  const props: Record<string, string> = {};
  const p = s.match(/<properties>([\s\S]*?)<\/properties>/)?.[1] ?? '';
  for (const m of p.matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) props[m[1]] = m[2];
  const resolve = (v?: string) => v?.replace(/\$\{([^}]+)\}/g, (_, k) => props[k] ?? `\${${k}}`);
  const versions: Partial<Record<Tech, string>> = {};

  const parent = s.match(/<parent>([\s\S]*?)<\/parent>/)?.[1];
  if (parent && /spring-boot-starter-parent|spring-boot-dependencies/.test(parent)) versions['spring-boot'] = resolve(tag(parent, 'version'));
  if (!versions['spring-boot']) {
    for (const d of s.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
      if (/<artifactId>\s*spring-boot-dependencies\s*<\/artifactId>/.test(d[1])) versions['spring-boot'] = resolve(tag(d[1], 'version'));
    }
  }
  if (!versions['spring-boot'] && props['spring-boot.version']) versions['spring-boot'] = props['spring-boot.version'];

  const java = props['java.version'] ?? props['maven.compiler.release'] ?? props['maven.compiler.target'] ?? props['maven.compiler.source'] ?? tag(s, 'release');
  if (java) versions.java = resolve(java)?.replace(/^1\.(\d)$/, '$1');

  let tomcat = props['tomcat.version'];
  if (!tomcat) {
    for (const d of s.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
      if (/<groupId>\s*org\.apache\.tomcat[\w.]*\s*<\/groupId>/.test(d[1]) && tag(d[1], 'version')) tomcat = resolve(tag(d[1], "version")) ?? tomcat;
    }
  }
  if (tomcat) versions.tomcat = tomcat;
  const war = tag(s, 'packaging') === 'war';
  for (const k of TECHS) if (versions[k]?.includes('${')) delete versions[k];
  return { versions, war };
}

/** Reads the Spring Boot plugin, the Java toolchain or compatibility, a tomcat.version override and the war plugin. */
export function parseGradle(src: string): { versions: Partial<Record<Tech, string>>; war: boolean } {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const versions: Partial<Record<Tech, string>> = {};
  const boot =
    s.match(/id\s*\(?\s*["']org\.springframework\.boot["']\s*\)?\s*version\s*\(?\s*["']([^"']+)["']/)?.[1] ??
    s.match(/org\.springframework\.boot:spring-boot-gradle-plugin:([\w.-]+)/)?.[1] ??
    s.match(/springBootVersion\s*=\s*["']([^"']+)["']/)?.[1];
  if (boot) versions['spring-boot'] = boot;
  const java =
    s.match(/JavaLanguageVersion\.of\(\s*(\d+)\s*\)/)?.[1] ??
    s.match(/(?:source|target)Compatibility\s*=\s*JavaVersion\.VERSION_(?:1_)?(\d+)/)?.[1] ??
    s.match(/(?:source|target)Compatibility\s*=\s*['"]?(?:1\.)?(\d+)['"]?/)?.[1] ??
    s.match(/jvmToolchain\(\s*(\d+)\s*\)/)?.[1];
  if (java) versions.java = java;
  const tomcat = s.match(/tomcat\.version['"]?\]?\s*=\s*["']([^"']+)["']/)?.[1] ?? s.match(/org\.apache\.tomcat[\w.-]*:[\w.-]+:([\d][\w.-]*)/)?.[1];
  if (tomcat) versions.tomcat = tomcat;
  const war = /id\s*\(?\s*["']war["']\s*\)?|apply\s+plugin:\s*["']war["']|^\s*war\s*$/m.test(s);
  return { versions, war };
}

// ---------- baseline in topics.yml ----------

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const asDate = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : str(v));

/** `baseline:` of a topic in topics.yml. Problems go into `problems`. */
export function parseBaseline(raw: unknown, topicId: string, problems: string[]): Baseline | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') {
    problems.push(`Topic "${topicId}": baseline must list technologies`);
    return undefined;
  }
  const out: Baseline = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!TECHS.includes(k as Tech)) {
      problems.push(`Topic "${topicId}": baseline for unknown technology "${k}" (java, spring-boot, tomcat)`);
      continue;
    }
    const r = (v && typeof v === 'object' ? v : { minimum: v }) as Record<string, unknown>;
    const minimum = str(r.minimum);
    if (!/^\d+(\.\d+)*$/.test(minimum)) {
      problems.push(`Topic "${topicId}": baseline ${k} needs a minimum version`);
      continue;
    }
    const allowed: BaselineRule['allowed'] = [];
    for (const a of Array.isArray(r.allowed) ? r.allowed : []) {
      const x = (a ?? {}) as Record<string, unknown>;
      const version = str(x.version);
      const until = asDate(x.until);
      if (version && /^\d{4}-\d{2}-\d{2}$/.test(until)) allowed.push({ version, until });
      else problems.push(`Topic "${topicId}": an allowed ${k} version needs "version" and "until" (YYYY-MM-DD)`);
    }
    out[k as Tech] = { minimum, latest: str(r.latest) || undefined, allowed, note: str(r.note) || undefined };
  }
  return out;
}

/** A campaign's target, as stored in its marker: "spring-boot:3.5". */
export function parseCheck(s: string | undefined): { tech: Tech; minimum: string } | undefined {
  const m = s?.match(/^(java|spring-boot|tomcat):(\d+(?:\.\d+)*)$/);
  return m ? { tech: m[1] as Tech, minimum: m[2] } : undefined;
}

export const checkLabel = (c: { tech: Tech; minimum: string }) => `${TECH_LABEL[c.tech]} ${c.minimum} or later`;

/** Exceptions approved on a team issue: "name@2027-03-31,other@…" → { name: date } */
export function parseExceptions(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (s ? decodeURIComponent(s) : '').split(',')) {
    const [name, until] = part.split('@');
    if (name && /^\d{4}-\d{2}-\d{2}$/.test(until ?? '')) out[name] = until;
  }
  return out;
}

export const formatExceptions = (e: Record<string, string>) =>
  encodeURIComponent(
    Object.entries(e)
      .map(([n, d]) => `${n}@${d}`)
      .join(','),
  );
