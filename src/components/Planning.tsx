/* Capacity planner (v0.19, read-only): Team load, one person's view and the team board. Data: Service.loadPlan (GraphQL). */
import { useEffect, useMemo, useState } from 'react';
import {
  STATUSES,
  STATUS_LABEL,
  daysByTeam,
  fmtDays,
  incrementDates,
  incrementOf,
  incrementWindow,
  inScope,
  loadBand,
  loadMarkdown,
  parseScope,
  personLoad,
  scopeIncrements,
  scopeKey,
  scopeLabel,
  share,
  teamLoad,
  toggleScope,
  type CapacityConfig,
  type Increment,
  type PersonLoad,
  type PlanIssue,
  type PlanStatus,
  type Scope,
} from '../lib/capacity';
import type { GlUser } from '../lib/gitlab';
import type { PlanLoad } from '../lib/service';
import { useApp } from './ctx';
import { useHash } from './Topics';
import { Avatar, Empty } from './ui';

// ---------- data ----------

/** The plan for some increments; read again when the app reloads (↻ or the periodic full reload). */
function usePlan(incs: Increment[]) {
  const { svc, planEpoch } = useApp();
  const key = incs.join(',');
  const [state, setState] = useState<{ key: string; load?: PlanLoad; error?: string }>({ key: '' });
  useEffect(() => {
    let live = true;
    setState((s) => (s.key === key ? s : { key }));
    svc.loadPlan(key.split(',')).then(
      (load) => live && setState({ key, load }),
      (e) => live && setState({ key, error: (e as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [svc, key, planEpoch]);
  return state.key === key ? state : { key };
}

/** "#/load/27Q1/lukas.brunner" → ["27Q1", "lukas.brunner"] */
function routeParts(hash: string, view: string): string[] {
  return hash
    .replace(new RegExp(`^#/${view}/?`), '')
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent);
}

function usePerson() {
  const { userMap } = useApp();
  return (u: string): GlUser => userMap.get(u) ?? { id: 0, username: u, name: u };
}

/** "Java · SME, REST services · deputy" from topics.yml. */
function useRoles() {
  const { svc } = useApp();
  return (u: string) => {
    const sme = svc.topics.topics.filter((t) => t.sme === u).map((t) => t.name);
    const dep = svc.topics.topics.filter((t) => t.deputy === u).map((t) => t.name);
    return [sme.length ? `SME: ${sme.join(', ')}` : '', dep.length ? `deputy: ${dep.join(', ')}` : ''].filter(Boolean).join(' · ');
  };
}

const incTitle = (inc: Increment) => {
  const { start, end } = incrementDates(inc);
  const f = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${inc} (${f(start)} – ${f(end)})`;
};

function NoCapacity() {
  const { svc } = useApp();
  return (
    <Empty>
      <p>
        The capacity planner reads who to track from a <code>capacity:</code> block in topics.yml: your group, the reserve for routine
        work and each person's days per increment.
      </p>
      <pre className="yml">{`capacity:
  group: architecture/team   # your own group: its epics are your initiatives
  reserve: 30%               # team default
  people:
    - { user: lukas.brunner, days: 60 }
    - { user: priya.nair, days: 60, reserve: 40% }`}</pre>
      {svc.topics.editUrl && (
        <a href={svc.topics.editUrl} target="_blank" rel="noreferrer">
          Edit topics.yml ↗
        </a>
      )}
    </Empty>
  );
}

/**
 * Increments to show: a click picks one, Ctrl/⌘/Shift-click adds or removes one, **Now** is the current increment
 * plus everything in progress in other increments (work started early, or carried over). `base` is the route.
 */
function ScopePicker({ scope, base, user }: { scope: Scope; base: 'load' | 'board'; user?: string }) {
  const { today } = useApp();
  const cur = incrementOf(today);
  const win = incrementWindow(today);
  const incs = [...new Set([...win, ...scope.incs])].sort();
  const isNow = scopeKey(scope, today) === 'now';
  const go = (s: Scope) => (location.hash = `#/${base}/${scopeKey(s, today)}${user ? `/${encodeURIComponent(user)}` : ''}`);
  return (
    <div className="scope-picker">
      <div className="seg" role="group" aria-label="Increments" id="inc-picker" title="Click for one quarter; Ctrl-click or Shift-click to add or remove quarters">
        <button type="button" className={isNow ? 'on' : ''} aria-pressed={isNow} data-inc="now" onClick={() => go({ incs: [cur], inProgress: true })} title="This quarter and everything in progress in other quarters">
          Now
        </button>
        {incs.map((i) => {
          const on = !isNow && scope.incs.includes(i);
          return (
            <button
              key={i}
              type="button"
              className={on ? 'on' : ''}
              aria-pressed={on}
              data-inc={i}
              onClick={(e) => go(toggleScope(isNow ? { incs: [cur] } : scope, i, e.ctrlKey || e.metaKey || e.shiftKey))}
              title={i === cur ? 'Current quarter' : undefined}
            >
              {i}
              {i === cur ? ' •' : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Problems({ plan }: { plan: { load?: PlanLoad; error?: string } }) {
  if (plan.error) return <div className="banner err">Couldn't read the plan: {plan.error}</div>;
  if (!plan.load?.problems.length) return null;
  return (
    <div className="banner err plan-problems">
      <div>
        Some groups couldn't be read, so their work is missing:
        <ul>
          {plan.load.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Booked days against what is available; the hatched part after the line is the reserve. */
export function LoadBar({ p, scale, small }: { p: PersonLoad; scale: number; small?: boolean }) {
  const w = (d: number) => `${scale > 0 ? (Math.max(d, 0) / scale) * 100 : 0}%`;
  const over = Math.max(p.booked - p.available, 0);
  const team = Math.max(p.team - over, 0);
  return (
    <div
      className={`cap-bar${small ? ' small' : ''}`}
      title={`${fmtDays(p.booked)} of ${fmtDays(p.available)} available · our initiatives ${fmtDays(p.own)} · other teams ${fmtDays(p.team)} · reserve ${fmtDays(p.reserveDays)}`}
    >
      <i className="own" style={{ width: w(Math.min(p.own, p.available)) }} />
      <i className="team" style={{ width: w(Math.min(team, Math.max(p.available - p.own, 0))) }} />
      {over > 0 && <i className="over" style={{ width: w(over) }} />}
      <span className="res" style={{ left: w(p.available), width: w(p.reserveDays) }} />
      <span className="cap-line" style={{ left: w(p.available) }} />
    </div>
  );
}

const Pct = ({ pct }: { pct: number }) => <span className={`pct ${loadBand(pct)}`}>{pct}%</span>;

const TeamTag = ({ team }: { team: string | null }) => (team === null ? <span className="cap-tag own">ours</span> : <span className="cap-tag team">{team}</span>);

const Weight = ({ i }: { i: PlanIssue }) => (i.weight === undefined ? <span className="cap-tag unsized">no weight</span> : <span className="num">{fmtDays(i.weight)}</span>);

// ---------- Team load ----------

export function LoadView() {
  const { svc, today } = useApp();
  const hash = useHash();
  const cfg = svc.topics.capacity;
  const [part, user] = routeParts(hash, 'load');
  const scope = parseScope(part, today);
  if (!cfg) return <NoCapacity />;
  if (user) return <PersonView cfg={cfg} username={user} scope={scope} />;
  return <TeamLoadView cfg={cfg} scope={scope} />;
}

function TeamLoadView({ cfg, scope }: { cfg: CapacityConfig; scope: Scope }) {
  const { today, toast } = useApp();
  const person = usePerson();
  const roles = useRoles();
  const key = scopeKey(scope, today);
  const label = scopeLabel(scope, today);
  const plan = usePlan(scopeIncrements(scope, today));
  const t = useMemo(() => (plan.load ? teamLoad(cfg, scope, plan.load.issues) : null), [cfg, key, plan.load]);
  const scale = t ? Math.max(...t.people.map((p) => Math.max(p.days, p.booked + p.reserveDays)), 1) : 1;
  const tracked = (i: PlanIssue) => i.status !== 'dropped' && i.assignees.some((a) => cfg.people.some((p) => p.username === a));
  const inInc = plan.load ? plan.load.issues.filter((i) => inScope(i, scope) && tracked(i)) : [];
  const teams = daysByTeam(cfg, inInc).filter((x) => x.team !== null);
  const epics = [...new Map(inInc.filter((i) => i.epic.team === null).map((i) => [i.epic.webUrl, i.epic])).values()].map((e) => {
    const its = inInc.filter((i) => i.epic.webUrl === e.webUrl);
    return { e, days: its.reduce((n, i) => n + share(i, cfg), 0), who: [...new Set(its.flatMap((i) => i.assignees))] };
  });
  epics.sort((a, b) => b.days - a.days);
  const maxTeam = Math.max(...teams.map((x) => x.days), ...epics.map((x) => x.days), 1);
  const copy = async () => {
    if (!t) return;
    await navigator.clipboard.writeText(loadMarkdown(t, (u) => person(u).name));
    toast('Team load copied as Markdown');
  };

  return (
    <div id="team-load">
      <div className="topics-head">
        <span className="muted">
          Architecture team · {cfg.people.length} people · {scope.incs.length === 1 && !scope.inProgress ? incTitle(scope.incs[0]) : label}
        </span>
        <ScopePicker scope={scope} base="load" />
        <button type="button" className="ghost sm" onClick={copy} disabled={!t}>
          Copy as Markdown
        </button>
      </div>
      <Problems plan={plan} />
      {!t ? (
        !plan.error && <div className="loading-inline"><span className="spinner" /> Reading the epics of {label}…</div>
      ) : (
        <>
          <div className="stats" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            <div className="stat" id="stat-booked">
              <b>
                {t.pct}% <small>{fmtDays(t.booked)} of {fmtDays(t.available)}</small>
              </b>
              <span>booked in {label}, after a reserve of {fmtDays(t.reserveDays)}</span>
            </div>
            <div className={`stat ${t.over.length ? 'stat-alert' : ''}`} id="stat-over">
              <b>
                {t.over.length} <small>of {t.people.length}</small>
              </b>
              <span>people over capacity</span>
            </div>
            <div className="stat">
              <b>{t.booked ? `${Math.round((t.own / t.booked) * 100)}% / ${Math.round((t.team / t.booked) * 100)}%` : '—'}</b>
              <span>our initiatives / other teams' deliverables</span>
            </div>
            <div className="stat">
              <b>
                {t.unsized} <small>issues</small>
              </b>
              <span>without weight (not counted)</span>
            </div>
          </div>
          <table className="load-table">
            <thead>
              <tr>
                <th>Person</th>
                <th className="num">Available</th>
                <th>Booked · line = available · hatched = reserve</th>
                <th className="num">Our initiatives</th>
                <th className="num">Other teams</th>
                <th className="num">Load</th>
                <th>Gaps</th>
              </tr>
            </thead>
            <tbody>
              {t.people.map((p) => (
                <tr key={p.username} data-person={p.username}>
                  <td>
                    <a className="who" href={`#/load/${key}/${encodeURIComponent(p.username)}`}>
                      <Avatar user={person(p.username)} size={20} />
                      <span>{person(p.username).name}</span>
                    </a>
                    <div className="muted small">{roles(p.username) || '—'}</div>
                  </td>
                  <td className="num">{fmtDays(p.available)}</td>
                  <td>
                    <LoadBar p={p} scale={scale} />
                  </td>
                  <td className="num">{fmtDays(p.own)}</td>
                  <td className="num">{fmtDays(p.team)}</td>
                  <td className="num">
                    <Pct pct={p.pct} />
                  </td>
                  <td>{p.unsized ? <span className="cap-tag unsized">{p.unsized} unsized</span> : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Legend />
          <div className="cap-cols">
            <div className="tcard">
              <h4>Other teams we support · {fmtDays(t.team)}</h4>
              {teams.length ? (
                teams.map((x) => <HBar key={x.team} label={x.team!} days={x.days} max={maxTeam} kind="team" />)
              ) : (
                <span className="muted small">Nothing booked on other teams' epics in {label}.</span>
              )}
            </div>
            <div className="tcard">
              <h4>Our initiatives · {fmtDays(t.own)}</h4>
              {epics.length ? (
                epics.map((x) => (
                  <HBar
                    key={x.e.webUrl}
                    label={
                      <a href={x.e.webUrl} target="_blank" rel="noreferrer">
                        {x.e.title}
                      </a>
                    }
                    sub={x.who.map((u) => person(u).name.split(' ')[0]).join(', ')}
                    days={x.days}
                    max={maxTeam}
                    kind="own"
                  />
                ))
              ) : (
                <span className="muted small">No work on our own epics in {label}.</span>
              )}
            </div>
          </div>
          <p className="muted small">
            Read from epics labelled <code>Increment::YYQn</code> in {cfg.group ?? 'your group'} and each team's group, and their issues assigned to the
            people in topics.yml. Weight = man-days; an issue shared by two of you counts half for each. With several quarters, capacity is added up;
            with <b>Now</b>, work in progress from other quarters counts too. Ctrl-click or Shift-click a quarter to add it.
          </p>
        </>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="cap-legend muted small">
      <span>
        <i className="sw own" />
        our initiatives
      </span>
      <span>
        <i className="sw team" />
        other teams' deliverables
      </span>
      <span>
        <i className="sw over" />
        over capacity
      </span>
      <span>
        <i className="sw res" />
        reserve for routine work
      </span>
    </div>
  );
}

function HBar({ label, sub, days, max, kind }: { label: React.ReactNode; sub?: string; days: number; max: number; kind: 'own' | 'team' }) {
  return (
    <div className="hbar-row">
      <span>
        {label}
        {sub && <div className="muted small">{sub}</div>}
      </span>
      <div className={`hbar ${kind}`} style={{ width: `${(days / max) * 100}%` }} />
      <span className="num muted">{fmtDays(days)}</span>
    </div>
  );
}

// ---------- one person ----------

function PersonView({ cfg, username, scope }: { cfg: CapacityConfig; username: string; scope: Scope }) {
  const { today } = useApp();
  const person = usePerson();
  const roles = useRoles();
  const key = scopeKey(scope, today);
  const incs = [...new Set([...incrementWindow(today), ...scope.incs])].sort();
  const plan = usePlan(incs);
  const tracked = cfg.people.find((p) => p.username === username);
  const loads = useMemo(() => (plan.load ? incs.map((i) => personLoad(cfg, username, i, plan.load!.issues)) : []), [cfg, username, plan.load, incs.join()]);
  const sel = useMemo(() => (plan.load ? personLoad(cfg, username, scope, plan.load.issues) : undefined), [cfg, username, plan.load, key]);
  const pickCard = (e: React.MouseEvent, inc: Increment) => {
    e.preventDefault();
    const base = key === 'now' ? { incs: [incrementOf(today)] } : scope;
    location.hash = `#/load/${scopeKey(toggleScope(base, inc, e.ctrlKey || e.metaKey || e.shiftKey), today)}/${encodeURIComponent(username)}`;
  };
  const scale = Math.max(...loads.map((l) => Math.max(l.days, l.booked + l.reserveDays)), 1);
  const u = person(username);
  const groups = sel ? daysByTeam(cfg, sel.issues) : [];

  return (
    <div id="person-load" data-person={username}>
      <div className="crumbs">
        <a href={`#/load/${key}`}>Team load</a> › {u.name}
      </div>
      <div className="person-head">
        <Avatar user={u} size={36} />
        <div>
          <h3>{u.name}</h3>
          <div className="muted small">
            {roles(username) || 'Not an SME or deputy in topics.yml'}
            {tracked
              ? ` · ${tracked.days} days per increment · reserve ${Math.round((tracked.reserve ?? cfg.reserve) * 100)}%${tracked.reserve === undefined ? ' (team default)' : ''}`
              : ' · not in the capacity block of topics.yml'}
          </div>
        </div>
      </div>
      <div className="topics-head">
        <span className="muted">{scopeLabel(scope, today)}</span>
        <ScopePicker scope={scope} base="load" user={username} />
      </div>
      <Problems plan={plan} />
      {!plan.load ? (
        !plan.error && <div className="loading-inline"><span className="spinner" /> Reading the epics…</div>
      ) : (
        <>
          <div className="inc-strip">
            {loads.map((l) => (
              <a
                key={l.increment}
                className={`inc-card ${scope.incs.includes(l.increment) && key !== 'now' ? 'sel' : ''}`}
                href={`#/load/${l.increment}/${encodeURIComponent(username)}`}
                onClick={(e) => pickCard(e, l.increment)}
                title="Click for this quarter; Ctrl-click or Shift-click to add it"
                data-inc={l.increment}
              >
                <div className="inc-card-h">
                  <b>{l.increment}</b>
                  <Pct pct={l.pct} />
                </div>
                <LoadBar p={l} scale={scale} small />
                <div className="muted small">
                  {fmtDays(l.booked)} of {fmtDays(l.available)} · {l.issues.length} issue{l.issues.length === 1 ? '' : 's'}
                </div>
              </a>
            ))}
          </div>
          {sel && (
            <div className="person-cols">
              <div className="tcard">
                <div className="person-inc-h">
                  <b>
                    {scopeLabel(scope, today)} · {fmtDays(sel.booked)} of {fmtDays(sel.available)}
                  </b>
                  <span className={`pct ${loadBand(sel.pct)}`}>
                    {sel.pct}%{sel.booked > sel.available ? ` · ${fmtDays(sel.booked - sel.available)} over` : ''}
                  </span>
                </div>
                {!groups.length && <span className="muted small">No issues in {scopeLabel(scope, today)}.</span>}
                {groups.map((g) => (
                  <div className="plan-group" key={g.team ?? '(ours)'}>
                    <h4>
                      {g.team ?? 'Our initiatives'} <TeamTag team={g.team} /> <span className="muted">{fmtDays(g.days)}</span>
                    </h4>
                    {g.issues.map((i) => (
                      <div className="plan-row" key={i.key} data-status={i.status}>
                        <div>
                          <a href={i.webUrl} target="_blank" rel="noreferrer" className={i.status === 'dropped' ? 'dropped' : ''}>
                            {i.title}
                          </a>
                          <div className="muted small">
                            epic “{i.epic.title}” · {i.path}#{i.iid}
                          </div>
                        </div>
                        <StatusTag s={i.status} />
                        <Weight i={i} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <div className="tcard">
                <h4>Where the {fmtDays(sel.days)} go</h4>
                <dl className="plan-dl">
                  <div>
                    <dt>Our initiatives</dt>
                    <dd>{fmtDays(sel.own)}</dd>
                  </div>
                  <div>
                    <dt>Other teams</dt>
                    <dd>{fmtDays(sel.team)}</dd>
                  </div>
                  <div>
                    <dt>Reserve</dt>
                    <dd>{fmtDays(sel.reserveDays)}</dd>
                  </div>
                  <div>
                    <dt>Not yet planned</dt>
                    <dd>{fmtDays(Math.max(sel.available - sel.booked, 0))}</dd>
                  </div>
                </dl>
                <h4>By status</h4>
                <dl className="plan-dl">
                  {STATUSES.map((s) => (
                    <div key={s}>
                      <dt>{STATUS_LABEL[s]}</dt>
                      <dd>{fmtDays(sel.byStatus[s])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const StatusTag = ({ s }: { s: PlanStatus }) => <span className={`st-tag st-${s}`}>{STATUS_LABEL[s]}</span>;

// ---------- board ----------

type GroupBy = 'person' | 'team' | 'epic';

export function BoardView() {
  const { svc, today } = useApp();
  const hash = useHash();
  const cfg = svc.topics.capacity;
  const [part] = routeParts(hash, 'board');
  if (!cfg) return <NoCapacity />;
  return <Board cfg={cfg} scope={parseScope(part, today)} />;
}

function Board({ cfg, scope }: { cfg: CapacityConfig; scope: Scope }) {
  const { today } = useApp();
  const person = usePerson();
  const key = scopeKey(scope, today);
  const label = scopeLabel(scope, today);
  const several = scope.incs.length > 1 || !!scope.inProgress;
  const plan = usePlan(scopeIncrements(scope, today));
  const [by, setBy] = useState<GroupBy>('person');
  const [who, setWho] = useState('');
  const [team, setTeam] = useState('');
  const [dropped, setDropped] = useState(true);
  const people = cfg.people.map((p) => p.username);
  const issues = (plan.load?.issues ?? []).filter(
    (i) =>
      inScope(i, scope) &&
      i.assignees.some((a) => people.includes(a)) &&
      (!who || i.assignees.includes(who)) &&
      (!team || (team === '(ours)' ? i.epic.team === null : i.epic.team === team)) &&
      (dropped || i.status !== 'dropped'),
  );
  const teams = [...new Set((plan.load?.issues ?? []).filter((i) => inScope(i, scope)).map((i) => i.epic.team))];
  const cols: PlanStatus[] = dropped ? STATUSES : STATUSES.filter((s) => s !== 'dropped');

  // Lanes: by person (an issue shared by two of you shows in both lanes), by team, or by epic.
  const lanes: { key: string; head: React.ReactNode; issues: PlanIssue[] }[] = [];
  if (by === 'person') {
    for (const u of who ? [who] : people) {
      const its = issues.filter((i) => i.assignees.includes(u));
      const pl = plan.load ? personLoad(cfg, u, scope, plan.load.issues) : null;
      if (!its.length && who !== u) continue;
      lanes.push({
        key: u,
        head: (
          <>
            <a className="who" href={`#/load/${key}/${encodeURIComponent(u)}`}>
              <Avatar user={person(u)} size={20} />
              <span>{person(u).name}</span>
            </a>
            {pl && (
              <>
                <LoadBar p={pl} scale={Math.max(pl.days, pl.booked + pl.reserveDays, 1)} small />
                <div className="muted small">
                  <Pct pct={pl.pct} /> · {fmtDays(pl.booked)} of {fmtDays(pl.available)}
                </div>
              </>
            )}
          </>
        ),
        issues: its,
      });
    }
  } else if (by === 'team') {
    for (const t of [...new Set(issues.map((i) => i.epic.team))].sort((a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b))))
      lanes.push({ key: t ?? '(ours)', head: <b>{t ?? 'Our initiatives'}</b>, issues: issues.filter((i) => i.epic.team === t) });
  } else {
    for (const e of new Map(issues.map((i) => [i.epic.webUrl, i.epic])).values())
      lanes.push({
        key: e.webUrl,
        head: (
          <>
            <a href={e.webUrl} target="_blank" rel="noreferrer">
              <b>{e.title}</b>
            </a>
            <div>
              <TeamTag team={e.team} />
            </div>
          </>
        ),
        issues: issues.filter((i) => i.epic.webUrl === e.webUrl),
      });
  }
  const colDays = (s: PlanStatus) => issues.filter((i) => i.status === s).reduce((n, i) => n + (i.weight ?? 0), 0);

  return (
    <div id="team-board">
      <div className="topics-head">
        <span className="muted" title="Read-only: a card opens the issue in GitLab">
          {several ? label : incTitle(scope.incs[0])} · {issues.length} issues
        </span>
        <ScopePicker scope={scope} base="board" />
        <div className="seg" role="group" aria-label="Lanes">
          {(['person', 'team', 'epic'] as GroupBy[]).map((g) => (
            <button key={g} type="button" className={by === g ? 'on' : ''} aria-pressed={by === g} data-by={g} onClick={() => setBy(g)}>
              By {g}
            </button>
          ))}
        </div>
        <select id="board-person" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person">
          <option value="">All people</option>
          {people.map((u) => (
            <option key={u} value={u}>
              {person(u).name}
            </option>
          ))}
        </select>
        <select id="board-team" value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
          <option value="">All teams</option>
          {teams.map((t) => (
            <option key={t ?? '(ours)'} value={t ?? '(ours)'}>
              {t ?? 'Our initiatives'}
            </option>
          ))}
        </select>
        <label className="inline-check">
          <input type="checkbox" id="board-dropped" checked={dropped} onChange={(e) => setDropped(e.target.checked)} /> Show dropped
        </label>
      </div>
      <Problems plan={plan} />
      {!plan.load ? (
        !plan.error && <div className="loading-inline"><span className="spinner" /> Reading the epics of {label}…</div>
      ) : !lanes.length ? (
        <Empty>No issues of your people in {label}{who || team ? ' with these filters' : ''}.</Empty>
      ) : (
        <div className="plan-board" style={{ gridTemplateColumns: `180px repeat(${cols.length - (dropped ? 1 : 0)}, 1fr)${dropped ? ' 190px' : ''}` }}>
          <div className="pb-h">{by === 'person' ? 'Person' : by === 'team' ? 'Team' : 'Epic'}</div>
          {cols.map((s) => (
            <div key={s} className={`pb-h ${s === 'dropped' ? 'drop' : ''}`} data-col={s}>
              {STATUS_LABEL[s]}{' '}
              <span className="count">
                {issues.filter((i) => i.status === s).length} · {fmtDays(colDays(s))}
              </span>
            </div>
          ))}
          {lanes.map((l) => (
            <BoardLane key={l.key} lane={l} cols={cols} by={by} showInc={several} />
          ))}
        </div>
      )}
    </div>
  );
}

function BoardLane({ lane, cols, by, showInc }: { lane: { key: string; head: React.ReactNode; issues: PlanIssue[] }; cols: PlanStatus[]; by: GroupBy; showInc: boolean }) {
  const person = usePerson();
  return (
    <>
      <div className="pb-lane" data-lane={lane.key}>
        {lane.head}
      </div>
      {cols.map((s) => {
        const its = lane.issues.filter((i) => i.status === s);
        return (
          <div key={s} className={`pb-cell ${s === 'dropped' ? 'drop' : ''}`} data-col={s}>
            {its.length ? (
              its.map((i) => (
                <a key={i.key} className={`pb-card st-${i.status}`} href={i.webUrl} target="_blank" rel="noreferrer" title={`epic “${i.epic.title}” · ${i.path}#${i.iid}`}>
                  <span className="t">{i.title}</span>
                  <span className="m">
                    {showInc && <span className="cap-tag inc">{i.epic.increment}</span>}
                    {by !== 'team' && <TeamTag team={i.epic.team} />}
                    {by !== 'person' && i.assignees.map((a) => <Avatar key={a} user={person(a)} size={16} />)}
                    <span className="w">
                      <Weight i={i} />
                    </span>
                  </span>
                </a>
              ))
            ) : (
              <span className="muted small">—</span>
            )}
          </div>
        );
      })}
    </>
  );
}
