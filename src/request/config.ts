// Where the request page reads and writes, and who is signed in (v0.25).
// The GitLab address, the projects and the OAuth application come from the build (CI variables, see README); someone
// from the architecture team who already uses Arch in this browser gets them from Arch's own settings.
import { isConfigured, loadSettings } from '../lib/settings';
import type { OAuthApp } from '../lib/oauth';
import type { RequestTarget } from '../lib/requestService';

const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;

export interface PageConfig {
  target: RequestTarget | null;
  /** Set when the build names a GitLab OAuth application: "Sign in with GitLab" */
  oauth: OAuthApp | null;
}

/** The page's own address without query or hash: the OAuth callback URL. */
export const pageAddress = () => `${location.origin}${location.pathname}`;

export function pageConfig(): PageConfig {
  const baseUrl = env.VITE_ARCH_GITLAB_URL?.trim() ?? '';
  const followupsProject = env.VITE_ARCH_FOLLOWUPS_PROJECT?.trim() ?? '';
  const built = baseUrl && followupsProject;
  const arch = loadSettings();
  const target: RequestTarget | null = built
    ? { baseUrl, followupsProject, standardsProject: env.VITE_ARCH_STANDARDS_PROJECT?.trim() ?? '', topicsFile: env.VITE_ARCH_TOPICS_FILE?.trim() || 'topics.yml' }
    : isConfigured(arch) && !arch.demo
      ? { baseUrl: arch.baseUrl, followupsProject: arch.followupsProject, standardsProject: arch.standardsProject, topicsFile: arch.topicsFile }
      : null;
  const clientId = env.VITE_ARCH_OAUTH_CLIENT_ID?.trim();
  return { target, oauth: target && clientId ? { baseUrl: target.baseUrl, clientId, redirectUri: pageAddress() } : null };
}

/** How the person on the request page is signed in. Kept in this browser only. */
export interface Session {
  kind: 'oauth' | 'pat' | 'demo';
  token?: string;
  refreshToken?: string;
  expiresAt?: number;
  /** The demo's GitLab user */
  as?: string;
  /** A target typed on the sign-in screen (no build configuration) */
  target?: RequestTarget;
}

const SESSION_KEY = 'arch.request.v1';
const TEAM_KEY = 'arch.request-team.v1';
export const DRAFT_KEY = 'arch.request-draft.v1';
const RICH_KEY = 'arch.request-rich.v1';

/** Rich text for the details unless the person switched to Markdown on this page (v0.25.1). */
export const loadRich = () => {
  try {
    return localStorage.getItem(RICH_KEY) !== 'md';
  } catch {
    return true;
  }
};
export const saveRich = (on: boolean) => {
  try {
    localStorage.setItem(RICH_KEY, on ? 'rich' : 'md');
  } catch {
    /* ignore */
  }
};

export function loadSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
    if (s) return s;
  } catch {
    /* ignore */
  }
  // Someone who uses Arch in this browser is signed in already: Arch's token, or Arch's demo.
  const arch = loadSettings();
  if (arch.demo) return { kind: 'demo', as: 'marco' };
  if (isConfigured(arch)) return { kind: 'pat', token: arch.token };
  return null;
}

export function saveSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: signed in for this page load only */
  }
}

export const loadTeam = () => localStorage.getItem(TEAM_KEY) ?? '';
export const saveTeam = (t: string) => {
  try {
    localStorage.setItem(TEAM_KEY, t);
  } catch {
    /* ignore */
  }
};
