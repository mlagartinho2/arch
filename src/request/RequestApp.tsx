/* The request page (v0.25): other teams ask the architecture team for capacity here, and follow the answers. */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  fmtDays,
  REPLY_STATE_LABEL,
  REQUEST_PRIORITIES,
  replyState,
  requestDescription,
  requestInputProblems,
  requestQuarters,
  type RequestInput,
  type RequestPriority,
} from '../lib/capacity';
import { createFakeGitLab } from '../lib/demo';
import { GitLab, type GlIssue } from '../lib/gitlab';
import { finishSignIn, refreshToken, startSignIn } from '../lib/oauth';
import { guessTeam, RequestService, type RequestTarget, type TeamRequest } from '../lib/requestService';
import { demoSettings, DEFAULT_DRAWIO_URL } from '../lib/settings';
import { todayIso } from '../lib/dates';
import { MarkdownEditor, type EditorHandle } from '../editor/MarkdownEditor';
import { FormatTools, MarkdownView, MOD, RichEditor, Segmented } from '../editor/parts';
import type { RichHandle } from '../editor/rich/RichEditor';
import { archCompletions } from '../editor/completions';
import { mdRender } from '../editor/markdown';
import { setUploadHost } from '../editor/uploads';
import { ArchMark } from '../components/ArchMark';
import { requestersConfigured, requestTeams } from '../lib/topics';
import { DRAFT_KEY, loadRich, loadSession, saveRich, loadTeam, pageAddress, pageConfig, saveSession, saveTeam, type PageConfig, type Session } from './config';

type Route = 'new' | 'mine';
const routeFromHash = (): Route => (location.hash.startsWith('#/mine') ? 'mine' : 'new');

const DEMO_TARGET: RequestTarget = {
  baseUrl: demoSettings.baseUrl,
  followupsProject: demoSettings.followupsProject,
  standardsProject: demoSettings.standardsProject,
  topicsFile: demoSettings.topicsFile,
};

export function RequestApp() {
  const cfg = useMemo(pageConfig, []);
  const [session, setSession] = useState<Session | null>(loadSession);
  const [error, setError] = useState('');
  const [finishing, setFinishing] = useState(() => !!cfg.oauth && /[?&](code|error)=/.test(location.search));

  // Back from GitLab's sign-in page: exchange the code for a token, then clean the address.
  useEffect(() => {
    if (!finishing || !cfg.oauth) return;
    finishSignIn(cfg.oauth, location.search)
      .then((t) => {
        if (!t) return;
        const s: Session = { kind: 'oauth', token: t.accessToken, refreshToken: t.refreshToken, expiresAt: t.expiresAt };
        saveSession(s);
        setSession(s);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => {
        history.replaceState(null, '', pageAddress() + location.hash);
        setFinishing(false);
      });
  }, [finishing, cfg.oauth]);

  const signOut = useCallback(() => {
    saveSession(null);
    setSession(null);
  }, []);

  if (finishing) return <Shell><div className="loading-inline"><span className="spinner" /> Signing in with GitLab…</div></Shell>;
  if (!session)
    return (
      <Shell>
        <SignIn
          cfg={cfg}
          error={error}
          onSession={(s) => {
            saveSession(s);
            setSession(s);
          }}
        />
      </Shell>
    );
  return <Signed key={JSON.stringify(session)} cfg={cfg} session={session} onSignOut={signOut} />;
}

/** The page frame before anyone is signed in. */
function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="app rq-app">
      <nav className="nav">
        <div className="brand">
          <ArchMark size={26} />
          Arch
        </div>
      </nav>
      <main className="main">
        <header className="topbar">
          <h2>Request capacity</h2>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}

