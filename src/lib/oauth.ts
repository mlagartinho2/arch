// "Sign in with GitLab" for the request page (v0.25): OAuth 2.0 authorization code with PKCE, the flow GitLab
// recommends for single-page apps. No client secret: the GitLab application is registered as not confidential.
// GitLab answers /oauth/token with CORS headers, so the browser exchanges the code itself (no backend).
import type { FetchFn } from './gitlab';

export interface OAuthApp {
  baseUrl: string;
  /** The GitLab application's ID (Admin area, a group's or a user's Applications) */
  clientId: string;
  /** The page's own address, registered as the application's callback URL */
  redirectUri: string;
}

export interface OAuthToken {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds when the access token runs out (GitLab: two hours) */
  expiresAt: number;
}

/** Where the verifier and state wait while the person is on GitLab's sign-in page. */
const PENDING_KEY = 'arch.request-oauth.v1';
/** `api`: the page creates issues. */
export const OAUTH_SCOPE = 'api';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function randomString(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** PKCE S256: base64url(SHA-256(verifier)). */
export async function codeChallenge(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export function authorizeUrl(app: OAuthApp, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: 'code',
    state,
    scope: OAUTH_SCOPE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${app.baseUrl.replace(/\/+$/, '')}/oauth/authorize?${q}`;
}

/** GitLab's token answer → what the page keeps. */
export function tokenFrom(j: { access_token?: string; refresh_token?: string; expires_in?: number }, now = Date.now()): OAuthToken {
  if (!j.access_token) throw new Error('GitLab sent no access token');
  return { accessToken: j.access_token, ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}), expiresAt: now + (j.expires_in ?? 7200) * 1000 };
}

async function tokenRequest(app: OAuthApp, params: Record<string, string>, fetchFn: FetchFn): Promise<OAuthToken> {
  const res = await fetchFn(`${app.baseUrl.replace(/\/+$/, '')}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: app.clientId, redirect_uri: app.redirectUri, ...params }).toString(),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok) throw new Error(`GitLab refused the sign-in: ${j.error_description ?? j.error ?? res.status}`);
  return tokenFrom(j);
}

/** Sends the person to GitLab's sign-in page. */
export async function startSignIn(app: OAuthApp): Promise<void> {
  const verifier = randomString(48);
  const state = randomString(16);
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state }));
  location.assign(authorizeUrl(app, state, await codeChallenge(verifier)));
}

/**
 * Back from GitLab with `?code=…&state=…`: exchanges the code for a token and cleans the address. Null when the
 * address holds no answer; throws when GitLab said no or the state doesn't match.
 */
export async function finishSignIn(app: OAuthApp, search: string, fetchFn: FetchFn = (i, init) => fetch(i, init)): Promise<OAuthToken | null> {
  const q = new URLSearchParams(search);
  if (!q.has('code') && !q.has('error')) return null;
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as { verifier: string; state: string } | null;
  sessionStorage.removeItem(PENDING_KEY);
  if (q.has('error')) throw new Error(`GitLab sign-in: ${q.get('error_description') ?? q.get('error')}`);
  if (!pending || pending.state !== q.get('state')) throw new Error('The sign-in answer did not match: please sign in again.');
  return tokenRequest(app, { code: q.get('code')!, grant_type: 'authorization_code', code_verifier: pending.verifier }, fetchFn);
}

export function refreshToken(app: OAuthApp, token: string, fetchFn: FetchFn = (i, init) => fetch(i, init)): Promise<OAuthToken> {
  return tokenRequest(app, { refresh_token: token, grant_type: 'refresh_token' }, fetchFn);
}
