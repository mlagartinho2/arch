/* Capacity planner, step 3 (v0.21): other teams' requests for our capacity. Since v0.25 they come from the request
   page (request.html); assignments on teams' issues without a request are folded below them. */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ANSWER_LABEL,
  answerText,
  capacityRequests,
  earlyAnswerText,
  earlyImpact,
  earlyRequests,
  fmtDays,
  incrementOf,
  incrementWindow,
  requestImpact,
  type CapacityConfig,
  type CapacityRequest,
  type EarlyRequest,
  type RequestAnswer,
} from '../lib/capacity';
import { MarkdownEditor, type EditorHandle } from '../editor/MarkdownEditor';
import { FormatTools, MOD, Popover } from '../editor/parts';
import { mentionsIn, useEditorData, useUnknownUsers } from './editorData';
import { useApp } from './ctx';
import { requesterProblem } from '../lib/topics';
import { NoCapacity, Pct, Problems, StatusTag, TeamTag, incTitle, usePerson, usePlan } from './Planning';
import { Avatar } from './ui';

type Tab = 'open' | 'planning' | 'answered';

export function RequestsView() {
  const { svc } = useApp();
  const cfg = svc.topics.capacity;
  if (!cfg) return <NoCapacity />;
  return <Requests cfg={cfg} />;
}