function SignIn({ cfg, error, onSession }: { cfg: PageConfig; error: string; onSession: (s: Session) => void }) {
  const [token, setToken] = useState('');
  const [t, setT] = useState<RequestTarget>(cfg.target ?? { baseUrl: '', followupsProject: '', standardsProject: '', topicsFile: 'topics.yml' });
  const ok = token.trim() && t.baseUrl.trim() && t.followupsProject.trim();
  return (
    <div className="rq-signin" id="rq-signin">
      <h3>Ask the architecture team for capacity</h3>
      <p className="muted">
        Tell us what you need, when and roughly how many days. Your request goes to the team's queue; you see the answer here and in GitLab. Sign in
        with your GitLab account: the request is written as an issue in {cfg.target?.followupsProject ?? 'the architecture follow-ups project'}.
      </p>
      {error && <div className="banner err">{error}</div>}
      {cfg.oauth && (
        <button type="button" className="primary" id="rq-oauth" onClick={() => startSignIn(cfg.oauth!)}>
          Sign in with GitLab
        </button>
      )}
      <details className="rq-pat" open={!cfg.oauth}>
        <summary>{cfg.oauth ? 'Use a personal access token instead' : 'Sign in with a personal access token'}</summary>
        {!cfg.target && (
          <>
            <label>
              GitLab address
              <input value={t.baseUrl} onChange={(e) => setT({ ...t, baseUrl: e.target.value })} placeholder="https://gitlab.example.com" />
            </label>
            <div className="field-row">
              <label className="grow">
                Follow-ups project
                <input value={t.followupsProject} onChange={(e) => setT({ ...t, followupsProject: e.target.value })} placeholder="architecture/follow-ups" />
              </label>
              <label className="grow">
                Standards project (topics.yml)
                <input value={t.standardsProject} onChange={(e) => setT({ ...t, standardsProject: e.target.value })} placeholder="architecture/standards" />
              </label>
            </div>
          </>
        )}
        <label>
          Personal access token (scope api)
          <input type="password" id="rq-token" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        </label>
        <span className="muted small">Kept only in this browser and sent only to your GitLab.</span>
        <button type="button" className="ghost" disabled={!ok} onClick={() => onSession({ kind: 'pat', token: token.trim(), ...(cfg.target ? {} : { target: t }) })}>
          Sign in
        </button>
      </details>
      <button type="button" className="ghost" id="rq-demo" onClick={() => onSession({ kind: 'demo', as: 'elena.meier' })}>
        Try it with demo data
      </button>
    </div>
  );
}

