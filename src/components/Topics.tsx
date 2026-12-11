/* Topics: the portfolio, one topic's page, the team × topic matrix, campaigns (new and tracking). */
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GlUser } from '../lib/gitlab';
import { byDue, isAdopted, isOverdue, type Item } from '../lib/model';
import { addDays, daysBetween, humanDue } from '../lib/dates';
import {
  SEVERITIES,
  TOPICS_TEMPLATE,
  campaignView,
  contactFor,
  hasTopic,
  itemTopics,
  linkOf,
  matrixCell,
  owesTopic,
  teamsLate,
  topicOverdue,
  meetingDate,
  myTopics,
  nextRound,
  roundsOf,
  severityOf,
  teamIssueState,
  type CampaignView,
  type CellState,
  type Severity,
  type Team,
  type TeamIssueState,
  type Topic,
} from '../lib/topics';
import {
  STATUS_LABEL,
  TECHS,
  TECH_LABEL,
  checkLabel,
  componentStatus,
  meets,
  parseCheck,
  versionStatus,
  type Component,
  type ComponentScan,
  type Tech,
  type VersionStatus,
} from '../lib/components';
import { mdRender } from '../editor/markdown';
import { MarkdownEditor, type EditorHandle } from '../editor/MarkdownEditor';
import { FormatTools, MarkdownView, Popover, RichEditor, RichSwitch, useEditorPrefs } from '../editor/parts';
import type { RichHandle } from '../editor/rich/RichEditor';
import { mentionsIn, useEditorData, useUnknownUsers } from './editorData';
import { useApp } from './ctx';
import { ItemList } from './ItemRow';
import { Avatar, Empty, Progress, Section, copyText } from './ui';

/* ---------- routing: #/topics, #/topics/<id>, #/topics/<id>/campaign/<iid>, #/topics/<id>/new-campaign, #/matrix ---------- */

export const topicHref = (id: string) => `#/topics/${id}`;
export const campaignHref = (topic: string, iid: number) => `#/topics/${topic}/campaign/${iid}`;

