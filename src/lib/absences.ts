/* Absences of the tracked people (v0.24), pure: reading the HR export (CSV), the stored file `plans/absences.yml` in
 * the follow-ups project, and the working days an absence takes out of an increment. No I/O, no React.
 *
 * CSV columns (1-based, from the HR export): 1 user, 3 type, 4 start date, 5 "X" when the start day is a half day,
 * 6 end date, 7 "X" when the end day is a half day, 9 comment. Dates are MM/DD/YYYY. Columns 2 and 8 are not read.
 */
import { parse, stringify } from 'yaml';
import { addDays, fromIso } from './dates';

export interface Absence {
  user: string;
  type: string;
  /** YYYY-MM-DD */
  start: string;
  end: string;
  /** The start (end) day counts as half a day */
  startHalf: boolean;
  endHalf: boolean;
  comment: string;
}

export const ABSENCES_PATH = 'plans/absences.yml';

// ---------- CSV ----------

/** Splits CSV text into rows of cells: quotes ("" inside), the separator guessed from the first line (; , or tab). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => first.split(c).length - 1;
  const sep = [';', '\t', ','].reduce((a, b) => (count(b) > count(a) ? b : a), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      (row = []), (cell = '');
    } else cell += c;
  }
  if (cell !== '' || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** "03/15/2027" (MM/DD/YYYY, single digits allowed) → "2027-03-15"; undefined when it isn't a real date. */
export function usDate(s: string): string | undefined {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return undefined;
  const [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export interface AbsenceImport {
  absences: Absence[];
  /** Rows that couldn't be read, with their line number */
  problems: string[];
  /** User names in the file that aren't tracked people, with how many rows they had */
  unknown: { name: string; rows: number }[];
  /** Whether the first line was a header (skipped) */
  header: boolean;
}

/**
 * Reads the HR export. `match` turns the file's user name into a tracked username (or undefined); rows of other people
 * are left out and listed in `unknown`.
 */
export function readAbsenceCsv(text: string, match: (name: string) => string | undefined): AbsenceImport {
  const rows = parseCsv(text);
  const header = rows.length > 0 && !usDate(rows[0][3] ?? '');
  const absences: Absence[] = [];
  const problems: string[] = [];
  const unknown = new Map<string, number>();
  const x = (s: string | undefined) => (s ?? '').trim().toUpperCase() === 'X';
  rows.forEach((r, n) => {
    if (n === 0 && header) return;
    const line = n + 1;
    const name = (r[0] ?? '').trim();
    if (!name) return void problems.push(`Line ${line}: no user name in column 1`);
    const start = usDate(r[3] ?? '');
    const end = usDate(r[5] ?? '') ?? (!(r[5] ?? '').trim() ? start : undefined);
    if (!start) return void problems.push(`Line ${line} (${name}): start date "${(r[3] ?? '').trim()}" isn't MM/DD/YYYY`);
    if (!end) return void problems.push(`Line ${line} (${name}): end date "${(r[5] ?? '').trim()}" isn't MM/DD/YYYY`);
    if (end < start) return void problems.push(`Line ${line} (${name}): ends before it starts`);
    const user = match(name);
    if (!user) return void unknown.set(name, (unknown.get(name) ?? 0) + 1);
    absences.push({ user, type: (r[2] ?? '').trim(), start, end, startHalf: x(r[4]), endHalf: x(r[6]), comment: (r[8] ?? '').trim() });
  });
  absences.sort(byUserDate);
  return { absences, problems, unknown: [...unknown].map(([name, rows]) => ({ name, rows })), header };
}

const byUserDate = (a: Absence, b: Absence) => a.user.localeCompare(b.user) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end);

/** The stored absences after an import: each person in the import has their absences replaced; the others keep theirs. */
export function mergeAbsences(stored: Absence[], imported: Absence[]): Absence[] {
  const who = new Set(imported.map((a) => a.user));
  return [...stored.filter((a) => !who.has(a.user)), ...imported].sort(byUserDate);
}

// ---------- working days ----------

const weekday = (d: string) => {
  const w = fromIso(d).getDay();
  return w !== 0 && w !== 6;
};

/** Working days (Monday to Friday) of an absence between `from` and `to` (inclusive); half days count 0.5. */
export function absenceDays(a: Absence, from = a.start, to = a.end): number {
  const s = a.start > from ? a.start : from;
  const e = a.end < to ? a.end : to;
  let n = 0;
  for (let d = s; d <= e; d = addDays(d, 1)) {
    if (!weekday(d)) continue;
    const half = (d === a.start && a.startHalf) || (d === a.end && a.endHalf);
    n += half ? 0.5 : 1;
  }
  return n;
}

// ---------- stored file ----------

/** Reads `plans/absences.yml` (failsafe schema). Never throws: problems are returned. */
export function parseAbsencesYaml(text: string): { absences: Absence[]; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try {
    raw = parse(text, { schema: 'failsafe' });
  } catch (e) {
    return { absences: [], problems: [`${ABSENCES_PATH}: ${(e as Error).message.split('\n')[0]}`] };
  }
  const list = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).absences : undefined;
  const absences: Absence[] = [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  for (const [n, it] of (Array.isArray(list) ? list : []).entries()) {
    const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
    const half = s(o.half);
    const a: Absence = {
      user: s(o.user).replace(/^@/, ''),
      type: s(o.type),
      start: s(o.start),
      end: s(o.end) || s(o.start),
      startHalf: half === 'start' || half === 'both',
      endHalf: half === 'end' || half === 'both',
      comment: s(o.comment),
    };
    if (!a.user || !iso.test(a.start) || !iso.test(a.end) || a.end < a.start) problems.push(`${ABSENCES_PATH}: absence ${n + 1} needs user, start and end (YYYY-MM-DD)`);
    else absences.push(a);
  }
  return { absences, problems };
}

export function absencesYaml(absences: Absence[], imported: string): string {
  const header =
    '# Absences of the architecture team, imported by Arch from the HR export. The capacity planner takes their\n' +
    '# working days (Monday to Friday, half days 0.5) out of each person\'s days per increment.\n';
  const half = (a: Absence) => (a.startHalf && a.endHalf ? 'both' : a.startHalf ? 'start' : a.endHalf ? 'end' : undefined);
  const list = [...absences].sort(byUserDate).map((a) => ({
    user: a.user,
    type: a.type || undefined,
    start: a.start,
    end: a.end,
    half: half(a),
    comment: a.comment || undefined,
  }));
  return header + stringify({ imported, absences: list }, { lineWidth: 0 });
}