function Requests({ cfg }: { cfg: CapacityConfig }) {
  const { svc, today, toast } = useApp();
  const person = usePerson();
  const cur = incrementOf(today);
  const incs = incrementWindow(today).filter((i) => i >= cur);
  const plan = usePlan(incs);
  // Answers change the plan read so far in place (Service.answerRequest); `tick` re-renders.
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>('open');
  const [who, setWho] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<{ r: CapacityRequest; a: RequestAnswer; anchor: HTMLElement } | null>(null);
  const [askEarly, setAskEarly] = useState<{ r: EarlyRequest; a: RequestAnswer | 'close'; anchor: HTMLElement } | null>(null);
  const early = useMemo(() => earlyRequests(svc.earlyIssues, svc.topics.topics, today), [svc.earlyIssues, svc.topics, today, tick]);
  const earlyMine = early.filter((r) => !who || r.people.includes(who));
  const earlyByTab: Record<Tab, EarlyRequest[]> = {
    open: earlyMine.filter((r) => !r.answer),
    planning: earlyMine.filter((r) => r.answer === 'planning'),
    answered: earlyMine.filter((r) => r.answer === 'accepted'),
  };
  const [busy, setBusy] = useState(false);
  const [assignedOpen, setAssignedOpen] = useState(false);
  const all = useMemo(() => (plan.load ? capacityRequests(cfg, plan.load.issues, cur) : []), [cfg, plan.load, cur, tick]);
  const mine = all.filter((r) => !who || r.people.includes(who));
  const byTab: Record<Tab, CapacityRequest[]> = {
    open: mine.filter((r) => !r.answer),
    planning: mine.filter((r) => r.answer === 'planning'),
    answered: mine.filter((r) => r.answer === 'accepted'),
  };
  const list = byTab[tab];
  const people = [...new Set([...all.flatMap((r) => r.people), ...early.flatMap((r) => r.people)])].sort((a, b) => person(a).name.localeCompare(person(b).name));

  const answer = async (r: CapacityRequest, a: RequestAnswer, message: string) => {
    await svc.answerRequest(r, a, message);
    setPicked((p) => {
      const n = new Set(p);
      n.delete(r.issue.key);
      return n;
    });
    setTick((n) => n + 1);
  };
  const send = async (r: CapacityRequest, a: RequestAnswer, message: string) => {
    setAsk(null);
    setBusy(true);
    try {
      await answer(r, a, message);
      toast(`${ANSWER_LABEL[a]}: ${r.issue.title}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const sendEarly = async (r: EarlyRequest, a: RequestAnswer | 'close', message: string) => {
    setAskEarly(null);
    setBusy(true);
    try {
      await svc.answerEarly(r, a, message);
      toast(`${a === 'close' ? 'Closed' : ANSWER_LABEL[a]}: ${r.title}`);
      setTick((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const acceptPicked = async () => {
    const rs = list.filter((r) => picked.has(r.issue.key));
    setBusy(true);
    let done = 0;
    try {
      for (const r of rs) {
        await answer(r, 'accepted', answerText('accepted', r));
        done++;
      }
      toast(`Accepted ${done} request${done === 1 ? '' : 's'}`);
    } catch (e) {
      toast(`Accepted ${done} of ${rs.length}: ${(e as Error).message}`, 'err');
    } finally {
      setBusy(false);
    }
  };
  const groups = [...new Set(list.map((r) => r.issue.epic.increment))];
  const pickable = tab !== 'answered';

  return (
    <div id="requests">
      <div className="topics-head">
        <span className="muted">
          Requests from the request page. Answers go to the request as a label and a comment; the team sees them on the request page and in GitLab.
        </span>
        <div className="seg" role="group" aria-label="Requests">
          {(['open', 'planning', 'answered'] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              className={tab === t ? 'on' : ''}
              aria-pressed={tab === t}
              data-tab={t}
              onClick={() => {
                setTab(t);
                setPicked(new Set());
              }}
            >
              {t === 'open' ? 'To answer' : t === 'planning' ? 'Quarter Planning' : 'Accepted'} <span className="count">{earlyByTab[t].length}</span>
            </button>
          ))}
        </div>
        <select id="req-person" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person">
          <option value="">All people</option>
          {people.map((u) => (
            <option key={u} value={u}>
              {person(u).name}
            </option>
          ))}
        </select>
      </div>
      <Problems plan={plan} />
      <RequestPageBanner />
      {earlyByTab[tab].length > 0 ? (
        <section className="req-group" id="early-requests">
          <h4>From the request page · {earlyByTab[tab].length}</h4>
          {earlyByTab[tab].map((r) => (
            <EarlyRow key={r.iid} r={r} cfg={cfg} all={plan.load?.issues ?? []} busy={busy} onAnswer={(a, anchor) => setAskEarly({ r, a, anchor })} />
          ))}
        </section>
      ) : (
        <div className="empty-inline muted" id="req-empty">
          {tab === 'open' ? 'No request waits for an answer.' : tab === 'planning' ? 'Nothing kept for Quarter Planning.' : 'No accepted requests yet.'}
        </div>
      )}
      <details className="req-assigned" id="req-assigned" open={assignedOpen} onToggle={(e) => setAssignedOpen(e.currentTarget.open)}>
        <summary>
          <b>Assigned to us without a request</b>
          {plan.load ? <span className="count">{list.length}</span> : null}
          <span className="muted small">
            {' '}
            Other teams' issues under their epics with one of us among the assignees. They count on Team load as before; answer them here if needed.
          </span>
        </summary>
        {pickable && list.length > 0 && (
          <div className="req-assigned-acts">
            <button type="button" className="primary sm" id="req-accept-picked" disabled={!picked.size || busy} onClick={acceptPicked}>
              Accept {picked.size || ''} selected
            </button>
          </div>
        )}
      {!plan.load ? (
        !plan.error && (
          <div className="loading-inline">
            <span className="spinner" /> Reading the teams' epics…
          </div>
        )
      ) : !list.length ? (
        <div className="empty-inline muted" id="req-assigned-empty">
          {tab === 'open' ? 'None waits for an answer.' : tab === 'planning' ? 'None kept for Quarter Planning.' : 'None accepted.'}
        </div>
      ) : (
        groups.map((inc) => {
          const rs = list.filter((r) => r.issue.epic.increment === inc);
          return (
            <section key={inc} className="req-group" data-inc={inc}>
              <h4>
                {pickable && (
                  <input
                    type="checkbox"
                    aria-label={`Select every request in ${inc}`}
                    checked={rs.every((r) => picked.has(r.issue.key))}
                    onChange={(e) =>
                      setPicked((p) => {
                        const n = new Set(p);
                        for (const r of rs) e.target.checked ? n.add(r.issue.key) : n.delete(r.issue.key);
                        return n;
                      })
                    }
                  />
                )}
                {incTitle(inc)} · {rs.length}
              </h4>
              {rs.map((r) => (
                <RequestRow
                  key={r.issue.key}
                  r={r}
                  cfg={cfg}
                  all={plan.load!.issues}
                  picked={pickable ? picked.has(r.issue.key) : undefined}
                  onPick={(on) =>
                    setPicked((p) => {
                      const n = new Set(p);
                      on ? n.add(r.issue.key) : n.delete(r.issue.key);
                      return n;
                    })
                  }
                  busy={busy}
                  onAnswer={(a, anchor) => setAsk({ r, a, anchor })}
                />
              ))}
            </section>
          );
        })
      )}
      </details>
      <p className="muted small">
        Teams ask on the request page, which writes an issue in {svc.project.path_with_namespace}. Each answer sets the label{' '}
        <code>arch::accepted</code>, <code>arch::planning</code> or <code>arch::declined</code> on it and posts your message as a comment, so the
        team sees it on the request page and in GitLab; a decline also closes it. For an issue assigned to us without a request,{' '}
        <b>Decline</b> also takes our people off it.
      </p>
      {ask && (
        <Popover anchor={ask.anchor} onClose={() => setAsk(null)} wide>
          <AnswerBox
            title={ask.r.issue.title}
            a={ask.a}
            start={answerText(ask.a, ask.r)}
            hint={
              ask.a === 'declined'
                ? `Say why, after the colon. Posts the comment on ${ask.r.issue.path}#${ask.r.issue.iid}, sets arch::declined and unassigns ${ask.r.people.map((u) => '@' + u).join(', ')}.`
                : `Posts the comment on ${ask.r.issue.path}#${ask.r.issue.iid} and sets arch::${ask.a}.`
            }
            onSend={(m) => send(ask.r, ask.a, m)}
          />
        </Popover>
      )}
      {askEarly && (
        <Popover anchor={askEarly.anchor} onClose={() => setAskEarly(null)} wide>
          <AnswerBox
            title={askEarly.r.title}
            a={askEarly.a}
            start={askEarly.a === 'close' ? 'Closing this request: the team has planned it in GitLab.' : earlyAnswerText(askEarly.a, askEarly.r)}
            hint={
              askEarly.a === 'close'
                ? `Posts the comment and closes #${askEarly.r.iid}.`
                : askEarly.a === 'declined'
                  ? `Say why, after the colon. Posts the comment on #${askEarly.r.iid}, sets arch::declined and closes it.`
                  : `Posts the comment on #${askEarly.r.iid} and sets arch::${askEarly.a}.`
            }
            onSend={(m) => sendEarly(askEarly.r, askEarly.a, m)}
          />
        </Popover>
      )}
    </div>
  );
}

