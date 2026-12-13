/* The left navigation: foldable groups (Follow-up, Meetings, Domains), then a slim footer whose @name opens the theme and settings menu. */
import { useEffect, useRef, useState } from 'react';
import { isMine, isOverdue, isTrackable, isWaiting } from '../lib/model';
import { THEMES, loadTheme, setTheme, type Theme } from '../lib/theme';
import { myTopics, teamsLate, topicOverdue } from '../lib/topics';
import { ArchMark } from './ArchMark';
import { topicHref, useHash, useStdCategories } from './Topics';
import { useApp, type View } from './ctx';

type GroupId = 'follow-up' | 'meetings' | 'domains' | 'planning';

export interface NavEntry {
  id: View;
  label: string;
  icon: string;
  /** Second key of the `g <key>` jump */
  key: string;
}

export const NAV_GROUPS: { id: GroupId; label: string; entries: NavEntry[] }[] = [
  {
    id: 'follow-up',
    label: 'Follow-up',
    entries: [
      { id: 'focus', label: 'Focus', icon: '◎', key: 'f' },
      { id: 'mine', label: 'My actions', icon: '☐', key: 'm' },
      { id: 'waiting', label: 'Waiting on others', icon: '⧗', key: 'w' },
    ],
  },
  {
    id: 'meetings',
    label: 'Meetings',
    entries: [
      { id: 'meetings', label: 'Meetings', icon: '☰', key: 'e' },
      { id: 'decisions', label: 'Decision log', icon: '◆', key: 'd' },
      { id: 'digest', label: 'Weekly digest', icon: '✉', key: 'r' },
    ],
  },
  {
    id: 'domains',
    label: 'Domains',
    entries: [
      { id: 'topics', label: 'Portfolio', icon: '▦', key: 'o' },
      { id: 'matrix', label: 'Team matrix', icon: '▥', key: 'x' },
      { id: 'standards', label: 'Standards', icon: '▤', key: 's' },
    ],
  },
  {
    id: 'planning',
    label: 'Planning',
    entries: [
      { id: 'overview', label: 'Overview', icon: '◔', key: 'c' },
      { id: 'load', label: 'Team load', icon: '▮', key: 'l' },
      { id: 'board', label: 'Team board', icon: '☷', key: 'b' },
      { id: 'requests', label: 'Requests', icon: '⇲', key: 'q' },
      { id: 'quarter', label: 'Quarter planning', icon: '◷', key: 'i' },
    ],
  },
];

/** `g <key>` jumps: key → view. */
export const JUMP_KEYS: Record<string, View> = Object.fromEntries(NAV_GROUPS.flatMap((g) => g.entries.map((e) => [e.key, e.id])));

const FOLD_KEY = 'arch.nav.v1';

function loadFolded(): GroupId[] {
  try {
    const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as { folded?: unknown };
    return Array.isArray(v.folded) ? (v.folded.filter((x) => typeof x === 'string') as GroupId[]) : [];
  } catch {
    return [];
  }
}

