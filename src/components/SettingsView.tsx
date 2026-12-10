import { useState } from 'react';
import { GitLab } from '../lib/gitlab';
import { findProject } from '../lib/service';
import type { TopicsConfig } from '../lib/topics';
import { DEFAULT_CATEGORIES, DEFAULT_DRAWIO_URL, demoSettings, loadRealSettings, wikiTarget, type Category, type Crew, type Settings } from '../lib/settings';
import { slug } from '../lib/standards';
import { resetDemo } from '../lib/demo';
import { DEFAULT_REFRESH_MINUTES, REFRESH_CHOICES } from '../lib/refresh';

function crewsToText(c: Crew[]) {
  return c.map((x) => [x.name, x.handle ?? '', x.lead ? `@${x.lead}` : ''].join(' | ').replace(/(\s\|\s)+$/, '')).join('\n');
}
function textToCrews(t: string): Crew[] {
  return t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [name, handle, lead] = l.split('|').map((s) => s.trim());
      return { name, handle: handle || undefined, lead: lead ? lead.replace(/^@/, '') : undefined };
    });
}
function catsToText(c: Category[]) {
  return c.map((x) => `${x.key} | ${x.label}`).join('\n');
}
function textToCats(t: string): Category[] {
  const out = t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [a, b] = l.split('|').map((s) => s.trim());
      return { key: slug(a), label: b || a };
    })
    .filter((c) => c.key);
  return out.length ? out : DEFAULT_CATEGORIES;
}

