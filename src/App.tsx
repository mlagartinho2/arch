import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitLab } from './lib/gitlab';
import { createFakeGitLab } from './lib/demo';
import { Service } from './lib/service';
import { DEFAULT_DRAWIO_URL, isConfigured, loadSettings, saveSettings, type Settings } from './lib/settings';
import { setUploadHost } from './editor/uploads';
import { UPDATE_LABEL, updateProblem, type Item } from './lib/model';
import type { GlUser } from './lib/gitlab';
import { parseLine, parseUpdate, updateNote } from './lib/parser';
import { humanDue, todayIso } from './lib/dates';
import { changedSince, DEFAULT_REFRESH_MINUTES, FULL_RELOAD_MS, mergeChanged, ON_RETURN_MS, refreshDelay, updatedAgo } from './lib/refresh';
import { AppCtx, useApp as useAppSafe, type CatalogState, type Ctx, type FullFocus, type PrepPreset, type StdPreset, type View } from './components/ctx';
import { Capture } from './components/Capture';
import { Prepare } from './components/Prepare';
import { QuickLook } from './components/QuickLook';
import { LineEditor } from './editor/LineEditor';
import { mentionsIn, useEditorData, useUnknownUsers } from './components/editorData';
import { ItemScreen } from './components/ItemScreen';
import { SettingsView } from './components/SettingsView';
import { DecisionsView, FocusView, DigestView, MeetingsView, MineView, WaitingView } from './components/Views';
import { Standards } from './components/Standards';
import { MatrixView, TopicsScreen, useHash } from './components/Topics';
import { BoardView, LoadView, OverviewView } from './components/Planning';
import { RequestsView } from './components/Requests';
import { QuarterView } from './components/Quarter';
import { JUMP_KEYS, MeetingActions, Nav } from './components/Nav';
import { KindTag } from './components/ui';
import { ArchMark } from './components/ArchMark';

const TITLES: Record<View, string> = {
  focus: 'Focus',
  mine: 'My actions',
  waiting: 'Waiting on others',
  standards: 'Standards',
  decisions: 'Decision log',
  meetings: 'Meetings',
  capture: 'Capture meeting notes',
  prepare: 'Prepare a meeting',
  settings: 'Settings',
  topics: 'Domains',
  matrix: 'Team × domain',
  digest: 'Weekly digest',
  overview: 'Capacity overview',
  load: 'Team load',
  board: 'Team board',
  requests: 'Requests',
  quarter: 'Quarter planning',
};

function viewFromHash(fallback: View = 'focus'): View {
  const h = location.hash.replace('#/', '').split('/')[0] as View;
  return h in TITLES ? h : itemFromHash() ? fallback : 'focus';
}

/** "#/item/12" → 12 */
function itemFromHash(): number | null {
  const m = location.hash.match(/^#\/item\/(\d+)/);
  return m ? Number(m[1]) : null;
}

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !/^(checkbox|radio|button|submit)$/.test(el.type);
  return el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName);
};