export function Nav({ view, onSettings }: { view: View; onSettings: () => void }) {
  const { svc, items, me, today, go, standards } = useApp();
  const hash = useHash();
  const [folded, setFolded] = useState<GroupId[]>(loadFolded);
  useEffect(() => {
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify({ folded }));
    } catch {
      /* private mode: folding just isn't remembered */
    }
  }, [folded]);

  const cfg = svc.topics;
  const hasDomains = cfg.topics.length > 0 || cfg.missing;
  const cats = useStdCategories();
  const open = items.filter(isTrackable);
  const mine = myTopics(cfg, me).map((t) => ({ t, overdue: topicOverdue(items, t, cats, today) }));
  const counts: Partial<Record<View, number>> = {
    focus: open.filter((i) => isOverdue(i, today) || i.due === today).length,
    mine: open.filter((i) => isMine(i, me)).length,
    waiting: open.filter((i) => isWaiting(i, me)).length,
    standards: items.filter((i) => i.kind === 'adoption' && i.open).length,
    matrix: cfg.teams.length ? teamsLate(items, cfg, cats, today) : 0,
  };
  const alert = new Set<View>(['focus', 'matrix']);

  const shown = (e: NavEntry) =>
    e.id === 'topics' ? hasDomains : e.id === 'matrix' ? hasDomains && cfg.teams.length > 0 : e.id === 'overview' || e.id === 'load' || e.id === 'board' || e.id === 'requests' || e.id === 'quarter' ? !!cfg.capacity : true;
  const isActive = (id: View) => (id === 'topics' ? view === 'topics' && hash.replace(/^#\/topics\/?/, '') === '' : view === id);
  const open_ = (id: View) => (id === 'standards' ? standards() : go(id));
  const toggle = (g: GroupId) => setFolded((f) => (f.includes(g) ? f.filter((x) => x !== g) : [...f, g]));

  return (
    <nav className="nav">
      <div className="brand">
        <ArchMark size={26} />
        Arch
        {svc.settings.demo && <span className="demo-tag">demo</span>}
      </div>
      {NAV_GROUPS.map((g) => {
        const isFolded = folded.includes(g.id);
        const entries = g.entries.filter(shown);
        if (!entries.length) return null;
        const subs = g.id === 'domains' ? mine : [];
        // A folded group still shows what needs attention.
        const urgent =
          entries.filter((e) => alert.has(e.id)).reduce((n, e) => n + (counts[e.id] ?? 0), 0) + subs.reduce((n, s) => n + s.overdue, 0);
        return (
          <div className={`nav-group${isFolded ? ' folded' : ''}`} id={`nav-${g.id === 'domains' ? 'topics' : g.id}`} data-group={g.id} key={g.id}>
            <button type="button" className="nav-group-h" aria-expanded={!isFolded} onClick={() => toggle(g.id)}>
              <span className="caret">{isFolded ? '▸' : '▾'}</span>
              {g.label}
              {isFolded && urgent > 0 && <span className="nav-count alert">{urgent}</span>}
            </button>
            {!isFolded &&
              entries.map((e) => (
                <div key={e.id} className="nav-entry">
                  <button className={`nav-item ${isActive(e.id) ? 'active' : ''}`} onClick={() => open_(e.id)} data-nav={e.id}>
                    <span className="nav-icon">{e.icon}</span>
                    {e.label}
                    <span className="nav-key" aria-hidden="true">
                      <kbd>g</kbd>
                      <kbd>{e.key}</kbd>
                    </span>
                    {counts[e.id] ? <span className={`nav-count ${alert.has(e.id) ? 'alert' : ''}`}>{counts[e.id]}</span> : null}
                  </button>
                  {e.id === 'topics' &&
                    subs.map(({ t, overdue }) => (
                      <a key={t.id} className={`nav-item sub ${hash.startsWith(topicHref(t.id)) ? 'active' : ''}`} href={topicHref(t.id)} data-nav={`topic-${t.id}`}>
                        <span className="nav-icon">·</span>
                        {t.name}
                        {overdue > 0 && (
                          <span className="nav-count alert" title={`${overdue} overdue`}>
                            {overdue}
                          </span>
                        )}
                      </a>
                    ))}
                </div>
              ))}
          </div>
        );
      })}
      <UserMenu me={me} project={svc.project.path_with_namespace} onSettings={onSettings} />
    </nav>
  );
}

const THEME_LABEL: Record<Theme, [string, string]> = { system: ['◐', 'System'], light: ['☀', 'Light'], dark: ['☾', 'Dark'] };

/** The footer: @name and the project; a click opens a small menu with the theme switch and Settings. */
function UserMenu({ me, project, onSettings }: { me: string; project: string; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const pick = (t: Theme) => {
    setTheme(t);
    setThemeState(t);
  };
  return (
    <div className="nav-foot" ref={ref}>
      {open && (
        <div className="user-menu" id="user-menu" role="menu">
          <div className="um-h">
            @{me}
            <span title={project}>{project}</span>
          </div>
          <div className="um-l" id="um-theme-label">
            Theme
          </div>
          <div className="um-seg" role="radiogroup" aria-labelledby="um-theme-label">
            {THEMES.map((t) => (
              <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? 'on' : ''} data-theme={t} onClick={() => pick(t)}>
                <span aria-hidden="true">{THEME_LABEL[t][0]}</span> {THEME_LABEL[t][1]}
              </button>
            ))}
          </div>
          <button
            className="um-i"
            id="nav-settings"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <span aria-hidden="true">⚙</span> Settings
          </button>
        </div>
      )}
      <button className={`me-btn ${open ? 'open' : ''}`} id="nav-me" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="Theme and settings">
        <span className="me">@{me}</span>
        <span className="proj">{project}</span>
        <span className="caret" aria-hidden="true">
          ▴
        </span>
      </button>
    </div>
  );
}

/** The two meeting actions at the right end of the top bar (v0.18): Prepare, then + Meeting notes in the corner. */
export function MeetingActions({ view }: { view: View }) {
  const { go, prepare } = useApp();
  return (
    <>
      <span className="tb-sep" />
      <button className="ghost tb-action" id="top-prepare" aria-pressed={view === 'prepare'} onClick={() => prepare()} title="Prepare a meeting (p)">
        ✎ Prepare <kbd>p</kbd>
      </button>
      <button className="primary tb-action" id="top-notes" aria-pressed={view === 'capture'} onClick={() => go('capture')} title="Capture meeting notes (n)">
        + Meeting notes <kbd>n</kbd>
      </button>
    </>
  );
}