function Signed({ cfg, session, onSignOut }: { cfg: PageConfig; session: Session; onSignOut: () => void }) {
  const [svc, setSvc] = useState<RequestService | null>(null);
  const [error, setError] = useState('');
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [toast, setToast] = useState<{ msg: ReactNode; kind: 'ok' | 'err' } | null>(null);
  const today = todayIso();

  useEffect(() => {
    const on = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const target = session.kind === 'demo' ? DEMO_TARGET : session.target ?? cfg.target;
      if (!target) throw new Error("This page doesn't know which GitLab to use. Sign out and sign in with a token and the project's path.");
      let gl: GitLab;
      if (session.kind === 'demo') {
        const fake = createFakeGitLab(undefined, true, { as: session.as });
        (window as unknown as { __archDemo?: unknown }).__archDemo = fake;
        gl = new GitLab(target.baseUrl, 'demo', fake.fetch);
      } else {
        let token = session.token ?? '';
        // An OAuth token lives two hours: renew it shortly before.
        if (session.kind === 'oauth' && cfg.oauth && session.refreshToken && (session.expiresAt ?? 0) < Date.now() + 60_000) {
          const t = await refreshToken(cfg.oauth, session.refreshToken);
          const s: Session = { ...session, token: t.accessToken, refreshToken: t.refreshToken ?? session.refreshToken, expiresAt: t.expiresAt };
          saveSession(s);
          token = t.accessToken;
        }
        gl = new GitLab(target.baseUrl, token, undefined, session.kind === 'oauth' ? 'oauth' : 'pat');
      }
      const s = new RequestService(gl, target);
      await s.init();
      if (live) setSvc(s);
    })().catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [session, cfg]);

  // Pasted or dropped files in the details go to the follow-ups project, like in Arch.
  useEffect(() => {
    if (!svc) return;
    setUploadHost({
      baseUrl: svc.target.baseUrl,
      drawioUrl: DEFAULT_DRAWIO_URL,
      download: (r) => svc.gl.uploadedFile(r.project ?? svc.project.id, r.secret, r.name),
      upload: async (file, name) => (await svc.gl.uploadFile(svc.project.id, file, name)).url,
    });
    return () => setUploadHost(null);
  }, [svc]);

  const go = (r: Route) => {
    location.hash = r === 'mine' ? '#/mine' : '#/new';
  };

  return (
    <div className="app rq-app">
      <nav className="nav">
        <div className="brand">
          <ArchMark size={26} />
          Arch
          {session.kind === 'demo' && <span className="demo-tag">demo</span>}
        </div>
        <div className="nav-group">
          <div className="nav-group-h">Architecture team</div>
          <button type="button" className={`nav-item ${route === 'new' ? 'active' : ''}`} data-nav="new" onClick={() => go('new')}>
            <span className="nav-icon">＋</span>Request capacity
          </button>
          <button type="button" className={`nav-item ${route === 'mine' ? 'active' : ''}`} data-nav="mine" onClick={() => go('mine')}>
            <span className="nav-icon">⇲</span>My team's requests
          </button>
        </div>
        <div className="nav-foot rq-foot">
          {svc && (
            <span className="small">
              <b>@{svc.me.username}</b> · {svc.target.followupsProject}
            </span>
          )}
          <button type="button" className="ghost sm" id="rq-signout" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </nav>
      <main className="main">
        <header className="topbar">
          <h2>{route === 'mine' ? "My team's requests" : 'Request capacity'}</h2>
          <span style={{ flex: 1 }} />
          {svc && <span className="refresh-state">Signed in as {svc.me.name}</span>}
        </header>
        <div className="content">
          {error ? (
            <div className="banner err" id="rq-error">
              {error}
            </div>
          ) : !svc ? (
            <div className="loading-inline">
              <span className="spinner" /> Connecting to GitLab…
            </div>
          ) : route === 'mine' ? (
            <MyRequests svc={svc} today={today} onNew={() => go('new')} />
          ) : (
            <RequestForm
              svc={svc}
              today={today}
              onSent={(i) => {
                setToast({
                  kind: 'ok',
                  msg: (
                    <>
                      Request sent:{' '}
                      <a href={i.web_url} target="_blank" rel="noreferrer">
                        #{i.iid} ↗
                      </a>
                    </>
                  ),
                });
                go('mine');
              }}
            />
          )}
        </div>
      </main>
      {toast && (
        <div className="toasts">
          <div className={`toast ${toast.kind}`} onClick={() => setToast(null)} id="rq-toast">
            {toast.msg}
          </div>
        </div>
      )}
    </div>
  );
}

interface Draft {
  title: string;
  team: string;
  increment: string;
  days: string;
  domains: string[];
  users: string;
  link: string;
  neededBy: string;
  priority: RequestPriority | '';
  details: string;
}

function loadDraft(): Partial<Draft> {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Partial<Draft>;
  } catch {
    return {};
  }
}

/** Someone topics.yml doesn't name as a requester of any team: who to ask instead. */
function NotARequester({ svc }: { svc: RequestService }) {
  return (
    <div className="rq-signin" id="rq-not-requester">
      <h3>Ask your team's requesters</h3>
      <p className="muted">
        Each team has a few people who ask the architecture team for capacity, and you're not one of them. Ask one of these, or the architecture
        team if your team should list you:
      </p>
      <ul className="rq-requesters">
        {svc.topics.teams
          .filter((t) => t.requesters?.length)
          .map((t) => (
            <li key={t.name}>
              <b>{t.name}:</b> {t.requesters!.map((u) => '@' + u).join(', ')}
            </li>
          ))}
      </ul>
    </div>
  );
}

function RequestForm(p: { svc: RequestService; today: string; onSent: (i: GlIssue) => void }) {
  const { svc } = p;
  // Who may ask for which team comes from topics.yml (requesters, v0.25.1); the architecture team may ask for any.
  const allowed = useMemo(() => requestTeams(svc.topics, svc.me.username), [svc]);
  if (requestersConfigured(svc.topics) && !allowed.length) return <NotARequester svc={svc} />;
  return <RequestFormFor {...p} allowed={allowed} />;
}

