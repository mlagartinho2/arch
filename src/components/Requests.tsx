/* Capacity planner, step 3 (v0.21): other teams' requests for our capacity, answered on their issues. */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ANSWER_LABEL,
  answerText,
  capacityRequests,
  fmtDays,
  incrementOf,
  incrementWindow,
  requestImpact,
  type CapacityConfig,
  type CapacityRequest,
  type RequestAnswer,
} from '../lib/capacity';
import { MarkdownEditor, type EditorHandle } from '../editor/MarkdownEditor';
import { FormatTools, MOD, Popover } from '../editor/parts';
import { mentionsIn, useEditorData, useUnknownUsers } from './editorData';
import { useApp } from './ctx';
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
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => (plan.load ? capacityRequests(cfg, plan.load.issues, cur) : []), [cfg, plan.load, cur, tick]);
  const mine = all.filter((r) => !who || r.people.includes(who));
  const byTab: Record<Tab, CapacityRequest[]> = {
    open: mine.filter((r) => !r.answer),
    planning: mine.filter((r) => r.answer === 'planning'),
    answered: mine.filter((r) => r.answer === 'accepted'),
  };
  const list = byTab[tab];
  const people = [...new Set(all.flatMap((r) => r.people))].sort((a, b) => person(a).name.localeCompare(person(b).name));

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
          Other teams' issues assigned to one of us, from {cur} on. Answers go to the team's issue as a label and a comment.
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
              {t === 'open' ? 'To answer' : t === 'planning' ? 'Quarter Planning' : 'Accepted'} <span className="count">{byTab[t].length}</span>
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
        {pickable && (
          <button type="button" className="primary sm" id="req-accept-picked" disabled={!picked.size || busy} onClick={acceptPicked}>
            Accept {picked.size || ''} selected
          </button>
        )}
      </div>
      <Problems plan={plan} />
      {!plan.load ? (
        !plan.error && (
          <div className="loading-inline">
            <span className="spinner" /> Reading the teams' epics…
          </div>
        )
      ) : !list.length ? (
        <div className="empty-inline muted" id="req-empty">
          {tab === 'open'
            ? 'No request waits for an answer. A team asks by assigning one of you on an issue under one of its epics.'
            : tab === 'planning'
              ? 'Nothing kept for Quarter Planning.'
              : 'No accepted requests yet.'}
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
      <p className="muted small">
        A request is an open issue under another team's epic with one of the people in topics.yml among its assignees. <b>Accept</b> and{' '}
        <b>Quarter Planning</b> keep the assignment; <b>Decline</b> takes our people off the issue. Each answer sets the label{' '}
        <code>arch::accepted</code>, <code>arch::planning</code> or <code>arch::declined</code> on the issue (one per issue) and posts your message
        as a comment, so the team sees it in GitLab.
      </p>
      {ask && (
        <Popover anchor={ask.anchor} onClose={() => setAsk(null)} wide>
          <AnswerBox r={ask.r} a={ask.a} onSend={(m) => send(ask.r, ask.a, m)} />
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
function AnswerBox({ r, a, onSend }: { r: CapacityRequest; a: RequestAnswer; onSend: (message: string) => void }) {
  const start = answerText(a, r);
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
  const verb = a === 'accepted' ? 'Accept' : a === 'planning' ? 'Keep for Quarter Planning' : 'Decline';
  return (
    <div className="nudge-box" id="answer-box" data-answer={a}>
      <b style={{ fontSize: 13 }}>
        {verb}: {r.issue.title}
      </b>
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
        {a === 'declined'
          ? `Say why, after the colon. Posts the comment on ${r.issue.path}#${r.issue.iid}, sets arch::declined and unassigns ${r.people.map((u) => '@' + u).join(', ')}.`
          : `Posts the comment on ${r.issue.path}#${r.issue.iid} and sets arch::${a}.`}{' '}
        {MOD}+Enter sends.
      </span>
      <button type="button" className={a === 'declined' ? 'primary sm danger' : 'primary sm'} id="answer-send" disabled={!ok} onClick={() => latest.current()}>
        {verb}
      </button>
    </div>
  );
}