function RequestRow({
  r,
  cfg,
  all,
  picked,
  onPick,
  busy,
  onAnswer,
}: {
  r: CapacityRequest;
  cfg: CapacityConfig;
  all: Parameters<typeof requestImpact>[2];
  picked?: boolean;
  onPick: (on: boolean) => void;
  busy: boolean;
  onAnswer: (a: RequestAnswer, anchor: HTMLElement) => void;
}) {
  const person = usePerson();
  const impact = requestImpact(cfg, r, all);
  const i = r.issue;
  return (
    <div className="req-row" data-key={i.key} data-issue={i.title}>
      {picked !== undefined && <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Select ${i.title}`} />}
      <div className="req-main">
        <div className="req-title">
          <TeamTag team={i.epic.team} />
          <a href={i.webUrl} target="_blank" rel="noreferrer">
            {i.title}
          </a>
          <StatusTag s={i.status} />
        </div>
        <div className="muted small">
          Epic{' '}
          <a href={i.epic.webUrl} target="_blank" rel="noreferrer">
            {i.epic.title}
          </a>{' '}
          · {i.path}#{i.iid} · {i.weight === undefined ? <span className="cap-tag unsized">no weight</span> : `${fmtDays(i.weight)} weight`}
        </div>
      </div>
      <div className="req-people">
        {impact.map((p) => (
          <div key={p.username} className="req-person" title={`${person(p.username).name} in ${i.epic.increment}: ${fmtDays(p.booked)} of ${fmtDays(p.available)} with this request`}>
            <Avatar user={person(p.username)} size={20} />
            <span>{person(p.username).name}</span>
            <span className="muted small">
              {fmtDays(p.days)} · load <Pct pct={p.without} /> → <Pct pct={p.pct} />
            </span>
          </div>
        ))}
      </div>
      <div className="req-actions">
        {r.answer !== 'accepted' && (
          <button type="button" className="ghost sm" data-answer="accepted" disabled={busy} onClick={(e) => onAnswer('accepted', e.currentTarget)}>
            Accept
          </button>
        )}
        {!r.answer && (
          <button type="button" className="ghost sm" data-answer="planning" disabled={busy} onClick={(e) => onAnswer('planning', e.currentTarget)}>
            Quarter Planning
          </button>
        )}
        <button type="button" className="ghost sm danger" data-answer="declined" disabled={busy} onClick={(e) => onAnswer('declined', e.currentTarget)}>
          Decline
        </button>
      </div>
    </div>
  );
}

/** The answer's message, in the compact editor (it goes to GitLab as a comment). A decline needs a reason. */
export function AnswerBox({
  title,
  a,
  start,
  hint,
  onSend,
  verb: verbIn,
  children,
}: {
  title: string;
  a: RequestAnswer | 'close' | 'other';
  start: string;
  hint: string;
  onSend: (message: string) => void;
  /** Button and heading text when `a` is 'other' */
  verb?: string;
  /** Shown above the message (e.g. a choice) */
  children?: React.ReactNode;
}) {
  const [text, setText] = useState(start);
  const editor = useRef<EditorHandle>(null);
  const unknown = useUnknownUsers(mentionsIn(text));
  const { completions, knowledge } = useEditorData('comment', { unknown });
  const ok = a === 'declined' ? text.trim().length > start.trim().length && text.trim() !== start.trim() : !!text.trim();
  // Start typing at the end of the message (a decline's reason goes after the colon).
  useEffect(() => {
    const v = editor.current?.view();
    if (v) v.dispatch({ selection: { anchor: v.state.doc.length } });
  }, []);
  const latest = useRef(() => {});
  latest.current = () => ok && onSend(text);
  const verb = verbIn ?? (a === 'accepted' ? 'Accept' : a === 'planning' ? 'Keep for Quarter Planning' : a === 'close' ? 'Close' : 'Decline');
  return (
    <div className="nudge-box" id="answer-box" data-answer={a}>
      <b style={{ fontSize: 13 }}>
        {verb}: {title}
      </b>
      {children}
      <div className="ed-card composer">
        <FormatTools editor={editor} compact />
        <MarkdownEditor
          ref={editor}
          id="answer-editor"
          initial={start}
          onChange={setText}
          completions={completions}
          knowledge={knowledge}
          placeholder="Message for the team"
          label="Answer in Markdown"
          lineNumbers={false}
          compact
          autoFocus
          hooks={{ submit: () => latest.current(), save: () => latest.current() }}
        />
      </div>
      <span className="muted small">
        {hint} {MOD}+Enter sends.
      </span>
      <button type="button" className={a === 'declined' ? 'primary sm danger' : 'primary sm'} id="answer-send" disabled={!ok} onClick={() => latest.current()}>
        {verb}
      </button>
    </div>
  );
}

/** The request page's address: next to Arch's own page (request.html, v0.25). */
export const requestPageUrl = () => new URL('request.html', location.href.split('#')[0]).href;

/** Where teams ask: the request page's link to share, and a way to file a request for a team. */
function RequestPageBanner() {
  const { toast } = useApp();
  const url = requestPageUrl();
  return (
    <div className="banner inline req-template" id="request-page">
      <span>
        Teams ask for capacity on the request page:{' '}
        <a href={url} target="_blank" rel="noreferrer" id="request-page-link">
          {url.replace(/^https?:\/\//, '')} ↗
        </a>
      </span>
      <span className="req-template-acts">
        <button
          type="button"
          className="ghost sm"
          id="request-page-copy"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            toast('Link copied: share it with the teams');
          }}
        >
          Copy link for teams
        </button>
        <a className="primary sm req-link-btn" href={url} target="_blank" rel="noreferrer" id="request-for-team">
          + Request for a team
        </a>
      </span>
    </div>
  );
}

function EarlyRow({
  r,
  cfg,
  all,
  busy,
  onAnswer,
}: {
  r: EarlyRequest;
  cfg: CapacityConfig;
  all: Parameters<typeof earlyImpact>[2];
  busy: boolean;
  onAnswer: (a: RequestAnswer | 'close', anchor: HTMLElement) => void;
}) {
  const { svc } = useApp();
  const person = usePerson();
  const impact = earlyImpact(cfg, r, all);
  const f = r.form;
  const domains = f.domains.map((d) => svc.topics.topics.find((t) => t.id === d)?.name ?? d);
  // topics.yml says who may ask for each team (v0.25.1): flag a request from anyone else.
  const notRequester = requesterProblem(svc.topics, r.author, f.team);
  const problems = notRequester ? [...f.problems, notRequester] : f.problems;
  return (
    <div className="req-row early" data-early={r.iid} data-issue={r.title}>
      <div className="req-main">
        <div className="req-title">
          {f.team ? <span className="cap-tag team">{f.team}</span> : null}
          <a href={r.webUrl} target="_blank" rel="noreferrer">
            {r.title}
          </a>
          {f.increment && <span className="cap-tag inc">{f.increment}</span>}
          {f.priority && <span className={`cap-tag prio ${f.priority === 'Blocking' ? 'blocking' : ''}`}>{f.priority}</span>}
        </div>
        <div className="muted small">
          #{r.iid} by {person(r.author).name} on {r.created}
          {f.days !== undefined && <> · {fmtDays(f.days)} asked</>}
          {domains.length > 0 && <> · {domains.join(', ')}</>}
          {f.link && <> · {/^https?:\/\//.test(f.link) ? <a href={f.link} target="_blank" rel="noreferrer">link</a> : f.link}</>}
          {f.neededBy && <> · needed by {f.neededBy}</>}
        </div>
        {problems.length > 0 && (
          <div className="req-problems small" title="Ask the team to fix the issue's lines">
            ⚠ {problems.join(' · ')}
          </div>
        )}
      </div>
      <div className="req-people">
        {impact.length ? (
          impact.map((p) => (
            <div key={p.username} className="req-person">
              <Avatar user={person(p.username)} size={20} />
              <span>{person(p.username).name}</span>
              {p.tracked && f.increment ? (
                <span className="muted small" title={`In ${f.increment}, if accepted`}>
                  {fmtDays(p.days)} · load <Pct pct={p.pct} /> → <Pct pct={p.after} />
                </span>
              ) : (
                <span className="muted small">{p.tracked ? 'no quarter' : 'not in topics.yml'}</span>
              )}
            </div>
          ))
        ) : (
          <span className="muted small">Nobody named yet</span>
        )}
      </div>
      <div className="req-actions">
        {r.answer !== 'accepted' && (
          <button type="button" className="ghost sm" data-answer="accepted" disabled={busy} onClick={(e) => onAnswer('accepted', e.currentTarget)}>
            Accept
          </button>
        )}
        {!r.answer && (
          <button type="button" className="ghost sm" data-answer="planning" disabled={busy} onClick={(e) => onAnswer('planning', e.currentTarget)}>
            Quarter Planning
          </button>
        )}
        {r.answer === 'accepted' && (
          <button type="button" className="ghost sm" data-answer="close" disabled={busy} onClick={(e) => onAnswer('close', e.currentTarget)} title="The team has its own issue now">
            Close
          </button>
        )}
        <button type="button" className="ghost sm danger" data-answer="declined" disabled={busy} onClick={(e) => onAnswer('declined', e.currentTarget)}>
          Decline
        </button>
      </div>
    </div>
  );
}
