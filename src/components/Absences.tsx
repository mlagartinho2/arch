/* Absences (v0.24): import the HR export (CSV) into plans/absences.yml, and list a person's absences. Logic in
 * lib/absences.ts; the planner takes the days out in lib/capacity.ts. */
import { useState } from 'react';
import { absenceDays, mergeAbsences, readAbsenceCsv, ABSENCES_PATH, type Absence, type AbsenceImport } from '../lib/absences';
import { absentDays, fmtDays, incrementOf, shiftIncrement, type CapacityConfig } from '../lib/capacity';
import { useApp } from './ctx';
import { usePerson } from './Planning';

const norm = (s: string) => s.trim().replace(/^@/, '').toLowerCase().replace(/\s+/g, ' ');

/** "2027-02-15 (½) to 2027-02-19": ½ marks a half day. */
const when = (a: Absence) =>
  `${a.start}${a.startHalf ? ' (½)' : ''}${a.end !== a.start ? ` to ${a.end}${a.endHalf ? ' (½)' : ''}` : a.endHalf && !a.startHalf ? ' (½)' : ''}`;

export function AbsenceImportPanel({ cfg, onClose, onSaved }: { cfg: CapacityConfig; onClose: () => void; onSaved: () => void }) {
  const { svc, today, toast } = useApp();
  const person = usePerson();
  const [file, setFile] = useState<{ name: string; got: AbsenceImport } | null>(null);
  const [busy, setBusy] = useState(false);
  const [mr, setMr] = useState<string | null>(null);
  const incs = [0, 1, 2, 3].map((n) => shiftIncrement(incrementOf(today), n));

  // The file's user name: a tracked username, or the GitLab name of one (case and spaces ignored).
  const match = (name: string) => {
    const n = norm(name);
    return cfg.people.find((p) => norm(p.username) === n || norm(person(p.username).name) === n)?.username;
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setMr(null);
    setFile({ name: f.name, got: readAbsenceCsv(await f.text(), match) });
  };
  const got = file?.got;
  const who = got ? [...new Set(got.absences.map((a) => a.user))] : [];
  const save = async () => {
    if (!got) return;
    setBusy(true);
    try {
      const r = await svc.saveAbsences(mergeAbsences(svc.absences, got.absences), today);
      if (r.mr) {
        setMr(r.mr);
        toast('The absences are in a merge request');
      } else {
        toast(`${got.absences.length} absence${got.absences.length === 1 ? '' : 's'} saved`);
        onSaved();
        onClose();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tcard abs-import" id="absence-import">
      <div className="abs-h">
        <h4>Import absences</h4>
        <button type="button" className="ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="muted small">
        A CSV export with the user in column 1, the type in 3, the start date in 4 (MM/DD/YYYY), <b>X</b> in 5 when the first day is a half day,
        the end date in 6, <b>X</b> in 7 when the last day is a half day, and a comment in 9. Absences count in working days (Monday to Friday),
        and they come off each person's days per increment before the reserve.
      </p>
      <label className="abs-file">
        <input type="file" accept=".csv,.txt,text/csv" id="absence-file" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {got && (
        <>
          <p className="small" id="absence-summary">
            <b>{file!.name}</b>: {got.absences.length} absence{got.absences.length === 1 ? '' : 's'} for {who.length}{' '}
            {who.length === 1 ? 'person' : 'people'}
            {got.header ? ' (first line read as headings)' : ''}.
          </p>
          {got.problems.length > 0 && (
            <div className="abs-problems" id="absence-problems">
              <b className="small">Lines left out</b>
              <ul className="small">
                {got.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {got.unknown.length > 0 && (
            <p className="muted small" id="absence-unknown">
              Not in the capacity block, left out: {got.unknown.map((u) => `${u.name} (${u.rows})`).join(', ')}.
            </p>
          )}
          {who.length > 0 && (
            <table className="abs-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="num">Absences</th>
                  {incs.map((i) => (
                    <th className="num" key={i}>
                      {i}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {who.map((u) => (
                  <tr key={u} data-person={u}>
                    <td>{person(u).name}</td>
                    <td className="num">{got.absences.filter((a) => a.user === u).length}</td>
                    {incs.map((i) => {
                      const d = absentDays(got.absences, u, [i]);
                      return (
                        <td className="num" key={i} data-inc={i}>
                          {d ? fmtDays(d) : <span className="muted">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="abs-actions">
            <button type="button" className="primary sm" id="absence-save" onClick={save} disabled={busy || !got.absences.length}>
              {busy ? 'Saving…' : `Save ${got.absences.length} absence${got.absences.length === 1 ? '' : 's'}`}
            </button>
            <span className="muted small">
              Replaces the stored absences of these {who.length} {who.length === 1 ? 'person' : 'people'}; others keep theirs. Kept in{' '}
              <code>{ABSENCES_PATH}</code> in the follow-ups project, so its members can read them.
            </span>
          </div>
          {mr && (
            <p className="small" id="absence-mr">
              The default branch is protected, so the absences are in a{' '}
              <a href={mr} target="_blank" rel="noreferrer">
                merge request
              </a>
              . They count once it is merged.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** One person's absences in the shown quarters, for the person view. */
export function AbsenceList({ list }: { list: Absence[] }) {
  if (!list.length) return null;
  return (
    <>
      <h4>Absences</h4>
      <ul className="abs-list" id="person-absences">
        {list.map((a, n) => (
          <li key={n}>
            <span>
              {a.type || 'Absence'} <span className="muted small">{when(a)}</span>
              {a.comment && <div className="muted small">{a.comment}</div>}
            </span>
            <span className="num">{fmtDays(absenceDays(a))}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