export function useHash() {
  const [h, setH] = useState(location.hash);
  useEffect(() => {
    const f = () => setH(location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return h;
}

const go = (hash: string) => {
  location.hash = hash;
};

/** Standard id → category, from the standards catalog (loaded on demand). */
export function useStdCategories() {
  const { svc, catalog, loadCatalog } = useApp();
  useEffect(() => {
    if (svc.std.configured) loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return useMemo(() => new Map((catalog.catalog?.entries ?? []).map((e) => [e.doc.meta.id, e.doc.meta.category])), [catalog.catalog]);
}

function usePerson() {
  const { userMap } = useApp();
  return (username?: string): GlUser | undefined => (username ? userMap.get(username) ?? { id: 0, username, name: username } : undefined);
}

/** Names of people who aren't in loaded items (e.g. contacts from topics.yml), looked up once per page load. */
const looked = new Map<string, Promise<GlUser | null>>();

function Who({ username, size = 20, suffix }: { username?: string; size?: number; suffix?: ReactNode }) {
  const { svc, userMap } = useApp();
  const person = usePerson();
  const [found, setFound] = useState<GlUser | null>(null);
  useEffect(() => {
    if (!username || userMap.has(username)) return;
    if (!looked.has(username)) looked.set(username, svc.gl.userByUsername(username).catch(() => null));
    let live = true;
    looked.get(username)!.then((u) => live && setFound(u));
    return () => {
      live = false;
    };
  }, [username, userMap, svc]);
  const u = found && found.username === username ? found : person(username);
  if (!u) return <span className="muted">no contact</span>;
  return (
    <span className="who">
      <Avatar user={u} size={size} />
      <span>{u.name}</span>
      {suffix}
    </span>
  );
}

/** A domain's tag; a link to its page, except `plain` (inside a form, where leaving would lose what was typed). */
export function TopicTag({ topic, lead, plain }: { topic: Topic | string; lead?: boolean; plain?: boolean }) {
  const { svc } = useApp();
  const t = typeof topic === 'string' ? svc.topics.topics.find((x) => x.id === topic) : topic;
  const name = t?.name ?? String(topic);
  const className = `topic-tag${lead ? ' lead' : ''}${t?.kind === 'cross-cutting' ? ' cross' : ''}${plain ? ' plain' : ''}`;
  const title = lead ? 'Lead domain' : 'Related domain';
  const body = (
    <>
      {name}
      {lead && <span className="lead-mark"> · lead</span>}
    </>
  );
  return plain ? (
    <span className={className} title={title}>
      {body}
    </span>
  ) : (
    <a className={className} href={topicHref(t?.id ?? String(topic))} title={title}>
      {body}
    </a>
  );
}

export function TopicTags({ labels }: { labels: string[] }) {
  const { lead, related } = itemTopics(labels);
  if (!lead && !related.length) return null;
  return (
    <span className="topic-tags">
      {lead && <TopicTag topic={lead} lead />}
      {related.map((r) => (
        <TopicTag key={r} topic={r} />
      ))}
    </span>
  );
}

const SEV_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
export const SeverityTag = ({ s }: { s?: Severity }) => (s ? <span className={`sev sev-${s}`}>{SEV_LABEL[s]}</span> : null);

const STATE_LABEL: Record<TeamIssueState, string> = { fixed: 'Fixed', 'not-affected': 'Not affected', late: 'Late', open: 'Open' };

/* ---------- the screen: one component per route ---------- */

export function TopicsScreen() {
  const hash = useHash();
  const { svc } = useApp();
  const [path, query = ''] = hash.replace(/^#\/topics\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const topic = parts[0] ? svc.topics.topics.find((t) => t.id === parts[0]) : undefined;
  if (parts[0] && !topic) {
    return (
      <Empty>
        There is no domain "{parts[0]}" in topics.yml. <a href="#/topics">All domains →</a>
      </Empty>
    );
  }
  if (topic && parts[1] === 'new-campaign') return <NewCampaign key={topic.id + query} topic={topic} query={new URLSearchParams(query)} />;
  if (topic && parts[1] === 'campaign' && parts[2]) return <CampaignPage topic={topic} iid={Number(parts[2])} />;
  if (topic) return <TopicPage key={topic.id} topic={topic} />;
  return <Portfolio />;
}

function TopicsSetup() {
  const { svc } = useApp();
  const t = svc.topics;
  return (
    <div className="topics-setup">
      {t.missing ? (
        <p>
          Domains, their SMEs and each team's contacts are read from <code>{svc.settings.topicsFile || 'topics.yml'}</code> in the standards repository
          {svc.settings.standardsProject ? <> (<code>{svc.settings.standardsProject}</code>)</> : ' (set the standards repository in Settings first)'}. It doesn't exist yet.
        </p>
      ) : (
        <p>topics.yml has no usable domains yet.</p>
      )}
      <p className="muted small">Start from this example; teams are GitLab groups, and their projects are the team's components.</p>
      <pre className="yml">{TOPICS_TEMPLATE}</pre>
      <div className="row-acts">
        <button type="button" className="ghost sm" onClick={() => copyText(TOPICS_TEMPLATE)}>
          Copy example
        </button>
        {t.editUrl && (
          <a className="primary sm btn" href={t.editUrl} target="_blank" rel="noreferrer">
            {t.missing ? 'Create it in GitLab ↗' : 'Edit it in GitLab ↗'}
          </a>
        )}
      </div>
    </div>
  );
}

function Problems() {
  const { svc } = useApp();
  if (!svc.topics.problems.length) return null;
  return (
    <div className="banner warn" id="topics-problems">
      <div>
        <b>topics.yml:</b> {svc.topics.problems.join(' · ')}
        {svc.topics.editUrl && (
          <>
            {' '}
            <a href={svc.topics.editUrl} target="_blank" rel="noreferrer">
              Edit ↗
            </a>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- portfolio ---------- */

interface TopicStats {
  topic: Topic;
  overdue: number;
  next?: string;
  last?: Item;
  campaigns: CampaignView[];
  standards: { total: number; adoptedPct?: number };
  teamsLate: number;
}

function useTopicStats(): TopicStats[] {
  const { svc, items, today, catalog } = useApp();
  const cats = useStdCategories();
  return useMemo(() => {
    const teams = svc.topics.teams;
    return svc.topics.topics.map((topic) => {
      const rounds = roundsOf(items, topic);
      const campaigns = items.filter((i) => i.kind === 'campaign' && i.open && itemTopics(i.labels).lead === topic.id).map((c) => campaignView(c, items, today));
      const entries = (catalog.catalog?.entries ?? []).filter((e) => topic.categories.includes(e.doc.meta.category) && e.doc.meta.status === 'active');
      let adopted = 0;
      for (const e of entries) {
        adopted += items.filter((i) => i.adoption?.std === e.doc.meta.id && i.adoption.version === e.doc.meta.version && isAdopted(i)).length;
      }
      const possible = entries.length * teams.length;
      return {
        topic,
        overdue: topicOverdue(items, topic, cats, today),
        next: nextRound(topic, rounds, today),
        last: rounds[0],
        campaigns,
        standards: { total: entries.length, adoptedPct: possible ? Math.round((adopted / possible) * 100) : undefined },
        teamsLate: teams.filter((t) => matrixCell(items, t, topic, cats, today).state === 'late').length,
      };
    });
  }, [svc.topics, items, today, catalog.catalog, cats]);
}

function Portfolio() {
  const { svc, me, items, today } = useApp();
  const stats = useTopicStats();
  const mine = myTopics(svc.topics, me);
  const [filter, setFilter] = useState<'mine' | 'all'>(() => (mine.length ? 'mine' : 'all'));
  const cats = useStdCategories();
  if (!svc.topics.topics.length) {
    return (
      <>
        <Problems />
        <TopicsSetup />
      </>
    );
  }
  const shown = stats.filter((s) => filter === 'all' || mine.includes(s.topic));
  const decentral = shown.filter((s) => s.topic.kind === 'decentral');
  const cross = shown.filter((s) => s.topic.kind === 'cross-cutting');
  const nLate = teamsLate(items, svc.topics, cats, today);
  const nTopics = svc.topics.topics.length;
  const nCross = svc.topics.topics.filter((t) => t.kind === 'cross-cutting').length;
  return (
    <div id="portfolio">
      <Problems />
      <div className="topics-head">
        <span className="muted">
          {nTopics - nCross} decentral · {nCross} cross-cutting · {svc.topics.teams.length} teams
        </span>
        <div className="seg" role="group" aria-label="Show">
          <button type="button" className={filter === 'all' ? 'on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')} data-filter="all">
            All domains
          </button>
          <button type="button" className={filter === 'mine' ? 'on' : ''} aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')} data-filter="mine">
            My domains
          </button>
        </div>
      </div>
      <div className="stats">
        <div className={`stat ${stats.some((s) => s.overdue) ? 'stat-alert' : ''}`}>
          <b>{new Set(items.filter((i) => i.open && i.kind !== 'campaign' && isOverdue(i, today) && svc.topics.topics.some((t) => hasTopic(i, t.id) || owesTopic(i, t, cats))).map((i) => i.iid)).size}</b>
          <span>overdue across domains</span>
        </div>
        <div className="stat">
          <b>{stats.filter((s) => s.next && s.next <= addDays(today, 7)).length}</b>
          <span>rounds in the next 7 days</span>
        </div>
        <div className="stat">
          <b>{items.filter((i) => i.kind === 'campaign' && i.open).length}</b>
          <span>open campaigns</span>
        </div>
        <a className="stat" href="#/matrix">
          <b>
            {nLate} <small>of {svc.topics.teams.length}</small>
          </b>
          <span>teams late on something</span>
        </a>
      </div>
      {filter === 'mine' && !mine.length && <Empty>You're not the SME or deputy of any domain. Show all domains to see the others.</Empty>}
      {decentral.length > 0 && (
        <Section title="Decentral domains" count={decentral.length}>
          <div className="topic-grid">
            {decentral.map((s) => (
              <TopicCard key={s.topic.id} s={s} mine={mine.includes(s.topic)} />
            ))}
          </div>
        </Section>
      )}
      {cross.length > 0 && (
        <Section title="Cross-cutting domains" count={cross.length}>
          <div className="topic-grid">
            {cross.map((s) => (
              <TopicCard key={s.topic.id} s={s} mine={mine.includes(s.topic)} />
            ))}
          </div>
        </Section>
      )}
      <p className="muted small">
        Topics, SMEs and team contacts live in topics.yml; changes go through a merge request.{' '}
        {svc.topics.editUrl && (
          <a href={svc.topics.editUrl} target="_blank" rel="noreferrer">
            Edit topics.yml ↗
          </a>
        )}
      </p>
    </div>
  );
}

function TopicCard({ s, mine }: { s: TopicStats; mine: boolean }) {
  const { today } = useApp();
  const t = s.topic;
  const deadline = s.campaigns.map((c) => c.campaign.due).filter(Boolean).sort()[0];
  return (
    <a className={`topic-card${t.kind === 'cross-cutting' ? ' cross' : ''}`} href={topicHref(t.id)} data-topic={t.id}>
      <header>
        <b>{t.name}</b>
        {mine && <span className="mine-tag">Mine</span>}
        {t.kind === 'cross-cutting' && <span className="cross-tag">Cross-cutting</span>}
      </header>
      <Who username={t.sme} suffix={<span className="muted"> · SME</span>} />
      <dl>
        {t.kind === 'decentral' ? (
          <>
            <div>
              <dt>Next round</dt>
              <dd>{s.next ? humanDue(s.next, today) : t.round ? '—' : 'no rounds'}</dd>
            </div>
            <div>
              <dt>Overdue</dt>
              <dd className={s.overdue ? 'late' : ''}>{s.overdue}</dd>
            </div>
            <div>
              <dt>Initiatives</dt>
              <dd>{s.campaigns.length}</dd>
            </div>
          </>
        ) : (
          <>
            <div>
              <dt>Campaigns</dt>
              <dd>{s.campaigns.length} open</dd>
            </div>
            <div>
              <dt>Teams late</dt>
              <dd className={s.teamsLate ? 'late' : ''}>{s.teamsLate}</dd>
            </div>
            <div>
              <dt>Next deadline</dt>
              <dd>{deadline ? humanDue(deadline, today) : '—'}</dd>
            </div>
          </>
        )}
      </dl>
      <footer className="muted small">
        {t.kind === 'cross-cutting' && s.campaigns[0]
          ? `${s.campaigns[0].campaign.title} · ${s.campaigns[0].fixed} of ${s.campaigns[0].affected} teams fixed`
          : [
              s.standards.adoptedPct !== undefined ? `Standards adopted by teams ${s.standards.adoptedPct}%` : '',
              s.last ? `last round ${daysAgo(meetingDate(s.last), today)}` : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Nothing yet'}
      </footer>
    </a>
  );
}

/* ---------- one topic ---------- */

function TopicPage({ topic }: { topic: Topic }) {
  const { svc, items, today, prepare, standards, catalog, openFull, openItem, userMap } = useApp();
  const cats = useStdCategories();
  const teams = svc.topics.teams;
  const deputy = topic.deputy ? userMap.get(topic.deputy)?.name ?? `@${topic.deputy}` : '';
  const rounds = roundsOf(items, topic);
  const next = nextRound(topic, rounds, today);
  const backlog = items.filter((i) => i.open && hasTopic(i, topic.id) && (i.kind === 'action' || i.kind === 'adoption') && !i.campaign).sort(byDue);
  const campaigns = items
    .filter((i) => i.kind === 'campaign' && itemTopics(i.labels).lead === topic.id)
    .sort((a, b) => Number(b.open) - Number(a.open) || (a.due ?? '').localeCompare(b.due ?? ''))
    .map((c) => campaignView(c, items, today));
  const related = items.filter((i) => i.kind === 'campaign' && i.open && itemTopics(i.labels).related.includes(topic.id)).map((c) => campaignView(c, items, today));
  const decisions = items
    .filter((i) => i.kind === 'decision' && hasTopic(i, topic.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 8);
  const entries = (catalog.catalog?.entries ?? []).filter((e) => topic.categories.includes(e.doc.meta.category));
  const contacts = teams.filter((t) => t.contacts[topic.id]);
  const word = topic.kind === 'cross-cutting' ? 'Campaign' : 'Initiative';
  const attendees = [...new Set([topic.sme, topic.deputy, ...contacts.map((t) => t.contacts[topic.id])].filter(Boolean) as string[])];

  return (
    <div id="topic-page" data-topic={topic.id}>
      <div className="crumbs">
        <a href="#/topics">Domains</a> › {topic.name}
      </div>
      <header className="topic-hero">
        <div>
          <h2>
            {topic.name} <span className={topic.kind === 'cross-cutting' ? 'cross-tag' : 'dec-tag'}>{topic.kind === 'cross-cutting' ? 'Cross-cutting' : 'Decentral'}</span>
          </h2>
          <div className="muted">
            <Who username={topic.sme} suffix={<span> · SME</span>} />
            {deputy && <> · deputy {deputy}</>} · contacts in {contacts.length} of {teams.length} teams
          </div>
          {topic.description && <p>{topic.description}</p>}
        </div>
        <div className="row-acts">
          <a className="primary sm btn" id="new-campaign" href={`${topicHref(topic.id)}/new-campaign`}>
            + {word}
          </a>
          {topic.categories.length > 0 && svc.std.configured && (
            <button type="button" className="ghost sm" onClick={() => standards()}>
              Standards
            </button>
          )}
          {topic.round && (
            <button type="button" className="ghost sm" id="prepare-round" onClick={() => prepare({ title: topic.round, attendees })}>
              Prepare {topic.round} →
            </button>
          )}
        </div>
      </header>

      {topic.baseline && <ComponentsPanel topic={topic} />}
      <div className="topic-cols">
        <div>
          {topic.round && (
            <Section title="Round" actions={<span className="muted small">{topic.every ? `every ${topic.every} days` : ''}{rounds.length ? ` · ${rounds.length} held` : ''}</span>}>
              <div className="tcard round-card">
                <div>
                  <b>{topic.round}</b> · next {next ? <b>{humanDue(next, today)}</b> : <span className="muted">not planned</span>}
                </div>
                {rounds[0] ? (
                  <div className="muted small">
                    Last:{' '}
                    <a href="#" onClick={(e) => (e.preventDefault(), openFull(rounds[0].iid))}>
                      {rounds[0].title}
                    </a>{' '}
                    · {plural(items.filter((i) => i.meetingIid === rounds[0].iid && i.open).length, 'item')} from it still open
                  </div>
                ) : (
                  <div className="muted small">No round yet: meetings titled "{topic.round} (…)" count as rounds.</div>
                )}
              </div>
            </Section>
          )}
          <Section title="Backlog" count={backlog.length} actions={<span className="muted small">open items where {topic.name} leads or is related</span>}>
            <ItemList items={backlog} empty="Nothing open with this domain." />
          </Section>
          <Section title={topic.kind === 'cross-cutting' ? 'Campaigns' : 'Initiatives'} count={campaigns.filter((c) => c.campaign.open).length} actions={<span className="muted small">one issue per team</span>}>
            {campaigns.length ? (
              <div className="campaign-list">
                {campaigns.map((c) => (
                  <CampaignRow key={c.campaign.iid} c={c} topic={topic} />
                ))}
              </div>
            ) : (
              <div className="empty small">None yet. {word}s give every team its own issue and track them together.</div>
            )}
          </Section>
          {related.length > 0 && (
            <Section title="Where this domain is related" count={related.length}>
              <div className="campaign-list">
                {related.map((c) => (
                  <CampaignRow key={c.campaign.iid} c={c} topic={svc.topics.topics.find((t) => t.id === itemTopics(c.campaign.labels).lead) ?? topic} />
                ))}
              </div>
            </Section>
          )}
          {decisions.length > 0 && (
            <Section title="Decisions" count={decisions.length}>
              <ItemList items={decisions} />
            </Section>
          )}
        </div>
        <div>
          {topic.categories.length > 0 && (
            <Section title="Standards" count={entries.length}>
              {catalog.loading && !catalog.catalog ? (
                <div className="muted small">Loading…</div>
              ) : entries.length ? (
                <div className="std-mini">
                  {entries.map((e) => {
                    const adopted = new Set(items.filter((i) => i.adoption?.std === e.doc.meta.id && i.adoption.version === e.doc.meta.version && isAdopted(i)).map((i) => i.adoption!.team)).size;
                    return (
                      <button type="button" key={e.doc.meta.id} className="std-mini-row" onClick={() => standards({ open: e.doc.meta.id })}>
                        <span className="ver">v{e.doc.meta.version}</span>
                        <span className="grow">{e.doc.meta.title}</span>
                        <Progress done={adopted} total={teams.length} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="empty small">No standards in {topic.categories.join(', ')} yet.</div>
              )}
            </Section>
          )}
          <Section title="Teams" count={teams.length} actions={<a href="#/matrix" className="small">Matrix →</a>}>
            <div className="team-list">
              {teams.map((t) => {
                const cell = matrixCell(items, t, topic, cats, today);
                return (
                  <div className="team-row" key={t.name} data-team={t.name}>
                    <b>{t.name}</b>
                    <Who username={t.contacts[topic.id]} size={18} />
                    <CellBadge state={cell.state} n={cell.items.length} late={cell.late} onClick={cell.items.length ? () => openItem(cell.items[0], cell.items.map((i) => i.iid)) : undefined} />
                  </div>
                );
              })}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function CampaignRow({ c, topic }: { c: CampaignView; topic: Topic }) {
  const { today } = useApp();
  const it = c.campaign;
  return (
    <a className={`campaign-row${it.open ? '' : ' closed'}`} href={campaignHref(topic.id, it.iid)} data-iid={it.iid}>
      <span className="grow">
        <SeverityTag s={severityOf(it)} /> <b>{it.title}</b>
        <span className="muted small"> · #{it.iid}{it.due && it.open ? ` · deadline ${humanDue(it.due, today)}` : ''}{it.open ? '' : ' · closed'}</span>
      </span>
      {c.late > 0 && <span className="late small">{c.late} late</span>}
      <Progress done={c.fixed} total={c.affected} />
    </a>
  );
}

function CellBadge({ state, n, late, onClick }: { state: CellState; n: number; late: number; onClick?: () => void }) {
  const body =
    state === 'none' ? <span className="muted">—</span> : state === 'clear' ? <span className="ok">✓</span> : state === 'late' ? <span>{late} late</span> : <span>{n}</span>;
  const title = state === 'none' ? "Doesn't concern the team" : state === 'clear' ? 'Nothing open' : state === 'late' ? `${n} open, ${late} past the deadline` : `${n} open, on time`;
  return onClick ? (
    <button type="button" className={`cell cell-${state}`} title={title} onClick={onClick}>
      {body}
    </button>
  ) : (
    <span className={`cell cell-${state}`} title={title}>
      {body}
    </span>
  );
}

/* ---------- team × topic matrix ---------- */

export function MatrixView() {
  const { svc, items, today, run, reload, openItem, toast } = useApp();
  const cats = useStdCategories();
  const [mode, setMode] = useState<'status' | 'contacts'>('status');
  const [sel, setSel] = useState<{ team: string; topic: string } | null>(null);
  const person = usePerson();
  const topics = [...svc.topics.topics].sort((a, b) => Number(a.kind === 'cross-cutting') - Number(b.kind === 'cross-cutting'));
  const teams = svc.topics.teams;
  if (!topics.length || !teams.length) {
    return (
      <>
        <Problems />
        {!topics.length ? <TopicsSetup /> : <Empty>topics.yml lists no teams yet.</Empty>}
      </>
    );
  }
  const cell = (t: Team, tp: Topic) => matrixCell(items, t, tp, cats, today);
  const copy = () => {
    const head = `| Team | ${topics.map((t) => t.name).join(' | ')} |`;
    const sep = `|---|${topics.map(() => '---').join('|')}|`;
    const rows = teams.map((t) => {
      const cells = topics.map((tp) => {
        if (mode === 'contacts') return t.contacts[tp.id] ? `@${t.contacts[tp.id]}` : '—';
        const c = cell(t, tp);
        return c.state === 'none' ? '—' : c.state === 'clear' ? '✓' : c.state === 'late' ? `${c.items.length} (${c.late} late)` : String(c.items.length);
      });
      return `| ${t.name} | ${cells.join(' | ')} |`;
    });
    copyText([head, sep, ...rows].join('\n')).then((ok) => toast(ok ? 'Copied as a Markdown table' : "Couldn't copy", ok ? 'ok' : 'err'));
  };
  const selTeam = sel && teams.find((t) => t.name === sel.team);
  const selTopic = sel && topics.find((t) => t.id === sel.topic);
  const detail = selTeam && selTopic ? cell(selTeam, selTopic) : null;
  const contact = selTeam && selTopic ? selTeam.contacts[selTopic.id] : undefined;

  return (
    <div id="matrix">
      <Problems />
      <div className="topics-head">
        <span className="muted">What each team still owes each domain: standards to adopt, initiatives and campaigns.</span>
        <div className="seg" role="group" aria-label="Show">
          <button type="button" className={mode === 'status' ? 'on' : ''} aria-pressed={mode === 'status'} onClick={() => setMode('status')}>
            Status
          </button>
          <button type="button" className={mode === 'contacts' ? 'on' : ''} aria-pressed={mode === 'contacts'} onClick={() => setMode('contacts')}>
            Contacts
          </button>
        </div>
        <button type="button" className="ghost sm" onClick={copy}>
          Copy as table
        </button>
      </div>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th>Team</th>
              {topics.map((t) => (
                <th key={t.id} className={t.kind === 'cross-cutting' ? 'cross' : ''}>
                  <a href={topicHref(t.id)}>{t.name}</a>
                  <div className="muted small">{person(t.sme)?.name ?? ''}</div>
                </th>
              ))}
              <th>Late</th>
            </tr>
          </thead>
          <tbody>
            {teams.map((t) => {
              const lateTotal = topics.reduce((n, tp) => n + cell(t, tp).late, 0);
              return (
                <tr key={t.name} data-team={t.name}>
                  <th>
                    {t.name}
                    {t.group && <div className="muted small">{t.group}</div>}
                  </th>
                  {topics.map((tp) => {
                    const c = cell(t, tp);
                    const on = sel?.team === t.name && sel.topic === tp.id;
                    return (
                      <td key={tp.id} className={on ? 'sel' : ''} data-topic={tp.id}>
                        {mode === 'contacts' ? (
                          <span className="small">{t.contacts[tp.id] ? person(t.contacts[tp.id])?.name : <span className="muted">—</span>}</span>
                        ) : (
                          <CellBadge state={c.state} n={c.items.length} late={c.late} onClick={() => setSel(on ? null : { team: t.name, topic: tp.id })} />
                        )}
                      </td>
                    );
                  })}
                  <td className={lateTotal ? 'late' : 'muted'}>{lateTotal || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="legend muted small">
        <span className="cell cell-clear">✓</span> nothing open <span className="cell cell-open">2</span> open, on time <span className="cell cell-late">1 late</span> past its deadline{' '}
        <span className="cell cell-none">—</span> the domain doesn't concern the team
      </div>
      {detail && selTeam && selTopic && (
        <div className="tcard cell-detail" id="cell-detail">
          <header>
            <b>
              {selTeam.name} × {selTopic.name}
            </b>
            <span className="muted"> · contact {contact ? person(contact)?.name : 'none'}</span>
            <span className="grow" />
            <a href={topicHref(selTopic.id)} className="small">
              Open topic →
            </a>
          </header>
          {detail.items.length ? (
            <div className="list">
              {detail.items.sort(byDue).map((i) => (
                <button type="button" key={i.iid} className="row" data-iid={i.iid} onClick={() => openItem(i, detail.items.map((x) => x.iid))}>
                  <span className={isOverdue(i, today) ? 'late small' : 'muted small'}>{isOverdue(i, today) ? 'Late' : 'Open'}</span>
                  <span className="grow">
                    {i.title} <span className="muted small">· {i.adoption ? 'adoption' : i.campaign ? 'campaign' : 'action'} · #{i.iid}</span>
                  </span>
                  <span className="muted small">{i.due ? humanDue(i.due, today) : ''}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty small">{detail.state === 'none' ? "This domain doesn't concern the team (no contact)." : 'Nothing open.'}</div>
          )}
          {detail.late > 0 && (
            <div className="row-acts">
              <button
                type="button"
                className="primary sm"
                id="nudge-cell"
                onClick={async () => {
                  const late = detail.items.filter((i) => isOverdue(i, today));
                  await run(`Reminded ${late.length === 1 ? `@${late[0].assignee?.username ?? 'the team'}` : `${late.length} issues`}`, () =>
                    Promise.all(late.map((i) => svc.remind(i, `Friendly reminder: this was due ${humanDue(i.due!, today)}. What's the status?`))),
                  );
                  await reload();
                }}
              >
                Remind about {detail.late} late
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- one campaign ---------- */

function CampaignPage({ topic, iid }: { topic: Topic; iid: number }) {
  const { svc, items, today, run, reload, openItem, openFull } = useApp();
  const it = items.find((i) => i.iid === iid && i.kind === 'campaign');
  const [answer, setAnswer] = useState<{ el: HTMLElement; issue: Item; kind: 'fixed' | 'not-affected' } | null>(null);
  const [text, setText] = useState('');
  if (!it) {
    return (
      <Empty>
        #{iid} is not a campaign. <a href={topicHref(topic.id)}>Back to {topic.name} →</a>
      </Empty>
    );
  }
  const c = campaignView(it, items, today);
  const t = itemTopics(it.labels);
  const link = linkOf(it);
  const late = c.issues.filter((i) => teamIssueState(i, today) === 'late');
  const shared = it.description.split('\n### Teams')[0];
  const order = c.issues.map((i) => i.iid);

  return (
    <div id="campaign-page" data-iid={it.iid}>
      <div className="crumbs">
        <a href="#/topics">Domains</a> › <a href={topicHref(topic.id)}>{topic.name}</a> › {topic.kind === 'cross-cutting' ? 'Campaigns' : 'Initiatives'}
      </div>
      <header className="topic-hero">
        <div>
          <h2>
            <SeverityTag s={severityOf(it)} /> {it.title}
          </h2>
          <div className="camp-props">
            <span>
              <b>Deadline</b> {it.due ? humanDue(it.due, today) : '—'}
            </span>
            <span>
              <b>Domains</b> <TopicTags labels={it.labels} />
            </span>
            <span>
              <b>Lead</b> <Who username={it.assignee?.username} size={18} />
            </span>
            {link && (
              <span>
                <b>Reference</b>{' '}
                <a href={link} target="_blank" rel="noreferrer">
                  {link.replace(/^https?:\/\//, '').slice(0, 48)} ↗
                </a>
              </span>
            )}
            <a href="#" onClick={(e) => (e.preventDefault(), openFull(it.iid))} className="small">
              #{it.iid} full screen
            </a>
          </div>
        </div>
        <div className="row-acts">
          {late.length > 0 && (
            <button
              type="button"
              className="primary sm"
              id="nudge-late"
              onClick={async () => {
                await run(`Reminded ${late.length} late team${late.length === 1 ? '' : 's'}`, () =>
                  Promise.all(late.map((i) => svc.remind(i, `Reminder: "${it.title}" was due ${humanDue(i.due!, today)}. Please update this issue, or say if you're not affected.`))),
                );
                await reload();
              }}
            >
              Remind late teams ({late.length})
            </button>
          )}
        </div>
      </header>
      <div className="camp-summary" id="camp-summary">
        <Progress done={c.fixed} total={c.affected} />
        <span>
          <b>{c.fixed}</b> of {c.affected} teams fixed
        </span>
        {c.late > 0 && <span className="late">{c.late} late</span>}
        {c.notAffected > 0 && <span className="muted">{c.notAffected} not affected</span>}
        {t.lead !== topic.id && t.lead && <span className="muted">· lead domain: {svc.topics.topics.find((x) => x.id === t.lead)?.name}</span>}
      </div>
      {it.check && <CampaignComponents campaign={it} issues={c.issues} />}
      <table className="camp-table">
        <thead>
          <tr>
            <th>Team</th>
            <th>Responsible</th>
            <th>Issue</th>
            <th>Status</th>
            <th>Due</th>
            <th>Last update</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {c.issues.map((i) => {
            const st = teamIssueState(i, today);
            return (
              <tr key={i.iid} data-team={i.campaign!.team} data-state={st}>
                <td>
                  <b>{i.campaign!.team}</b>
                </td>
                <td>
                  <Who username={i.assignee?.username} size={18} />
                </td>
                <td>
                  <button type="button" className="link" onClick={() => openItem(i, order)}>
                    #{i.iid}
                  </button>
                </td>
                <td>
                  <span className={`st st-${st}`}>{STATE_LABEL[st]}</span>
                </td>
                <td className={st === 'late' ? 'late' : 'muted'}>{!i.open ? (i.closedAt ? `closed ${daysAgo(i.closedAt, today)}` : 'closed') : i.due ? humanDue(i.due, today) : '—'}</td>
                <td className="muted small">{daysAgo(i.updatedAt, today)}</td>
                <td>
                  <div className="row-acts">
                  {i.open ? (
                    <>
                      <button type="button" className="ghost xs" data-act="fixed" onClick={(e) => (setText(''), setAnswer({ el: e.currentTarget, issue: i, kind: 'fixed' }))}>
                        ✓ Fixed
                      </button>
                      <button type="button" className="ghost xs" data-act="not-affected" onClick={(e) => (setText(''), setAnswer({ el: e.currentTarget, issue: i, kind: 'not-affected' }))}>
                        Not affected
                      </button>
                    </>
                  ) : (
                    <button type="button" className="ghost xs" data-act="reopen" onClick={() => run('Reopened', () => svc.reopen(i)).then(reload)}>
                      Reopen
                    </button>
                  )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {c.issues.length === 0 && <div className="empty small">No team issues found for this campaign.</div>}
      {answer && (
        <Popover anchor={answer.el} onClose={() => setAnswer(null)}>
          <form
            className="answer-box"
            onSubmit={async (e) => {
              e.preventDefault();
              const a = answer;
              setAnswer(null);
              await run(a.kind === 'fixed' ? `${a.issue.campaign!.team}: fixed` : `${a.issue.campaign!.team}: not affected`, () =>
                a.kind === 'fixed' ? svc.markFixed(a.issue, text.trim()) : svc.markNotAffected(a.issue, text.trim()),
              );
              await reload();
            }}
          >
            <label>
              {answer.kind === 'fixed' ? 'Note (optional), e.g. the merge request' : "Why it doesn't concern the team"}
              <input autoFocus id="answer-text" value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <button type="submit" className="primary sm" id="answer-save" disabled={answer.kind === 'not-affected' && !text.trim()}>
              {answer.kind === 'fixed' ? 'Mark fixed' : 'Mark not affected'}
            </button>
          </form>
        </Popover>
      )}
      <Section title="What every team was asked">
        <div className="tcard">
          <MarkdownView className="compact" html={mdRender(shared.replace(/^\*\*Reference:\*\*.*\n+/, '')).html} />
        </div>
      </Section>
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function daysAgo(iso: string, today: string) {
  const n = daysBetween(iso.slice(0, 10), today);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
}

/* ---------- new campaign ---------- */

function NewCampaign({ topic, query }: { topic: Topic; query: URLSearchParams }) {
  const { svc, today, me, run, reload, toast } = useApp();
  const all = svc.topics.topics;
  const word = topic.kind === 'cross-cutting' ? 'campaign' : 'initiative';
  // From the version grid: the target and the chosen components (project paths).
  const check = parseCheck(query.get('check') ?? undefined);
  const picked = check ? (query.get('components') ?? '').split(',').filter(Boolean) : [];
  const scanned = new Map((svc.components?.components ?? []).map((c) => [c.path, c]));
  const teamOf = (path: string) => scanned.get(path)?.team ?? svc.topics.teams.find((t) => t.group && path.startsWith(`${t.group}/`))?.name;
  const [title, setTitle] = useState(check ? `Move to ${checkLabel(check)}` : '');
  const [severity, setSeverity] = useState<Severity | ''>(topic.kind === 'cross-cutting' && !check ? 'high' : '');
  const [due, setDue] = useState(addDays(today, 14));
  const [link, setLink] = useState('');
  const [related, setRelated] = useState<string[]>([]);
  const [lead, setLead] = useState(topic.sme ?? me);
  const [text, setText] = useState(
    check
      ? `## Why\n\n\n\n## What to do\n\n- [ ] Update the build to ${checkLabel(check)}\n- [ ] Deploy to production\n`
      : '## Why\n\n\n\n## What to do\n\n- [ ] \n',
  );
  const [progress, setProgress] = useState('');
  const editor = useRef<EditorHandle>(null);
  const richEditor = useRef<RichHandle>(null);
  const rich = useEditorPrefs().rich;
  const unknown = useUnknownUsers([...mentionsIn(text), lead.replace(/^@/, '')].filter(Boolean));
  const { completions, knowledge, richData } = useEditorData('description', { unknown });
  // Back in Markdown: the Markdown editor takes the text the rich text editor wrote.
  useEffect(() => {
    if (rich) return;
    const v = editor.current?.view();
    if (v && v.state.doc.toString() !== text) editor.current?.setText(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rich]);
  const [rows, setRows] = useState(() =>
    svc.topics.teams
      .map((team) => {
        const contact = contactFor(team, topic.id, []);
        const components = picked.filter((p) => teamOf(p) === team.name);
        return { team, contact: contact ?? '', on: check ? components.length > 0 : Boolean(contact), components };
      })
      .filter((r) => !check || r.components.length),
  );
  // A related topic can give a team without a contact for the lead topic its contact.
  useEffect(() => {
    setRows((rs) => rs.map((r) => (r.contact ? r : { ...r, contact: contactFor(r.team, topic.id, related) ?? '' })));
  }, [related, topic.id]);

  const chosen = rows.filter((r) => r.on);
  const missing = chosen.filter((r) => !r.contact.trim());
  const leadUnknown = lead && unknown.has(lead.toLowerCase());
  const problems = [
    !title.trim() && 'a title',
    !due && 'a deadline',
    !chosen.length && 'at least one team',
    leadUnknown && `a lead who is a GitLab user (@${lead} isn't)`,
  ].filter(Boolean) as string[];

  const create = async () => {
    if (problems.length || progress) return;
    const res = await run('', () =>
      svc.createCampaign(
        {
          title: title.trim(),
          severity: severity || undefined,
          due,
          link: link.trim() || undefined,
          topics: { lead: topic.id, related },
          leadPerson: lead.replace(/^@/, ''),
          text,
          teams: chosen.map((r) => ({ team: r.team, contact: r.contact.replace(/^@/, '').trim() || undefined, components: check ? r.components : undefined })),
          check,
        },
        setProgress,
      ),
    );
    setProgress('');
    if (!res) return;
    toast(
      `${word[0].toUpperCase()}${word.slice(1)} created with ${res.issues.length} team issue${res.issues.length === 1 ? '' : 's'}` +
        (res.closed ? `; ${res.closed} already meet${res.closed === 1 ? 's' : ''} the target and ${res.closed === 1 ? 'was' : 'were'} closed` : ''),
    );
    if (res.errors.length) toast(res.errors.join('; '), 'err');
    await reload();
    go(campaignHref(topic.id, res.campaign.iid));
  };
  // The editors' save shortcut always runs the latest create (it sees the current text and teams).
  const latest = useRef({ create });
  latest.current = { create };

  return (
    <div id="new-campaign-page">
      <div className="crumbs">
        <a href="#/topics">Domains</a> › <a href={topicHref(topic.id)}>{topic.name}</a> › New {word}
      </div>
      <div className="camp-form">
        <div className="camp-main">
          <label className="fld">
            Title
            <input id="camp-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={topic.kind === 'cross-cutting' ? 'e.g. Replace end-of-life Node 18 base images' : 'e.g. Migrate services to Java 21'} autoFocus />
          </label>
          <div className="fld-row">
            <div className="fld">
              Severity
              <div className="seg" role="group" aria-label="Severity">
                {(['', ...SEVERITIES] as const).map((s) => (
                  <button type="button" key={s || 'none'} className={severity === s ? 'on' : ''} aria-pressed={severity === s} onClick={() => setSeverity(s)}>
                    {s ? SEV_LABEL[s] : 'None'}
                  </button>
                ))}
              </div>
            </div>
            <label className="fld">
              Deadline
              <span className="due-pick">
                <input type="date" id="camp-due" value={due} onChange={(e) => setDue(e.target.value)} />
                {[7, 14, 28].map((d) => (
                  <button type="button" key={d} className="ghost xs" onClick={() => setDue(addDays(today, d))}>
                    +{d / 7}w
                  </button>
                ))}
              </span>
            </label>
          </div>
          <label className="fld">
            Reference link <span className="muted small">(advisory, ADR, announcement…)</span>
            <input id="camp-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
          </label>
          <div className="fld">
            Domains
            <span className="topic-pick">
              <TopicTag topic={topic} lead plain />
              {all
                .filter((t) => t.id !== topic.id)
                .map((t) => (
                  <label key={t.id} className={`chip${related.includes(t.id) ? ' on' : ''}`}>
                    <input type="checkbox" checked={related.includes(t.id)} onChange={() => setRelated((r) => (r.includes(t.id) ? r.filter((x) => x !== t.id) : [...r, t.id]))} />
                    {t.name}
                  </label>
                ))}
            </span>
          </div>
          <label className="fld">
            Lead person
            <span className="lead-pick">
              <input id="camp-lead" list="users" value={lead} onChange={(e) => setLead(e.target.value)} className={leadUnknown ? 'err' : ''} />
              {lead.trim() && !leadUnknown && <Who username={lead.trim().replace(/^@/, '')} />}
            </span>
          </label>
          {check && (
            <div className="tcard check-card" id="camp-check">
              <b>Checked against the code: {checkLabel(check)}</b>
              <span className="muted small">
                {picked.length} component{picked.length === 1 ? '' : 's'} in {rows.length} team{rows.length === 1 ? '' : 's'}. Arch reads each one's build file and closes a team's issue when all its components are there, and reopens it while one isn't.
              </span>
            </div>
          )}
          <div className="fld">
            Description <span className="muted small">copied into every team's issue, with the team's own components added</span>
            <div className="ed-card composer camp-editor">
              <FormatTools editor={editor} rich={rich ? richEditor : null} compact right={<RichSwitch id="camp-mode" />} />
              {rich && (
                <Suspense fallback={<div className="rich-host"><p className="muted">Loading rich text…</p></div>}>
                  <RichEditor
                    ref={richEditor}
                    id="camp-rich"
                    initial={text}
                    onChange={setText}
                    data={richData}
                    knowledge={knowledge}
                    placeholder="Why, and what each team has to do. Use a task list so teams can tick it off."
                    label="Description in rich text"
                    onSave={() => latest.current.create()}
                  />
                </Suspense>
              )}
              <div style={{ display: rich ? 'none' : 'contents' }}>
                <MarkdownEditor
                  ref={editor}
                  id="camp-editor"
                  initial={text}
                  onChange={setText}
                  completions={completions}
                  knowledge={knowledge}
                  placeholder="Why, and what each team has to do. Use a task list so teams can tick it off."
                  label="Description in Markdown"
                  lineNumbers={false}
                  compact
                  hooks={{ save: () => latest.current.create() }}
                />
              </div>
            </div>
          </div>
        </div>
        <aside className="camp-side">
          <div className="fld">
            <span>
              Teams <span className="muted small">{chosen.length} of {rows.length}</span>
            </span>
            <span className="row-acts">
              <button type="button" className="ghost xs" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, on: true })))}>
                Ask every team
              </button>
              <button type="button" className="ghost xs" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, on: false })))}>
                None
              </button>
            </span>
          </div>
          <div className="team-pick">
            {rows.map((r, n) => (
              <div key={r.team.name} className={`team-pick-row${r.on ? '' : ' off'}`} data-team={r.team.name}>
                <input type="checkbox" checked={r.on} aria-label={`Ask ${r.team.name}`} onChange={() => setRows((rs) => rs.map((x, k) => (k === n ? { ...x, on: !x.on } : x)))} />
                <b>{r.team.name}</b>
                {check && <span className="pick-comps">{r.components.map((p) => p.split('/').pop()).join(', ')}</span>}
                <input
                  list="users"
                  className={`contact${r.on && !r.contact.trim() ? ' warn' : ''}`}
                  aria-label={`${r.team.name} contact`}
                  value={r.contact}
                  placeholder="no contact"
                  onChange={(e) => setRows((rs) => rs.map((x, k) => (k === n ? { ...x, contact: e.target.value } : x)))}
                />
              </div>
            ))}
          </div>
          <p className="muted small">
            Each issue goes to the team's {topic.name} contact; without one, to its contact for a related topic. Change it per team if needed.
            {missing.length > 0 && <span className="warn-txt"> {missing.map((m) => m.team.name).join(', ')}: no contact, the issue stays unassigned.</span>}
          </p>
          <div className="tcard will-create" id="will-create">
            <b>Will create in GitLab</b>
            <div className="muted small">
              {chosen.length + 1} issues · {svc.project.path_with_namespace}
            </div>
            <ul>
              <li>
                <b>{word[0].toUpperCase() + word.slice(1)}:</b> {title || '…'} → {lead || '…'}
              </li>
              {chosen.map((r) => (
                <li key={r.team.name}>
                  {r.team.name}: {title || '…'} → {r.contact || <span className="muted">unassigned</span>} · {due ? humanDue(due, today) : '…'}
                </li>
              ))}
            </ul>
            <div className="muted small">Contacts are assigned and mentioned, so GitLab notifies them.</div>
          </div>
          {problems.length > 0 && <div className="muted small">Still needed: {problems.join(', ')}.</div>}
          <div className="row-acts">
            <button type="button" className="ghost sm" onClick={() => go(topicHref(topic.id))}>
              Cancel
            </button>
            <button type="button" className="primary sm" id="camp-create" disabled={problems.length > 0 || Boolean(progress)} onClick={create}>
              {progress || `Create ${word} · ${chosen.length + 1} issues`}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ---------- topics on an item (item screen) ---------- */

export function TopicsProp({ item }: { item: Item }) {
  const { svc, run, upsert } = useApp();
  const [el, setEl] = useState<HTMLElement | null>(null);
  const cur = itemTopics(item.labels);
  const [lead, setLead] = useState(cur.lead ?? '');
  const [related, setRelated] = useState<string[]>(cur.related);
  if (!svc.topics.topics.length) return null;
  const changed = lead !== (cur.lead ?? '') || related.join() !== cur.related.join();
  return (
    <span className="prop2" id="it-topics">
      <b>Domains</b>
      <TopicTags labels={item.labels} />
      <button
        type="button"
        className="ghost xs"
        id="it-topics-edit"
        onClick={(e) => {
          setLead(cur.lead ?? '');
          setRelated(cur.related);
          setEl(e.currentTarget);
        }}
      >
        {cur.lead || cur.related.length ? 'Change' : '+ Domain'}
      </button>
      {el && (
        <Popover anchor={el} onClose={() => setEl(null)}>
          <div className="topics-box">
            <label className="fld">
              Lead domain
              <select id="it-lead-topic" value={lead} onChange={(e) => (setLead(e.target.value), setRelated((r) => r.filter((x) => x !== e.target.value)))}>
                <option value="">None</option>
                {svc.topics.topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="fld">
              Related
              <span className="topic-pick">
                {svc.topics.topics
                  .filter((t) => t.id !== lead)
                  .map((t) => (
                    <label key={t.id} className={`chip${related.includes(t.id) ? ' on' : ''}`}>
                      <input type="checkbox" checked={related.includes(t.id)} onChange={() => setRelated((r) => (r.includes(t.id) ? r.filter((x) => x !== t.id) : [...r, t.id]))} />
                      {t.name}
                    </label>
                  ))}
              </span>
            </div>
            <button
              type="button"
              className="primary sm"
              id="it-topics-save"
              disabled={!changed}
              onClick={async () => {
                setEl(null);
                upsert(await run('Domains saved', () => svc.setTopics(item, { lead: lead || undefined, related })));
              }}
            >
              Save
            </button>
          </div>
        </Popover>
      )}
    </span>
  );
}

/** For a team's campaign issue, or the campaign itself: a link to the campaign page. */
export function CampaignLink({ item }: { item: Item }) {
  const { items } = useApp();
  const iid = item.kind === 'campaign' ? item.iid : item.campaign?.iid;
  if (!iid) return null;
  const parent = items.find((i) => i.iid === iid);
  const topic = itemTopics((parent ?? item).labels).lead;
  if (!topic) return null;
  return (
    <span className="prop2">
      <b>Campaign</b>
      <a href={campaignHref(topic, iid)} id="it-campaign">
        {item.kind === 'campaign' ? 'Team status →' : `${parent?.title ?? `#${iid}`}${item.campaign ? ` · ${item.campaign.team}` : ''}`}
      </a>
    </span>
  );
}

/* ---------- component updates: the version grid ---------- */

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** The last reading of the components; reads them again when there is none or it is older than 12 hours. */
function useComponents(auto: boolean) {
  const { svc, items, today, toast, reload } = useApp();
  const [scan, setScan] = useState<ComponentScan | null>(() => svc.loadComponentsCache());
  const [progress, setProgress] = useState('');
  const busy = useRef(false);
  const read = async () => {
    if (busy.current) return;
    busy.current = true;
    setProgress('Reading…');
    try {
      const s = await svc.scanComponents((d, n) => setProgress(`Reading ${d} of ${n}…`));
      setScan(s);
      const r = await svc.syncUpdateCampaigns(items, s, today);
      if (r.closed || r.reopened) {
        toast(`Following the code: ${plural(r.closed, 'team issue')} closed, ${r.reopened} reopened`);
        await reload();
      }
    } catch (e) {
      toast(`Couldn't read the components: ${(e as Error).message}`, 'err');
    } finally {
      busy.current = false;
      setProgress('');
    }
  };
  useEffect(() => {
    if (auto && (!scan || Date.now() - Date.parse(scan.at) > 12 * 3600_000)) read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { scan, read, progress };
}

function ReadAgain({ scan, read, progress }: ReturnType<typeof useComponents>) {
  return (
    <span className="muted small read-again">
      {progress || (scan ? `Versions read from ${plural(scan.components.length, 'repository').replace('repositorys', 'repositories')} · ${ago(scan.at)}` : 'Not read yet')}
      <button type="button" className="ghost xs" id="read-again" disabled={Boolean(progress)} onClick={read}>
        Read again
      </button>
    </span>
  );
}

const VS_CLASS: Record<VersionStatus, string> = { current: 'vs-current', behind: 'vs-behind', allowed: 'vs-allowed', below: 'vs-below', unknown: 'vs-unknown', 'n/a': 'vs-na' };

function VersionCell({ c, tech, topic }: { c: Component; tech: Tech; topic: Topic }) {
  const { today } = useApp();
  const v = versionStatus(c, tech, topic.baseline?.[tech], today);
  if (v.status === 'n/a') return <span className="muted">{tech === 'tomcat' && c.versions['spring-boot'] ? 'embedded' : '—'}</span>;
  return (
    <span className={`vs ${VS_CLASS[v.status]}`} title={v.until ? `Allowed until ${v.until}` : STATUS_LABEL[v.status]}>
      {c.versions[tech] ?? '?'}
      {v.until && <small> until {v.until}</small>}
    </span>
  );
}

function ComponentsPanel({ topic }: { topic: Topic }) {
  const { svc, items, today, standards } = useApp();
  const comps = useComponents(true);
  const { scan } = comps;
  const baseline = topic.baseline!;
  const techs = TECHS.filter((t) => baseline[t]);
  const [team, setTeam] = useState('');
  const [tech, setTech] = useState<Tech | ''>('');
  const [status, setStatus] = useState<VersionStatus | ''>('');
  const [sel, setSel] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const list = scan?.components ?? [];
  const statusOf = (c: Component) => (tech ? versionStatus(c, tech, baseline[tech], today).status : componentStatus(c, baseline, today));
  const java = list.filter((c) => componentStatus(c, baseline, today) !== 'n/a');
  const count = (s: VersionStatus) => java.filter((c) => componentStatus(c, baseline, today) === s);
  const below = count('below');
  const shown = list.filter((c) => (!team || c.team === team) && (!status || statusOf(c) === status));
  const chosen = list.filter((c) => sel.includes(c.path));
  const campaigns = items.filter((i) => i.kind === 'campaign' && i.open && i.check && itemTopics(i.labels).lead === topic.id).map((c) => campaignView(c, items, today));
  // The target: the technology filtered by, else the first one some chosen component is below.
  const defaultTarget = (() => {
    const t = tech || techs.find((x) => chosen.some((c) => versionStatus(c, x, baseline[x], today).status === 'below')) || techs[0];
    return t ? `${t}:${baseline[t]!.minimum}` : '';
  })();
  const goal = target || defaultTarget;
  const start = () => go(`${topicHref(topic.id)}/new-campaign?check=${goal}&components=${encodeURIComponent(sel.join(','))}`);

  return (
    <div id="components">
      <div className="baseline">
        <div className="baseline-h">
          <b>Baseline</b>
          {topic.standard && (
            <button type="button" className="link small" onClick={() => standards({ open: topic.standard })}>
              Standard
            </button>
          )}
          {svc.topics.editUrl && (
            <a className="small" href={svc.topics.editUrl} target="_blank" rel="noreferrer">
              Propose a change ↗
            </a>
          )}
        </div>
        {techs.map((t) => {
          const r = baseline[t]!;
          return (
            <div className="baseline-row" key={t} data-tech={t}>
              <span className="b-tech">{TECH_LABEL[t]}</span>
              <span>
                ≥ <b>{r.minimum}</b>
                {r.latest && <span className="muted"> · current {r.latest}</span>}
                {r.allowed.map((a) => (
                  <span key={a.version} className="muted">
                    {' '}
                    · {a.version} until {a.until}
                  </span>
                ))}
                {r.note && <span className="muted"> · {r.note}</span>}
              </span>
            </div>
          );
        })}
      </div>
      <div className="stats">
        <div className="stat">
          <b>
            {count('current').length} <small>of {java.length}</small>
          </b>
          <span>components current</span>
        </div>
        <div className="stat">
          <b>{count('behind').length + count('allowed').length}</b>
          <span>behind, still allowed</span>
        </div>
        <div className={`stat ${below.length ? 'stat-alert' : ''}`}>
          <b>{below.length}</b>
          <span>below the baseline · {plural(new Set(below.map((c) => c.team)).size, 'team')}</span>
        </div>
      </div>
      {campaigns.map((c) => (
        <a key={c.campaign.iid} className="camp-line" href={campaignHref(topic.id, c.campaign.iid)}>
          Open campaign: <b>{c.campaign.title}</b> · {c.fixed} of {c.affected} teams done{c.campaign.due ? ` · deadline ${humanDue(c.campaign.due, today)}` : ''}
        </a>
      ))}
      <Section title="Components" count={list.length} actions={<ReadAgain {...comps} />}>
        {scan?.errors.length ? <div className="banner warn">{scan.errors.join(' · ')}</div> : null}
        <div className="grid-filters">
          <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)} id="f-team">
            <option value="">Team: all</option>
            {svc.topics.teams.map((t) => (
              <option key={t.name}>{t.name}</option>
            ))}
          </select>
          <select aria-label="Technology" value={tech} onChange={(e) => setTech(e.target.value as Tech | '')} id="f-tech">
            <option value="">Technology: all</option>
            {techs.map((t) => (
              <option key={t} value={t}>
                {TECH_LABEL[t]}
              </option>
            ))}
          </select>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as VersionStatus | '')} id="f-status">
            <option value="">Status: all</option>
            {(['below', 'allowed', 'behind', 'current', 'unknown', 'n/a'] as VersionStatus[]).map((x) => (
              <option key={x} value={x}>
                {x === 'n/a' ? 'Not Java' : STATUS_LABEL[x]}
              </option>
            ))}
          </select>
          <span className="muted small">
            Showing {shown.length} of {list.length}
          </span>
        </div>
        {!scan && comps.progress ? (
          <div className="muted small">{comps.progress}</div>
        ) : (
          <table className="comp-grid">
            <thead>
              <tr>
                <th />
                <th>Component</th>
                <th>Team</th>
                {techs.map((t) => (
                  <th key={t}>{TECH_LABEL[t]}</th>
                ))}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const st = componentStatus(c, baseline, today);
                const on = sel.includes(c.path);
                return (
                  <tr key={c.path} data-component={c.name} className={on ? 'sel' : ''}>
                    <td>
                      {st !== 'n/a' && (
                        <input type="checkbox" aria-label={`Select ${c.name}`} checked={on} onChange={() => setSel((s) => (on ? s.filter((x) => x !== c.path) : [...s, c.path]))} />
                      )}
                    </td>
                    <td>
                      <a href={c.file ? `${c.webUrl}/-/blob/${c.branch}/${c.file}` : c.webUrl} target="_blank" rel="noreferrer">
                        {c.name}
                      </a>
                      <div className="muted small">{c.error ? c.error : c.build === 'none' ? 'no build file' : c.build === 'node' ? 'Node' : `${c.file}${c.war ? ' · WAR' : ''}`}</div>
                    </td>
                    <td>{c.team}</td>
                    {techs.map((t) => (
                      <td key={t}>
                        <VersionCell c={c} tech={t} topic={topic} />
                      </td>
                    ))}
                    <td>
                      <span className={`st-chip ${VS_CLASS[st]}`}>{st === 'n/a' ? 'Not Java' : STATUS_LABEL[st]}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      {sel.length > 0 && (
        <div className="sel-bar" id="sel-bar">
          <span>
            <b>{plural(sel.length, 'component')} selected</b> in {plural(new Set(chosen.map((c) => c.team)).size, 'team')}
          </span>
          <label className="small">
            Target{' '}
            <select id="sel-target" value={goal} onChange={(e) => setTarget(e.target.value)}>
              {techs.map((t) => (
                <option key={t} value={`${t}:${baseline[t]!.minimum}`}>
                  {checkLabel({ tech: t, minimum: baseline[t]!.minimum })}
                </option>
              ))}
            </select>
          </label>
          <span className="grow" />
          <button type="button" className="ghost sm" onClick={() => setSel([])}>
            Clear
          </button>
          <button type="button" className="primary sm" id="start-campaign" onClick={start}>
            Start campaign for these {sel.length} →
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- update campaigns: each team's components against the target ---------- */

function CampaignComponents({ campaign, issues }: { campaign: Item; issues: Item[] }) {
  const { svc, today, run, reload, userMap, me } = useApp();
  const comps = useComponents(true);
  const check = campaign.check!;
  const byPath = new Map((comps.scan?.components ?? []).map((c) => [c.path, c]));
  const [ask, setAsk] = useState<{ el: HTMLElement; issue: Item; path: string } | null>(null);
  const [until, setUntil] = useState('');
  const [why, setWhy] = useState('');
  const rows = issues.flatMap((i) => (i.campaign?.components ?? []).map((path) => ({ issue: i, path, c: byPath.get(path) })));
  const verified = rows.filter((r) => r.c && meets(r.c, check)).length;
  const lead = campaign.assignee?.username ?? me;
  return (
    <>
      <div className="camp-check" id="camp-check">
        <span>
          <b>{verified}</b> of {rows.length} components on {checkLabel(check)}
        </span>
        <ReadAgain {...comps} />
      </div>
      <table className="camp-table comp-check">
        <thead>
          <tr>
            <th>Component</th>
            <th>Team</th>
            <th>{TECH_LABEL[check.tech]}</th>
            <th>State</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ issue, path, c }) => {
            const ok = c ? meets(c, check) : undefined;
            const ex = issue.campaign?.exceptions?.[path];
            const exOn = ex && ex >= today;
            const state = ok ? 'verified' : ok === undefined ? 'unknown' : exOn ? 'exception' : issue.campaign?.outcome === 'not-affected' ? 'not-affected' : 'below';
            return (
              <tr key={path} data-component={path.split('/').pop()} data-state={state}>
                <td>
                  {c ? (
                    <a href={c.file ? `${c.webUrl}/-/blob/${c.branch}/${c.file}` : c.webUrl} target="_blank" rel="noreferrer">
                      {c.name}
                    </a>
                  ) : (
                    path.split('/').pop()
                  )}
                </td>
                <td>{issue.campaign!.team}</td>
                <td>{c ? c.versions[check.tech] ?? (c.build === 'node' ? 'not Java' : '?') : '—'}</td>
                <td>
                  <span className={`st st-${state === 'verified' ? 'fixed' : state === 'below' ? 'late' : state === 'not-affected' ? 'not-affected' : 'open'}`}>
                    {state === 'verified' ? 'Verified' : state === 'below' ? 'Below target' : state === 'exception' ? `Exception until ${ex}` : state === 'not-affected' ? 'Not affected' : 'Not read'}
                  </span>
                  {ex && !exOn && <span className="muted small"> exception ended {ex}</span>}
                </td>
                <td>
                  {state === 'below' && (
                    <button
                      type="button"
                      className="ghost xs"
                      data-act="exception"
                      title={`Only ${userMap.get(lead)?.name ?? lead}, who leads the campaign, should approve`}
                      onClick={(e) => (setUntil(addDays(campaign.due ?? today, 30)), setWhy(''), setAsk({ el: e.currentTarget, issue, path }))}
                    >
                      Approve exception…
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {ask && (
        <Popover anchor={ask.el} onClose={() => setAsk(null)}>
          <form
            className="answer-box"
            onSubmit={async (e) => {
              e.preventDefault();
              const a = ask;
              setAsk(null);
              await run(`Exception approved for ${a.path.split('/').pop()}`, () => svc.approveException(a.issue, a.path, until, why.trim()));
              await reload();
            }}
          >
            <label>
              Allowed to stay below the target until
              <input type="date" id="ex-until" value={until} min={today} onChange={(e) => setUntil(e.target.value)} />
            </label>
            <label>
              Why
              <input id="ex-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. the vendor's library supports it from March" />
            </label>
            <button type="submit" className="primary sm" id="ex-save" disabled={!until || !why.trim()}>
              Approve until {until || '…'}
            </button>
          </form>
        </Popover>
      )}
      <details className="how-done">
        <summary>How done is decided</summary>
        <ol>
          <li>Arch reads pom.xml or build.gradle on each component's default branch when you open this page (if the last reading is older than 12 hours) or click Read again.</li>
          <li>A component counts as done when its version meets the target: verified.</li>
          <li>A team's issue closes itself when all its components are verified or have an approved exception.</li>
          <li>Closing the issue by hand doesn't count: Arch reopens it with a comment while the code still disagrees.</li>
          <li>Exceptions are approved by the campaign's lead and carry a date; after it, the component counts again.</li>
        </ol>
      </details>
    </>
  );
}