function RequestFormFor({ svc, today, onSent, allowed }: { svc: RequestService; today: string; onSent: (i: GlIssue) => void; allowed: string[] }) {
  const quarters = requestQuarters(today);
  const teams = allowed;
  const fixedTeam = teams.length === 1 ? teams[0] : '';
  const domains = svc.topics.topics;
  const [d, setD] = useState<Draft>(() => {
    // The kept draft fills in what was typed; an empty field in it doesn't hide the defaults.
    const saved = Object.fromEntries(Object.entries(loadDraft()).filter(([, v]) => (Array.isArray(v) ? v.length : v))) as Partial<Draft>;
    if (teams.length && saved.team && !teams.includes(saved.team)) delete saved.team;
    const ok = (t: string) => (!teams.length || teams.includes(t) ? t : '');
    return {
      title: '',
      team: fixedTeam || ok(loadTeam()) || ok(guessTeam(svc.topics, svc.me.username)),
      increment: quarters[1],
      days: '',
      domains: [],
      users: '',
      link: '',
      neededBy: '',
      priority: '',
      details: '',
      ...saved,
    };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editor = useRef<EditorHandle>(null);
  // Keep the draft while typing: closing the tab loses nothing.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }, [d]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const input: RequestInput = {
    title: d.title,
    team: fixedTeam || d.team,
    increment: d.increment,
    days: Number(d.days.replace(',', '.')),
    domains: d.domains,
    users: d.users
      .split(/[\s,;]+/)
      .map((u) => u.replace(/^@/, '').trim())
      .filter(Boolean),
    link: d.link,
    neededBy: d.neededBy || undefined,
    priority: d.priority || undefined,
    details: d.details,
  };
  const missing = requestInputProblems(input);
  const richData = useMemo(
    () => ({
      mode: 'comment' as const,
      today,
      people: async (q: string) => (await svc.gl.projectMembers(svc.project.id, q).catch(() => [])).map((u) => ({ username: u.username, name: u.name })),
      items: () => [],
    }),
    [svc, today],
  );
  const completions = useMemo(() => archCompletions(richData), [richData]);
  // Rich text by default on this page (Marco's choice, v0.25.1); a switch back to Markdown is remembered in this browser.
  const [rich, setRichState] = useState(loadRich);
  const richEditor = useRef<RichHandle>(null);
  const setRich = (on: boolean) => {
    setRichState(on);
    saveRich(on);
  };
  // Back in Markdown: the Markdown editor takes the text the rich text editor wrote.
  useEffect(() => {
    if (rich) return;
    const v = editor.current?.view();
    if (v && v.state.doc.toString() !== d.details) editor.current?.setText(d.details);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rich]);
  const chosen = input.users;
  const addable = svc.people.filter((p) => !chosen.some((u) => u.toLowerCase() === p.username.toLowerCase()));
  const send = async () => {
    if (missing.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const issue = await svc.send(input);
      saveTeam(input.team);
      localStorage.removeItem(DRAFT_KEY);
      onSent(issue);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const latest = useRef(send);
  latest.current = send;

  return (
    <div className="rq-wrap">
      <div className="rq-form" id="rq-form">
        <p className="muted rq-intro">
          Ask the architecture team for time. Sending opens an issue in {svc.target.followupsProject}; the team accepts, keeps it for Quarter Planning or
          declines, and you see the answer under My team's requests (GitLab notifies you too).
        </p>
        {svc.topics.problems.length > 0 && <div className="muted small rq-note">The list of teams and domains couldn't be read ({svc.topics.problems[0]}): type them instead.</div>}
        <label>
          What do you need?
          <input id="rq-title" value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Architecture review of the LLM vendors for customer insights" />
        </label>
        <div className="field-row">
          <label className="grow">
            Team
            {fixedTeam ? (
              <div className="rq-fixed" id="rq-team" title="From topics.yml: you ask for this team">
                {fixedTeam}
              </div>
            ) : teams.length ? (
              <select id="rq-team" value={d.team} onChange={(e) => set('team', e.target.value)}>
                <option value="">Pick your team</option>
                {teams.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            ) : (
              <input id="rq-team" value={d.team} onChange={(e) => set('team', e.target.value)} />
            )}
          </label>
          <label className="grow">
            <span>
              Your epic or issue <span className="rq-opt">optional</span>
            </span>
            <input id="rq-link" value={d.link} onChange={(e) => set('link', e.target.value)} placeholder="A link, or platform/crew-data&14" />
          </label>
        </div>
        <div className="rq-field">
          <span className="rq-label">When</span>
          <div className="rq-chips" id="rq-quarter" role="group" aria-label="Quarter">
            {quarters.map((q) => (
              <button key={q} type="button" className={`rq-chip ${d.increment === q ? 'on' : ''}`} aria-pressed={d.increment === q} data-inc={q} onClick={() => set('increment', q)}>
                {q}
              </button>
            ))}
          </div>
        </div>
        <div className="field-row">
          <label className="rq-short">
            Roughly how many days
            <input id="rq-days" className="rq-days" inputMode="decimal" maxLength={5} value={d.days} onChange={(e) => set('days', e.target.value)} placeholder="10" />
            <span className="rq-hint">Person-days; a guess is fine</span>
          </label>
          <label className="rq-short">
            <span>
              Needed by <span className="rq-opt">optional</span>
            </span>
            <input id="rq-needed" className="rq-date" type="date" value={d.neededBy} onChange={(e) => set('neededBy', e.target.value)} />
          </label>
          <div className="rq-field grow">
            <span className="rq-label">
              Priority <span className="rq-opt">optional</span>
            </span>
            <div className="rq-chips" id="rq-priority" role="group" aria-label="Priority">
              {REQUEST_PRIORITIES.map((p) => (
                <button key={p} type="button" className={`rq-chip ${d.priority === p ? 'on' : ''}`} aria-pressed={d.priority === p} onClick={() => set('priority', d.priority === p ? '' : p)}>
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="rq-field">
          <span className="rq-label">Which expertise</span>
          {domains.length ? (
            <div className="rq-chips" id="rq-domains" role="group" aria-label="Expertise">
              {domains.map((t) => {
                const on = d.domains.includes(t.name);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`rq-chip ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    data-domain={t.id}
                    onClick={() => set('domains', on ? d.domains.filter((x) => x !== t.name) : [...d.domains, t.name])}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <input id="rq-domains" value={d.domains.join(', ')} onChange={(e) => set('domains', e.target.value.split(/\s*,\s*/).filter(Boolean))} placeholder="e.g. Java, Security" />
          )}
          <span className="rq-hint">Their expert is asked first.</span>
        </div>
        <div className="rq-field">
          <span className="rq-label">
            Someone specific <span className="rq-opt">optional</span>
          </span>
          {svc.people.length ? (
            <div className="rq-chips" id="rq-users">
              {chosen.map((u) => (
                <span key={u} className="rq-chip on rq-person" data-user={u}>
                  {svc.nameOf(u)}
                  <button type="button" aria-label={`Remove ${svc.nameOf(u)}`} onClick={() => set('users', chosen.filter((x) => x !== u).join(' '))}>
                    ×
                  </button>
                </span>
              ))}
              {addable.length > 0 && (
                <select id="rq-users-add" value="" aria-label="Add someone" onChange={(e) => e.target.value && set('users', [...chosen, e.target.value].join(' '))}>
                  <option value="">{chosen.length ? 'Add someone else…' : 'Pick someone from the architecture team…'}</option>
                  {addable.map((p) => (
                    <option key={p.username} value={p.username}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <input id="rq-users" value={d.users} onChange={(e) => set('users', e.target.value)} placeholder="@username" />
          )}
        </div>
        <div className="rq-field">
          <span className="rq-label">Details</span>
          <div className="ed-card composer big">
            <FormatTools
              editor={editor}
              rich={rich ? richEditor : null}
              compact
              right={
                <span id="rq-mode" className="rich-switch">
                  <Segmented value={rich ? 'rich' : 'md'} onChange={(m) => setRich(m === 'rich')} label="Editing mode" options={[['md', 'Markdown'], ['rich', 'Rich text']]} />
                </span>
              }
            />
            {rich && (
              <Suspense fallback={<div className="rich-host"><p className="muted">Loading rich text…</p></div>}>
                <RichEditor
                  ref={richEditor}
                  id="rq-rich"
                  initial={d.details}
                  onChange={(v) => set('details', v)}
                  data={richData}
                  placeholder="What should we do, by when, and who is your contact?"
                  label="Details in rich text"
                  onSave={() => latest.current()}
                />
              </Suspense>
            )}
            <div style={{ display: rich ? 'none' : 'contents' }}>
              <MarkdownEditor
                ref={editor}
                id="rq-details"
                initial={d.details}
                onChange={(v) => set('details', v)}
                completions={completions}
                placeholder="What should we do, by when, and who is your contact?"
                label="Details in Markdown"
                lineNumbers={false}
                compact
                hooks={{ submit: () => latest.current(), save: () => latest.current() }}
              />
            </div>
          </div>
        </div>
        {error && <div className="banner err">{error}</div>}
        <div className="rq-actions">
          <button type="button" className="primary" id="rq-send" disabled={!!missing.length || busy} onClick={send}>
            {busy ? 'Sending…' : 'Send request'}
          </button>
          <span className="muted small" id="rq-missing">
            {missing.length ? `Still needed: ${missing.join(', ')}.` : `${MOD}+Enter sends. The draft is kept while you type.`}
          </span>
        </div>
        <details className="rq-stored">
          <summary className="muted small">What the issue will say</summary>
          <pre className="rq-pre" id="rq-preview">
            {requestDescription(input).split('\n## What you need')[0].replace(/^<!--.*-->\n/, '')}
          </pre>
        </details>
      </div>
    </div>
  );
}

function MyRequests({ svc, today, onNew }: { svc: RequestService; today: string; onNew: () => void }) {
  const [list, setList] = useState<TeamRequest[] | null>(null);
  const [error, setError] = useState('');
  const [team, setTeam] = useState(() => loadTeam() || guessTeam(svc.topics, svc.me.username) || 'mine');
  const load = useCallback(() => {
    setError('');
    svc.list(today).then(setList, (e) => setError((e as Error).message));
  }, [svc, today]);
  useEffect(load, [load]);
  const teams = [...new Set([...svc.topics.teams.map((t) => t.name), ...(list ?? []).map((r) => r.form.team).filter((t): t is string => !!t)])].sort();
  const shown = (list ?? []).filter((r) => (team === 'mine' ? r.author.username === svc.me.username : team === 'all' ? true : r.form.team?.toLowerCase() === team.toLowerCase()));
  return (
    <div id="rq-mine">
      <div className="topics-head">
        <span className="muted">Requests to the architecture team, newest first. GitLab also emails you each answer.</span>
        <select id="rq-filter" value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Whose requests">
          <option value="mine">Mine</option>
          {teams.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          <option value="all">All teams</option>
        </select>
        <button type="button" className="ghost sm" onClick={load} title="Read again">
          ↻
        </button>
        <button type="button" className="primary sm" onClick={onNew}>
          + Request capacity
        </button>
      </div>
      {error && <div className="banner err">{error}</div>}
      {!list ? (
        !error && (
          <div className="loading-inline">
            <span className="spinner" /> Reading the requests…
          </div>
        )
      ) : !shown.length ? (
        <div className="empty" id="rq-empty">
          No requests here yet.
        </div>
      ) : (
        <div className="rq-cards">
          {shown.map((r) => {
            const st = replyState(r.reply);
            return (
              <div key={r.iid} className="rq-card" data-request={r.title} data-state={st}>
                <div className="rq-card-h">
                  {r.form.increment && <span className="cap-tag inc">{r.form.increment}</span>}
                  <a href={r.webUrl} target="_blank" rel="noreferrer">
                    {r.title}
                  </a>
                  <span className={`rq-status ${st}`}>{REPLY_STATE_LABEL[st]}</span>
                </div>
                <div className="muted small">
                  #{r.iid}
                  {r.form.team && <> · {r.form.team}</>} · by {r.author.name} on {r.created}
                  {r.form.days !== undefined && <> · {fmtDays(r.form.days)} asked</>}
                  {(r.form.domains.length > 0 || r.form.users.length > 0) && (
                    <> · {[...r.form.domains.map((id) => svc.topics.topics.find((t) => t.id === id)?.name ?? id), ...r.form.users.map((u) => svc.nameOf(u))].join(', ')}</>
                  )}
                  {r.form.neededBy && <> · needed by {r.form.neededBy}</>}
                  {r.form.priority && <> · {r.form.priority}</>}
                </div>
                {r.reply.message && (
                  <div className="rq-reply">
                    <b>{r.reply.byName ?? r.reply.by}</b> <span className="muted small">{r.reply.at}</span>
                    <MarkdownView className="compact" html={mdRender(r.reply.message).html} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
