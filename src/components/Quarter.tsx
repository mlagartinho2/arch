/* Capacity planner, step 4 (v0.23): Quarter Planning, for the ceremony. Logic in lib/quarter.ts. */
import { useMemo, useState } from 'react';
import { earlyRequests, fmtDays, incrementOf, isIncrement, shiftIncrement, type CapacityConfig, type Increment, type PlanEpic, type PlanIssue } from '../lib/capacity';
import { handoverCandidates, planSnapshot, quarterPeople, type QuarterPerson } from '../lib/quarter';
import { Popover } from '../editor/parts';
import { useApp } from './ctx';
import { NoCapacity, Pct, Problems, StatusTag, TeamTag, incTitle, usePerson, usePlan } from './Planning';
import { AnswerBox } from './Requests';
import { useHash } from './Topics';
import { Avatar } from './ui';

type Ask =
  | { kind: 'move'; epic: PlanEpic; to: Increment; anchor: HTMLElement }
  | { kind: 'handover'; issue: PlanIssue; from: string; anchor: HTMLElement };

export function QuarterView() {
  const { svc } = useApp();
  const cfg = svc.topics.capacity;
  if (!cfg) return <NoCapacity />;
  return <Quarter cfg={cfg} />;
}

function Quarter({ cfg }: { cfg: CapacityConfig }) {
  const { svc, today, toast } = useApp();
  const hash = useHash();
  const person = usePerson();
  const cur = incrementOf(today);
  const choices = [0, 1, 2, 3].map((n) => shiftIncrement(cur, n));
  const [p0, p1] = hash.replace(/^#\/quarter\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const inc = p0 && isIncrement(p0) ? p0 : shiftIncrement(cur, 1);
  const prev = shiftIncrement(inc, -1);
  const [bump, setBump] = useState(0);
  const plan = usePlan([prev, inc], bump);
  const [carryOn, setCarryOn] = useState(true);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [mr, setMr] = useState<{ inc: Increment; url: string } | null>(null);
  const early = useMemo(() => earlyRequests(svc.earlyIssues, svc.topics.topics, today), [svc.earlyIssues, svc.topics, today, bump]);
  const people = useMemo(
    () => (plan.load ? quarterPeople(cfg, inc, plan.load.issues, early, carryOn) : []),
    [cfg, inc, plan.load, early, carryOn],
  );
  const go = (i: Increment, u?: string) => (location.hash = `#/quarter/${i}${u ? `/${encodeURIComponent(u)}` : ''}`);
  const sel = people.find((p) => p.username === p1) ?? [...people].sort((a, b) => b.pct - a.pct)[0];
  const sum = (f: (p: QuarterPerson) => number) => Math.round(people.reduce((n, p) => n + f(p), 0) * 10) / 10;
  const available = sum((p) => p.load.available);
  const planned = sum((p) => p.planned);
  const over = people.filter((p) => p.pct > 100);
  const carryN = new Set(people.flatMap((p) => p.carry.map((i) => i.key))).size;
  const unsized = sum((p) => p.unsized);
  const requestsN = new Set(people.flatMap((p) => p.requests.map((i) => i.key))).size + new Set(people.flatMap((p) => p.early.map((r) => r.iid))).size;

  const act = async (label: string, f: () => Promise<void>) => {
    setAsk(null);
    setBusy(true);
    try {
      await f();
      toast(label);
      setBump((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const commit = async () => {
    if (!plan.load) return;
    setBusy(true);
    try {
      const url = await svc.commitPlan(inc, planSnapshot(cfg, inc, people, plan.load.issues, carryOn, today));
      setMr({ inc, url });
      toast(`The ${inc} plan is in a merge request`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id="quarter">
      <div className="topics-head">
        <span className="muted">
          Planning {incTitle(inc)} · team: {fmtDays(planned)} of {fmtDays(available)} ({available ? Math.round((planned / available) * 100) : 0}%)
        </span>
        <div className="seg" role="group" aria-label="Increment to plan" id="qp-inc">
          {choices.map((i) => (
            <button key={i} type="button" className={i === inc ? 'on' : ''} aria-pressed={i === inc} data-inc={i} onClick={() => go(i)}>
              {i}
              {i === cur ? ' •' : ''}
            </button>
          ))}
        </div>
        {svc.topics.editUrl && (
          <a className="btn ghost sm" href={svc.topics.editUrl} target="_blank" rel="noreferrer">
            Edit capacity (topics.yml) ↗
          </a>
        )}
        <button type="button" className="primary sm" id="qp-commit" disabled={!plan.load || busy} onClick={commit}>
          Commit {inc} plan
        </button>
      </div>
      {mr && mr.inc === inc && (
        <div className="banner ok inline" id="qp-committed">
          <span>
            The {inc} plan is written to <code>plans/20{inc.slice(0, 2)}.yml</code> in a merge request; merge it when the team agrees.{' '}
            <a href={mr.url} target="_blank" rel="noreferrer">
              Open the merge request ↗
            </a>
          </span>
        </div>
      )}
      <Problems plan={plan} />
      <div className="qp-steps">
        <div className="qp-step">
          <b>1 · Capacity</b>
          <span>
            {fmtDays(sum((p) => p.load.days))} in {inc}
            {sum((p) => p.load.absent) ? `, ${fmtDays(sum((p) => p.load.absent))} away` : ''}, {fmtDays(available)} after the reserve
          </span>
        </div>
        <label className="qp-step" id="qp-carry">
          <b>
            <input type="checkbox" checked={carryOn} onChange={(e) => setCarryOn(e.target.checked)} /> 2 · Carry-over
          </b>
          <span>
            {carryN} open issues from {prev} ({fmtDays(sum((p) => p.carryDays))}){carryOn ? ', counted' : ', not counted'}
          </span>
        </label>
        <div className={`qp-step ${over.length ? 'warn' : ''}`} id="qp-balance">
          <b>3 · Balance</b>
          <span>
            {over.length} {over.length === 1 ? 'person' : 'people'} over 100% · {unsized} without weight · {requestsN} requests open
          </span>
        </div>
        <div className="qp-step">
          <b>4 · Commit</b>
          <span>save the {inc} plan</span>
        </div>
      </div>
      {!plan.load ? (
        !plan.error && (
          <div className="loading-inline">
            <span className="spinner" /> Reading the epics of {prev} and {inc}…
          </div>
        )
      ) : (
        <div className="qp-cols">
          <div className="qp-people" role="list">
            {people.map((p) => (
              <button
                key={p.username}
                type="button"
                role="listitem"
                className={`qp-person ${sel?.username === p.username ? 'on' : ''}`}
                data-person={p.username}
                onClick={() => go(inc, p.username)}
              >
                <span className="qp-who">
                  <Avatar user={person(p.username)} size={20} />
                  {person(p.username).name}
                </span>
                <span className="qp-pct">
                  <Pct pct={p.pct} />
                  <small className="muted">
                    {Math.round(p.planned)}/{Math.round(p.load.available)}d
                  </small>
                </span>
                <QBar p={p} carry={carryOn} />
              </button>
            ))}
          </div>
          {sel && (
            <PersonPlan
              key={sel.username}
              cfg={cfg}
              p={sel}
              inc={inc}
              prev={prev}
              carryOn={carryOn}
              busy={busy}
              onAsk={setAsk}
              onWeight={(i, w) => act(`Weight of "${i.title}" set to ${w}`, () => svc.setWeight(i, w))}
            />
          )}
        </div>
      )}
      <p className="muted small">
        Carry-over: issues of {prev} not done yet, counted in {inc} unless you untick it. Moving one of our epics changes its{' '}
        <code>Increment::</code> label (a comment with a quick action on the epic); a team's epic belongs to the team. <b>Hand over</b> assigns
        someone else on the issue with a comment. <b>Commit</b> writes the agreed days per person and epic to <code>plans/&lt;year&gt;.yml</code> in{' '}
        {svc.project.path_with_namespace} through a merge request, so the plan can be compared later with what happened.
      </p>
      {ask?.kind === 'move' && (
        <Popover anchor={ask.anchor} onClose={() => setAsk(null)} wide>
          <AnswerBox
            title={ask.epic.title}
            a="other"
            verb={`Move to ${ask.to}`}
            start={`Moved from ${ask.epic.increment} to ${ask.to} at the architecture team's Quarter Planning.`}
            hint={`Comments on the epic in ${ask.epic.group} and sets Increment::${ask.to}; all its issues move with it.`}
            onSend={(m) => act(`"${ask.epic.title}" moved to ${ask.to}`, () => svc.moveEpic(ask.epic, ask.to, m))}
          >
            <div className="seg" role="group" aria-label="Move to">
              {[-1, 1, 2]
                .map((n) => shiftIncrement(ask.epic.increment, n))
                .filter((i) => i >= cur)
                .map((i) => (
                  <button key={i} type="button" className={i === ask.to ? 'on' : ''} data-to={i} onClick={() => setAsk({ ...ask, to: i })}>
                    → {i}
                  </button>
                ))}
            </div>
          </AnswerBox>
        </Popover>
      )}
      {ask?.kind === 'handover' && (
        <HandoverBox
          ask={ask}
          cfg={cfg}
          inc={inc}
          people={people}
          onClose={() => setAsk(null)}
          onSend={(to, m) => act(`"${ask.issue.title}" handed to ${person(to).name}`, () => svc.handOver(ask.issue, [ask.from], to, m))}
        />
      )}
    </div>
  );
}

function QBar({ p, carry }: { p: QuarterPerson; carry: boolean }) {
  const max = Math.max(p.load.available, p.planned, 1);
  const w = (n: number) => `${(n / max) * 100}%`;
  return (
    <span className="qp-bar" title={`ours ${fmtDays(p.load.own)} · other teams ${fmtDays(p.load.team)}${carry ? ` · carried over ${fmtDays(p.carryDays)}` : ''}`}>
      <i className="own" style={{ width: w(p.load.own) }} />
      <i className="team" style={{ width: w(p.load.team) }} />
      {carry && <i className="carry" style={{ width: w(p.carryDays) }} />}
      <b className="cap-line" style={{ left: w(p.load.available) }} />
    </span>
  );
}

function PersonPlan({
  cfg,
  p,
  inc,
  prev,
  carryOn,
  busy,
  onAsk,
  onWeight,
}: {
  cfg: CapacityConfig;
  p: QuarterPerson;
  inc: Increment;
  prev: Increment;
  carryOn: boolean;
  busy: boolean;
  onAsk: (a: Ask) => void;
  onWeight: (i: PlanIssue, w: number) => void;
}) {
  const { svc, today } = useApp();
  const person = usePerson();
  const me = cfg.people.find((x) => x.username === p.username);
  const sme = svc.topics.topics.filter((t) => t.sme === p.username).map((t) => t.name);
  const issues = p.load.issues.filter((i) => i.status !== 'dropped').sort((a, b) => (a.epic.team === null ? -1 : 1) - (b.epic.team === null ? -1 : 1) || (b.weight ?? 0) - (a.weight ?? 0));
  const cur = incrementOf(today);
  return (
    <div className="qp-detail tcard" id="qp-person" data-person={p.username}>
      <div className="qp-detail-h">
        <Avatar user={person(p.username)} size={28} />
        <div>
          <b>{person(p.username).name}</b>
          <div className="muted small">
            {sme.length ? `${sme.join(', ')} · SME · ` : ''}
            {me?.days ?? 0} days in {inc}
            {p.load.absent ? `, ${fmtDays(p.load.absent)} away` : ''}, {Math.round(p.load.reserve * 100)}% reserve → {fmtDays(p.load.available)} available
          </div>
        </div>
        <span className="qp-big">
          <Pct pct={p.pct} />
          <small className="muted">
            {fmtDays(p.planned)} of {fmtDays(p.load.available)}
            {p.planned > p.load.available ? ` · ${fmtDays(p.planned - p.load.available)} over` : ''}
          </small>
        </span>
      </div>
      <h4>In {inc}</h4>
      {issues.length ? issues.map((i) => <QRow key={i.key} i={i} who={p.username} busy={busy} onAsk={onAsk} onWeight={onWeight} canMove={(e) => e.team === null} />) : <p className="muted small">Nothing planned in {inc} yet.</p>}
      {p.carry.length > 0 && (
        <>
          <h4>
            Carried over from {prev} {carryOn ? '' : '(not counted)'}
          </h4>
          {p.carry.map((i) => (
            <QRow key={i.key} i={i} who={p.username} busy={busy} onAsk={onAsk} onWeight={onWeight} canMove={(e) => e.team === null && prev >= cur} carry />
          ))}
        </>
      )}
      {p.early.length > 0 && (
        <>
          <h4>Early requests for {inc} (not counted)</h4>
          {p.early.map((r) => (
            <div key={r.iid} className="qp-row" data-early={r.iid}>
              <div>
                <a href={r.webUrl} target="_blank" rel="noreferrer">
                  {r.title}
                </a>
                <div className="muted small">
                  {r.form.team && <span className="cap-tag team">{r.form.team}</span>} <span className="cap-tag req">{r.answer === 'planning' ? 'for Quarter Planning' : 'early request, not answered'}</span>
                </div>
              </div>
              <span className="num">{r.form.days !== undefined ? fmtDays(r.form.days / Math.max(r.people.length, 1)) : '—'}</span>
              <a className="btn ghost sm" href="#/requests">
                Answer on Requests
              </a>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function QRow({
  i,
  who,
  busy,
  onAsk,
  onWeight,
  canMove,
  carry,
}: {
  i: PlanIssue;
  who: string;
  busy: boolean;
  onAsk: (a: Ask) => void;
  onWeight: (i: PlanIssue, w: number) => void;
  canMove: (e: PlanEpic) => boolean;
  carry?: boolean;
}) {
  const [w, setW] = useState('');
  const request = i.epic.team !== null && !i.labels.some((l) => l.startsWith('arch::'));
  const next = shiftIncrement(i.epic.increment, 1);
  return (
    <div className="qp-row" data-issue={i.title}>
      <div>
        <a href={i.webUrl} target="_blank" rel="noreferrer">
          {i.title}
        </a>
        <div className="muted small">
          <TeamTag team={i.epic.team} /> epic “{i.epic.title}” <StatusTag s={i.status} />
          {carry && <span className="cap-tag carry">carried over from {i.epic.increment}</span>}
          {request && <span className="cap-tag req">request, not answered</span>}
        </div>
      </div>
      <span className="num">{i.weight === undefined ? <span className="cap-tag unsized">no weight</span> : fmtDays(i.weight)}</span>
      <span className="qp-actions">
        {i.weight === undefined && (
          <span className="qp-weight">
            <input type="number" min={0} step={0.5} value={w} onChange={(e) => setW(e.target.value)} aria-label={`Weight of ${i.title} in days`} placeholder="days" />
            <button type="button" className="ghost sm" disabled={busy || !(Number(w) > 0)} onClick={() => onWeight(i, Number(w))} data-act="weight">
              Set weight
            </button>
          </span>
        )}
        {canMove(i.epic) && (
          <button
            type="button"
            className="ghost sm"
            data-act="move"
            disabled={busy}
            title="Move our epic (and all its issues) to another quarter"
            onClick={(e) => onAsk({ kind: 'move', epic: i.epic, to: carry ? shiftIncrement(i.epic.increment, 1) : next, anchor: e.currentTarget })}
          >
            → {carry ? shiftIncrement(i.epic.increment, 1) : next}
          </button>
        )}
        {request ? (
          <a className="btn ghost sm" href="#/requests">
            Answer
          </a>
        ) : (
          <button type="button" className="ghost sm" data-act="handover" disabled={busy} onClick={(e) => onAsk({ kind: 'handover', issue: i, from: who, anchor: e.currentTarget })}>
            Hand over…
          </button>
        )}
      </span>
    </div>
  );
}

function HandoverBox({
  ask,
  cfg,
  inc,
  people,
  onClose,
  onSend,
}: {
  ask: Extract<Ask, { kind: 'handover' }>;
  cfg: CapacityConfig;
  inc: Increment;
  people: QuarterPerson[];
  onClose: () => void;
  onSend: (to: string, message: string) => void;
}) {
  const person = usePerson();
  const options = handoverCandidates(cfg, ask.issue, people);
  const [to, setTo] = useState(options[0]?.username ?? '');
  return (
    <Popover anchor={ask.anchor} onClose={onClose} wide>
      <AnswerBox
        title={ask.issue.title}
        a="other"
        verb="Hand over"
        start="Handed over at the architecture team's Quarter Planning, to balance the load."
        hint={`Comments on ${ask.issue.path}#${ask.issue.iid}, assigns @${to || '…'} and unassigns @${ask.from}.`}
        onSend={(m) => to && onSend(to, m)}
      >
        <select id="qp-handover-to" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Hand over to">
          {options.map((o) => (
            <option key={o.username} value={o.username}>
              {person(o.username).name}: {o.pct}% → {o.after}% in {inc}
            </option>
          ))}
        </select>
      </AnswerBox>
    </Popover>
  );
}