export function SettingsView({ settings, onSave, topics }: { settings: Settings; onSave: (s: Settings) => void; topics?: TopicsConfig }) {
  const fromYml = !settings.demo && topics?.teams.length ? topics : undefined;
  // Leaving demo mode: start from the real GitLab's settings saved earlier in this browser, else from empty GitLab
  // fields, so no demo project path or team is kept by mistake.
  const [start] = useState<Settings>(() =>
    settings.demo
      ? loadRealSettings() ?? { ...settings, demo: false, token: '', baseUrl: '', followupsProject: '', standardsProject: '', wikiPath: '', crews: [] }
      : settings,
  );
  const [s, setS] = useState<Settings>(start);
  const [crews, setCrews] = useState(crewsToText(start.crews));
  const [cats, setCats] = useState(catsToText(start.categories?.length ? start.categories : DEFAULT_CATEGORIES));
  const [test, setTest] = useState<{ ok: boolean; msg: string } | null>(null);
  const set = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS({ ...s, [k]: k === 'defaultFollowUpDays' || k === 'adoptionDays' ? Number(e.target.value) : e.target.value });

  const testConnection = async () => {
    setTest(null);
    try {
      const gl = new GitLab(s.baseUrl, s.token);
      const me = await gl.currentUser();
      const p = await findProject(gl, s.followupsProject, 'Follow-ups project');
      let extra = '';
      if (s.standardsProject) {
        const sp = await findProject(gl, s.standardsProject, 'Standards repository');
        extra = `, standards repo ${sp.path_with_namespace} (${sp.default_branch})`;
        const t = wikiTarget(s);
        try {
          const pages = await gl.wikiPages(t);
          extra += `, ${t.kind} wiki ${t.path} (${pages.length} pages)`;
        } catch (e) {
          throw new Error(`Can't read the ${t.kind} wiki of ${t.path}: ${(e as Error).message}${t.kind === 'group' ? ' (group wikis need GitLab Premium or Ultimate)' : ' (is the wiki enabled for that project?)'}`);
        }
      }
      setTest({ ok: true, msg: `Signed in as @${me.username}. Follow-ups project ${p.path_with_namespace}${extra}. Not saved yet: click Save & connect.` });
    } catch (e) {
      const msg = (e as Error).message;
      setTest({
        ok: false,
        msg: msg.includes('Failed to fetch')
          ? `${msg}. Check the URL, VPN, and that your GitLab allows CORS for API calls.`
          : msg,
      });
    }
  };

  return (
    <div className="settings">
      {settings.demo && (
        <div className="banner">
          You're in demo mode with fake data. Fill in your GitLab details below to switch to the real thing.
          <button
            className="ghost xs"
            onClick={() => {
              resetDemo();
              location.reload();
            }}
          >
            Reset demo data
          </button>
        </div>
      )}
      <h3>GitLab</h3>
      <label>
        GitLab URL
        <input value={s.baseUrl} onChange={set('baseUrl')} placeholder="https://gitlab.mycompany.com" />
      </label>
      <label>
        Personal access token <span className="muted">(scope: api — stored only in this browser)</span>
        <input type="password" value={s.token} onChange={set('token')} placeholder="glpat-…" autoComplete="off" />
      </label>
      <label>
        Follow-ups project <span className="muted">(full path; every note, action, decision and standard is an issue here)</span>
        <input value={s.followupsProject} onChange={set('followupsProject')} placeholder="architecture/follow-ups" />
      </label>
      <h3>Standards</h3>
      <div className="field-row">
        <label className="grow">
          Standards repository
          <input value={s.standardsProject} onChange={set('standardsProject')} placeholder="architecture/standards" />
        </label>
        <label>
          Folder
          <input value={s.standardsFolder} onChange={set('standardsFolder')} />
        </label>
      </div>
      <div className="field-row">
        <label>
          Wiki
          <select value={s.wikiKind} onChange={(e) => setS({ ...s, wikiKind: e.target.value as 'project' | 'group' })}>
            <option value="project">Project wiki</option>
            <option value="group">Group wiki (Premium+)</option>
          </select>
        </label>
        <label className="grow">
          {s.wikiKind === 'group' ? 'Group path' : 'Project path'} <span className="muted">(empty = the standards repository)</span>
          <input value={s.wikiPath} onChange={set('wikiPath')} placeholder={s.wikiKind === 'group' ? 'architecture' : s.standardsProject || 'architecture/standards'} />
        </label>
        <label>
          Wiki folder
          <input value={s.wikiPrefix} onChange={set('wikiPrefix')} />
        </label>
      </div>
      <label>
        Categories <span className="muted">— one per line: <code>folder | Label</code></span>
        <textarea rows={4} value={cats} onChange={(e) => setCats(e.target.value)} />
      </label>
      {fromYml ? (
        <div className="teams-from-yml" id="teams-from-yml">
          <div>
            Teams <span className="muted">— from topics.yml in the standards repository; they're used for adoption cycles, Prepare and campaigns</span>
          </div>
          <table>
            <tbody>
              {fromYml.teams.map((t) => (
                <tr key={t.name}>
                  <td>
                    <b>{t.name}</b>
                  </td>
                  <td className="muted">{t.group ? `@${t.group}` : 'no group'}</td>
                  <td className="muted">
                    {Object.keys(t.contacts).length} contact{Object.keys(t.contacts).length === 1 ? '' : 's'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {fromYml.editUrl && (
            <a href={fromYml.editUrl} target="_blank" rel="noreferrer" className="small">
              Change them in topics.yml ↗
            </a>
          )}
        </div>
      ) : (
        <label>
          Teams that may adopt standards{' '}
          <span className="muted">
            — one per line: <code>Name | @team-handle | @usual-responsible</code> (handle and responsible optional). Or list them in topics.yml, which replaces
            this list.
          </span>
          <textarea rows={5} value={crews} onChange={(e) => setCrews(e.target.value)} placeholder={'Payments | @platform/crew-payments | @priya.nair'} />
        </label>
      )}
      <label className="narrow">
        Default adoption deadline (days)
        <input type="number" min={1} value={s.adoptionDays} onChange={set('adoptionDays')} />
      </label>
      <h3>Follow-ups</h3>
      <label className="narrow">
        Default follow-up for actions without a date (days)
        <input type="number" min={0} value={s.defaultFollowUpDays} onChange={set('defaultFollowUpDays')} />
      </label>
      <label className="narrow">
        Weekly digest issue <span className="muted">(its number; the digest is posted there as a comment. Empty = copy only)</span>
        <input id="set-digest-issue" inputMode="numeric" placeholder="e.g. 42" value={s.digestIssue} onChange={set('digestIssue')} />
      </label>
      <label className="narrow">
        Refresh in the background <span className="muted">(while Arch is visible: only what changed in GitLab, and everything every 30 min)</span>
        <select id="set-refresh" value={s.refreshMinutes ?? DEFAULT_REFRESH_MINUTES} onChange={(e) => setS({ ...s, refreshMinutes: Number(e.target.value) })}>
          {REFRESH_CHOICES.map((m) => (
            <option key={m} value={m}>
              {m ? `Every ${m} min` : 'Off'}
            </option>
          ))}
        </select>
      </label>
      <h3>Drawings</h3>
      <label>
        draw.io (diagrams.net) editor{' '}
        <span className="muted">
          — opened by + Insert ▸ draw.io diagram. Use your company’s own diagrams.net if it has one (GitLab admins set the same address for its integration). Empty ={' '}
          {DEFAULT_DRAWIO_URL}
        </span>
        <input id="set-drawio-url" placeholder={DEFAULT_DRAWIO_URL} value={s.drawioUrl ?? ''} onChange={set('drawioUrl')} />
      </label>
      {test && <div className={test.ok ? 'banner ok' : 'banner err'}>{test.msg}</div>}
      <div className="settings-actions">
        <button className="ghost" onClick={testConnection} disabled={!s.baseUrl || !s.token || !s.followupsProject}>
          Test connection
        </button>
        <button
          className="primary"
          disabled={!s.baseUrl || !s.token || !s.followupsProject}
          onClick={() => onSave({ ...s, crews: textToCrews(crews), categories: textToCats(cats), demo: false })}
        >
          Save & connect
        </button>
        {!settings.demo && (
          <button className="link" onClick={() => onSave({ ...demoSettings })}>
            Try it with demo data
          </button>
        )}
      </div>
    </div>
  );
}