function makeService(s: Settings) {
  if (s.demo) {
    const fake = createFakeGitLab(undefined, true);
    // Demo mode only: lets a tester change "GitLab" behind the app's back (e.g. to try the edit-conflict banner).
    (window as unknown as { __archDemo?: unknown }).__archDemo = fake;
    return new Service(new GitLab(s.baseUrl, s.token, fake.fetch), s);
  }
  return new Service(new GitLab(s.baseUrl, s.token), s);
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [view, setView] = useState<View>(viewFromHash);
  const svc = useMemo(() => (isConfigured(settings) ? makeService(settings) : null), [settings]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  /** Project members and the people topics.yml names (Service.loadPeople), for the people list. */
  const [people, setPeople] = useState<GlUser[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [nav, setNav] = useState<number[]>([]);
  const [full, setFull] = useState<{ iid: number; focus?: FullFocus } | null>(() => {
    const iid = itemFromHash();
    return iid ? { iid } : null;
  });
  const [prepPreset, setPrepPreset] = useState<{ id: number; preset?: PrepPreset }>({ id: 0 });
  const [stdPreset, setStdPreset] = useState<{ id: number; preset?: StdPreset }>({ id: 0 });
  const [catalog, setCatalog] = useState<CatalogState>({ loading: false });
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: 'ok' | 'err' }[]>([]);
  const [busy, setBusy] = useState(0);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [planEpoch, setPlanEpoch] = useState(0);
  useHash(); // re-render on every hash change (sub-routes of a view)
  const today = todayIso();
  /** Time of a pending "g" (first key of a jump), 0 when none */
  const gPending = useRef(0);

  const toast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 8000 : 2500);
  }, []);

  const loadCatalog = useCallback(
    async (force = false) => {
      if (!svc || !svc.std.configured) return;
      if (!force && catalog.catalog) return;
      setCatalog((c) => ({ ...c, loading: true, error: undefined }));
      try {
        const cat = await svc.std.loadCatalog();
        setCatalog({ catalog: cat, loading: false });
      } catch (e) {
        setCatalog((c) => ({ ...c, loading: false, error: (e as Error).message }));
        throw e;
      }
    },
    [svc, catalog.catalog],
  );

  useEffect(() => setCatalog({ loading: false }), [svc]);
  useEffect(() => setPeople([]), [svc]);

  // init() already reads topics.yml; later reloads read it again, so edits to it show up on ↻.
  const firstLoad = useRef(true);
  // Background refresh (spec §5): what the last check saw, local changes since, and failures in a row.
  const lastCheck = useRef<Date | null>(null);
  const lastFull = useRef(0);
  const writes = useRef(0);
  const failures = useRef(0);
  const checking = useRef(false);
  const busyNow = useRef(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const reload = useCallback(async () => {
    if (!svc) return;
    const again = !firstLoad.current;
    firstLoad.current = false;
    const started = new Date();
    const [list] = await Promise.all([svc.loadItems(), again ? svc.loadTopics() : null]);
    svc.clearPlan();
    setPlanEpoch((n) => n + 1);
    writes.current++;
    setItems(list);
    // Members and the people in topics.yml, for the people list; on every ↻, since topics.yml may have changed.
    svc.loadPeople().then(setPeople);
    lastCheck.current = started;
    lastFull.current = started.getTime();
    failures.current = 0;
    setRefreshFailed(false);
    setLoadedAt(new Date());
  }, [svc]);

  /** One background check: only the issues changed since the last one, or everything when the last full load is old. */
  const backgroundCheck = useCallback(async () => {
    if (!svc || checking.current || busyNow.current > 0 || document.visibilityState !== 'visible') return;
    checking.current = true;
    const started = new Date();
    const seen = writes.current;
    try {
      if (!lastCheck.current || started.getTime() - lastFull.current >= FULL_RELOAD_MS) {
        const [list] = await Promise.all([svc.loadItems(), svc.loadTopics()]);
        // A save or ↻ landed meanwhile: its result is newer, so keep it and check again next time.
        if (writes.current !== seen) return;
        setItems(list);
        lastFull.current = started.getTime();
      } else {
        const changed = await svc.changedIssues(changedSince(lastCheck.current));
        if (changed.length) setItems((list) => mergeChanged(list, changed));
      }
      lastCheck.current = started;
      failures.current = 0;
      setRefreshFailed(false);
      setLoadedAt(new Date());
    } catch {
      failures.current++;
      setRefreshFailed(true);
    } finally {
      checking.current = false;
    }
  }, [svc]);
  useEffect(() => {
    firstLoad.current = true;
    lastCheck.current = null;
  }, [svc]);

  useEffect(() => {
    if (!svc) return;
    setStatus('loading');
    svc
      .init()
      .then(reload)
      .then(() => setStatus('ready'))
      .catch((e) => {
        setError((e as Error).message);
        setStatus('error');
      });
  }, [svc, reload]);

  // Uploaded images and draw.io diagrams are read and written with the token (editor/uploads.ts).
  useEffect(() => {
    if (!svc || status !== 'ready') return;
    const s = svc.settings;
    setUploadHost({
      baseUrl: s.baseUrl,
      drawioUrl: s.drawioUrl?.trim() || DEFAULT_DRAWIO_URL,
      download: (r) => svc.gl.uploadedFile(r.project ?? svc.project.id, r.secret, r.name),
      upload: async (file, name, absolute) => {
        const up = await svc.gl.uploadFile(svc.project.id, file, name);
        return absolute ? svc.gl.webUrl(`${svc.project.path_with_namespace}${up.url}`) : up.url;
      },
    });
    return () => setUploadHost(null);
  }, [svc, status]);

  useEffect(() => {
    busyNow.current = busy;
  }, [busy]);

  // Check every N minutes while the tab is visible (twice as long after each failure), and on coming back to it.
  const refreshMinutes = settings.refreshMinutes ?? DEFAULT_REFRESH_MINUTES;
  useEffect(() => {
    if (!svc || status !== 'ready' || !(refreshMinutes > 0)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = () => {
      clearTimeout(timer);
      const wait = refreshDelay(refreshMinutes, failures.current);
      if (!stopped && wait !== null) timer = setTimeout(tick, wait);
    };
    const tick = async () => {
      await backgroundCheck();
      schedule();
    };
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - (lastCheck.current?.getTime() ?? 0) >= ON_RETURN_MS) void tick();
    };
    schedule();
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [svc, status, refreshMinutes, backgroundCheck]);

  useEffect(() => {
    const onHash = () => {
      const iid = itemFromHash();
      setFull((f) => (iid ? (f?.iid === iid ? f : { iid }) : null));
      setView((v) => viewFromHash(v));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = useCallback((v: View) => {
    location.hash = `#/${v}`;
    setView(v);
    setFull(null);
    if (v === 'capture') setSelected(null);
  }, []);

  /** Where to go back to from the full-screen item (e.g. a topic page, whose hash has more than the view's name). */
  const [backHash, setBackHash] = useState('');
  const openFull = useCallback((iid: number, focus?: FullFocus) => {
    setFull({ iid, focus });
    if (!location.hash.startsWith('#/item/')) setBackHash(location.hash);
    if (location.hash !== `#/item/${iid}`) location.hash = `#/item/${iid}`;
  }, []);
  const closeFull = useCallback(() => {
    setFull(null);
    location.hash = backHash && backHash.replace('#/', '').split('/')[0] === view ? backHash : `#/${view}`;
  }, [view, backHash]);

  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>) => {
      setBusy((b) => b + 1);
      try {
        const r = await fn();
        if (label) toast(label);
        return r;
      } catch (e) {
        toast((e as Error).message, 'err');
        return undefined;
      } finally {
        setBusy((b) => b - 1);
      }
    },
    [toast],
  );

  const upsert = useCallback((it: Item | null | undefined) => {
    if (!it) return;
    writes.current++;
    setItems((list) => (list.some((x) => x.iid === it.iid) ? list.map((x) => (x.iid === it.iid ? it : x)) : [...list, it]));
  }, []);

  const me = status === 'ready' && svc ? svc.me.username : '';
  const users = useMemo(() => {
    const s = new Set<string>(people.map((u) => u.username));
    items.forEach((i) => {
      if (i.assignee) s.add(i.assignee.username);
      s.add(i.author.username);
    });
    return [...s].sort();
  }, [items, people]);
  const userMap = useMemo(() => {
    const m = new Map<string, GlUser>();
    people.forEach((u) => m.set(u.username, u));
    if (svc && status === 'ready') m.set(svc.me.username, svc.me);
    items.forEach((i) => {
      if (i.assignee) m.set(i.assignee.username, i.assignee);
      m.set(i.author.username, i.author);
    });
    return m;
  }, [items, people, svc, status]);

  const ctx: Ctx | null =
    svc && status === 'ready'
      ? {
          svc,
          items,
          today,
          me,
          users,
          userMap,
          openItem: (it, list) => {
            setSelected(typeof it === 'number' ? it : it.iid);
            if (list) setNav(list);
          },
          openFull,
          selected: selected ?? undefined,
          upsert,
          reload,
          toast,
          go,
          run,
          planEpoch,
          catalog,
          loadCatalog: (force) => loadCatalog(force).catch(() => undefined),
          standards: (preset) => {
            setStdPreset((p) => ({ id: p.id + 1, preset }));
            setSelected(null);
            go('standards');
          },
          prepare: (preset) => {
            setPrepPreset((p) => ({ id: p.id + 1, preset }));
            setSelected(null);
            go('prepare');
          },
        }
      : null;

  const saveAndApply = (s: Settings) => {
    saveSettings(s);
    setSettings(s);
    go('focus');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (full || view === 'capture' || document.querySelector('.fs')) return; // full-screen editors handle their own keys
      if (e.key === 'Escape') setSelected(null);
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      // "g <key>" jumps to a view (keys in Nav.tsx); it comes before the quick-look keys, so "g e" isn't "edit".
      if (gPending.current && Date.now() - gPending.current < 1500) {
        gPending.current = 0;
        const v = JUMP_KEYS[e.key];
        if (v) {
          e.preventDefault();
          if (v === 'standards') {
            setStdPreset((p) => ({ id: p.id + 1 }));
            setSelected(null);
          }
          go(v);
        }
        return;
      }
      if (e.key === 'g') {
        gPending.current = Date.now();
        return;
      }
      if (selected !== null) {
        const k = nav.indexOf(selected);
        const open = (focus?: FullFocus) => {
          e.preventDefault(); // or the key would be typed into the editor that opens
          openFull(selected, focus);
        };
        if (e.key === 'Enter' && !(e.target as HTMLElement).closest?.('button, a, .row')) return open();
        if (e.key === 'e' || e.key === 'E') return open('desc');
        if (e.key === 'c' || e.key === 'C') return open('comment');
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && k >= 0) {
          e.preventDefault();
          const n = nav[k + (e.key === 'ArrowDown' ? 1 : -1)];
          if (n !== undefined) {
            setSelected(n);
            document.querySelector<HTMLElement>(`.row[data-iid="${n}"]`)?.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
      }
      if (e.key === '/') {
        e.preventDefault();
        document.querySelector<HTMLElement>('#quickadd .cm-content')?.focus();
      }
      if (e.key === 'n') {
        e.preventDefault(); // or the n would land in the meeting title
        go('capture');
      }
      if (e.key === 'p') {
        e.preventDefault();
        setPrepPreset((p) => ({ id: p.id + 1 }));
        go('prepare');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, full, view, selected, nav, openFull]);

  if (!svc || view === 'settings' || status === 'error') {
    return (
      <div className="setup">
        <div className="setup-card">
          <h1>
            <ArchMark size={34} />
            Arch <span className="muted">— follow-ups, decisions & standards on GitLab</span>
          </h1>
          {status === 'error' && <div className="banner err">Couldn't connect: {error}</div>}
          <SettingsView settings={settings} onSave={saveAndApply} topics={svc && status === 'ready' ? svc.topics : undefined} />
          {svc && status !== 'error' && (
            <button className="link" onClick={() => go('focus')}>
              ← Back
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!ctx) return <div className="loading">Connecting to GitLab…</div>;

  const sel = selected !== null ? items.find((i) => i.iid === selected) : undefined;

  return (
    <AppCtx.Provider value={ctx}>
      <div className={`app ${sel && !full ? 'with-drawer' : ''}`}>
        <Nav view={view} onSettings={() => go('settings')} />

        <main className="main">
          <header className="topbar">
            <h2>{TITLES[view]}</h2>
            <QuickAdd />
            <Freshness at={loadedAt} failed={refreshFailed} />
            <button
              className="ghost"
              title={loadedAt ? `Loaded ${loadedAt.toLocaleTimeString()}` : ''}
              onClick={() => run('Refreshed', reload)}
            >
              ↻
            </button>
            {busy > 0 && <span className="spinner" />}
            <MeetingActions view={view} />
          </header>
          {svc.missingLabels.length > 0 && (
            <div className="banner">
              The follow-ups project is missing {svc.missingLabels.length} label(s) this app uses.
              <button
                className="primary xs"
                onClick={async () => {
                  await run('Labels created', () => svc.ensureLabels());
                  setItems([...items]);
                }}
              >
                Create labels
              </button>
            </div>
          )}
          <div className="content">
            {view === 'focus' && <FocusView />}
            {view === 'mine' && <MineView />}
            {view === 'waiting' && <WaitingView />}
            {view === 'decisions' && <DecisionsView />}
            {view === 'standards' && <Standards key={stdPreset.id} preset={stdPreset.preset} />}
            {view === 'meetings' && <MeetingsView />}
            {view === 'digest' && <DigestView />}
            {view === 'capture' && <Capture />}
            {view === 'prepare' && <Prepare key={prepPreset.id} preset={prepPreset.preset} />}
            {view === 'topics' && <TopicsScreen />}
            {view === 'matrix' && <MatrixView />}
            {view === 'overview' && <OverviewView />}
            {view === 'load' && <LoadView />}
            {view === 'board' && <BoardView />}
            {view === 'requests' && <RequestsView />}
            {view === 'quarter' && <QuarterView />}
          </div>
        </main>

        {sel && !full && <QuickLook item={sel} onClose={() => setSelected(null)} />}
        {full && (
          <ItemScreen
            key={full.iid + (full.focus ?? '')}
            iid={full.iid}
            focus={full.focus}
            nav={nav.includes(full.iid) ? nav : [full.iid]}
            backLabel={TITLES[view]}
            onClose={closeFull}
          />
        )}
        <datalist id="users">
          {users.map((u) => (
            // The person's name is what the list shows; picking one still fills in the username.
            <option key={u} value={u} label={userMap.get(u)?.name || u} />
          ))}
        </datalist>
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              {t.msg}
            </div>
          ))}
        </div>
      </div>
    </AppCtx.Provider>
  );
}

function QuickAdd() {
  const { svc, today, me, run, upsert, openItem, items, toast } = useAppSafe();
  const [text, setText] = useState('');
  const opts = { today, me, defaultFollowUpDays: svc.settings.defaultFollowUpDays };
  const update = text.trim() ? parseUpdate(text, opts) : null;
  const parsed = text.trim() && !update ? parseLine(text, opts) ?? parseLine(`TODO: ${text}`, opts) : null;
  const target = update ? items.find((i) => i.iid === update.iid) : undefined;
  const problem = update ? updateProblem(update, target) : null;
  const unknown = useUnknownUsers(mentionsIn(text));
  const { completions, knowledge } = useEditorData('meeting', { unknown, keywords: true });

  const submit = async () => {
    if (update) {
      if (problem?.level === 'err') return;
      const r = await run('', () => svc.applyUpdate(update));
      if (r) {
        upsert(r.item);
        toast(`#${update.iid} ${r.summary}`);
        setText('');
        openItem(r.item);
      }
      return;
    }
    if (!parsed) return;
    const it = await run('Added', () => svc.createItem(parsed, undefined, undefined, (w) => toast(w, 'err')));
    if (it) {
      upsert(it);
      setText('');
      openItem(it);
    }
  };

  return (
    <div className="quickadd">
      <LineEditor
        id="quickadd"
        value={text}
        onChange={setText}
        onSubmit={submit}
        onEscape={() => setText('')}
        completions={completions}
        knowledge={knowledge}
        label="Quick add"
        placeholder="Quick add — ACTION @anna: send C4 diagrams due:fri · DONE #7 · PUSH #7 due:mon   ( / )"
      />
      {update && (
        <div className="quickadd-preview">
          <span className={`op op-${update.op}`}>{UPDATE_LABEL[update.op]}</span> <span className="ref">#{update.iid}</span> {target?.title ?? ''}
          {update.due && <span className="muted"> · follow-up {humanDue(update.due, today)}</span>}
          {update.assignee && <span className="muted"> · → @{update.assignee}</span>}
          {updateNote(update.text, target?.title) && <span className="muted"> · “{updateNote(update.text, target?.title)}”</span>}
          {problem ? <span className={problem.level === 'err' ? 'err' : 'muted'}> · {problem.msg}</span> : <span className="muted"> · Enter</span>}
        </div>
      )}
      {parsed && (
        <div className="quickadd-preview">
          <KindTag kind={parsed.type} /> {parsed.title}
          {parsed.type !== 'decision' && <span className="muted"> → {parsed.assignee ? `@${parsed.assignee}` : 'me'}</span>}
          {parsed.assignee && unknown.has(parsed.assignee.toLowerCase()) && <span className="err"> · @{parsed.assignee} is not a GitLab user</span>}
          {parsed.due && <span className="muted"> · {humanDue(parsed.due, today)}</span>}
          <span className="muted"> · Enter</span>
        </div>
      )}
    </div>
  );
}

/** "Updated 3 min ago" beside ↻, or "Couldn't refresh" after a failed background check. */
function Freshness({ at, failed }: { at: Date | null; failed: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!at) return null;
  const time = at.toLocaleTimeString();
  return failed ? (
    <span id="refresh-state" className="refresh-state err" title={`Couldn't reach GitLab; trying again later. Last loaded ${time}`}>
      Couldn't refresh
    </span>
  ) : (
    <span id="refresh-state" className="refresh-state" title={`Loaded ${time}`}>
      Updated {updatedAgo(at, new Date())}
    </span>
  );
}
