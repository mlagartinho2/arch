import { describe, expect, it } from 'vitest';
import { GitLab } from '../src/lib/gitlab';
import { Service } from '../src/lib/service';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { demoSettings } from '../src/lib/settings';
import { absenceDays, absencesYaml, mergeAbsences, parseAbsencesYaml, parseCsv, readAbsenceCsv, usDate, type Absence } from '../src/lib/absences';
import { absentDays, absencesIn, personLoad, type CapacityConfig } from '../src/lib/capacity';

const today = '2026-12-11';
const a = (o: Partial<Absence>): Absence => ({ user: 'u', type: '', start: '2027-02-15', end: '2027-02-19', startHalf: false, endHalf: false, comment: '', ...o });

describe('absences: CSV', () => {
  it('splits cells with quotes and guesses the separator', () => {
    expect(parseCsv('a;b;"c;d";"say ""hi"""\r\n1;2;3;4\n\n')).toEqual([
      ['a', 'b', 'c;d', 'say "hi"'],
      ['1', '2', '3', '4'],
    ]);
    expect(parseCsv('﻿a,b\n"x\ny",z')).toEqual([
      ['a', 'b'],
      ['x\ny', 'z'],
    ]);
    expect(parseCsv('a\tb\tc')).toEqual([['a', 'b', 'c']]);
  });

  it('reads MM/DD/YYYY dates only when they exist', () => {
    expect(usDate('02/15/2027')).toBe('2027-02-15');
    expect(usDate('2/5/2027')).toBe('2027-02-05');
    expect(usDate('15/02/2027')).toBeUndefined();
    expect(usDate('02/30/2027')).toBeUndefined();
    expect(usDate('2027-02-15')).toBeUndefined();
  });

  it('reads the HR export columns, skips the heading line, and reports bad lines and unknown people', () => {
    const csv = [
      'User;Name;Type;Start;Half;End;Half;Days;Comment',
      'anna.keller;Anna Keller;Vacation;02/15/2027;;02/19/2027;;5;Skiing',
      'Daniel Frei;;Training;03/01/2027;X;03/03/2027;;2.5;"Kafka summit; Berlin"',
      'anna.keller;;Sick;13/01/2027;;01/14/2027;;;',
      'someone.else;;Vacation;01/04/2027;;01/08/2027;;;',
      'anna.keller;;Doctor;01/20/2027;;;x;;',
    ].join('\n');
    const match = (n: string) => ({ 'anna.keller': 'anna.keller', 'daniel frei': 'daniel.frei' } as Record<string, string>)[n.toLowerCase()];
    const got = readAbsenceCsv(csv, match);
    expect(got.header).toBe(true);
    expect(got.problems).toEqual(['Line 4 (anna.keller): start date "13/01/2027" isn\'t MM/DD/YYYY']);
    expect(got.unknown).toEqual([{ name: 'someone.else', rows: 1 }]);
    expect(got.absences).toEqual([
      { user: 'anna.keller', type: 'Doctor', start: '2027-01-20', end: '2027-01-20', startHalf: false, endHalf: true, comment: '' },
      { user: 'anna.keller', type: 'Vacation', start: '2027-02-15', end: '2027-02-19', startHalf: false, endHalf: false, comment: 'Skiing' },
      { user: 'daniel.frei', type: 'Training', start: '2027-03-01', end: '2027-03-03', startHalf: true, endHalf: false, comment: 'Kafka summit; Berlin' },
    ]);
  });

  it('replaces the absences of the people in an import and keeps the others', () => {
    const stored = [a({ user: 'x', comment: 'old' }), a({ user: 'y' })];
    const merged = mergeAbsences(stored, [a({ user: 'x', comment: 'new' })]);
    expect(merged.map((m) => `${m.user}:${m.comment}`)).toEqual(['x:new', 'y:']);
  });
});

describe('absences: working days', () => {
  it('counts Monday to Friday, half days as 0.5, within a range', () => {
    expect(absenceDays(a({}))).toBe(5);
    expect(absenceDays(a({ start: '2027-02-13', end: '2027-02-21' }))).toBe(5); // weekends left out
    expect(absenceDays(a({ startHalf: true, endHalf: true }))).toBe(4);
    expect(absenceDays(a({ end: '2027-02-15', startHalf: true }))).toBe(0.5);
    // Christmas across two quarters
    const xmas = a({ start: '2026-12-21', end: '2027-01-08' });
    expect(absentDays([xmas], 'u', ['26Q4'])).toBe(9);
    expect(absentDays([xmas], 'u', ['27Q1'])).toBe(6);
    expect(absentDays([xmas], 'u', ['26Q4', '27Q1'])).toBe(15);
    expect(absencesIn([xmas, a({ user: 'v' })], 'u', ['27Q2'])).toEqual([]);
  });

  it('takes absences off the days before the reserve', () => {
    const cfg: CapacityConfig = { reserve: 0.3, people: [{ username: 'u', days: 60 }], absences: [a({})] };
    const p = personLoad(cfg, 'u', '27Q1', []);
    expect(p).toMatchObject({ days: 60, absent: 5, reserveDays: 16.5, available: 38.5 });
    const all = personLoad({ ...cfg, absences: [a({ start: '2027-01-01', end: '2027-06-30' })] }, 'u', '27Q1', []);
    expect(all).toMatchObject({ absent: 60, available: 0, pct: 0 });
  });
});

describe('absences: stored file', () => {
  it('writes and reads plans/absences.yml', () => {
    const list = [a({ user: 'x', type: 'Vacation', comment: 'Ski: yes' }), a({ user: 'y', start: '2027-03-01', end: '2027-03-01', startHalf: true })];
    const text = absencesYaml(list, today);
    expect(text).toContain('imported: 2026-12-11');
    expect(text).toContain('half: start');
    expect(parseAbsencesYaml(text)).toEqual({ absences: list, problems: [] });
    expect(parseAbsencesYaml('absences:\n  - user: x\n    start: 02/15/2027\n').problems).toHaveLength(1);
    expect(parseAbsencesYaml('absences: [broken').problems[0]).toMatch(/^plans\/absences.yml: /);
  });

  it('reads the absences with the plan and saves an import, through the fake GitLab', async () => {
    const fake = createFakeGitLab(seedDb(today));
    const svc = new Service(new GitLab('https://gitlab.demo.local', 't', fake.fetch), demoSettings);
    await svc.init();
    const cfg = svc.topics.capacity!;
    const load = await svc.loadPlan(['27Q1']);
    expect(personLoad(cfg, 'anna.keller', '27Q1', load.issues).absent).toBe(5);
    expect(personLoad(cfg, 'daniel.frei', '27Q1', load.issues).absent).toBe(2.5);
    const next = mergeAbsences(svc.absences, [a({ user: 'anna.keller', start: '2027-01-04', end: '2027-01-08' }), a({ user: 'anna.keller', start: '2027-03-29', end: '2027-04-02' })]);
    expect(await svc.saveAbsences(next, today)).toEqual({});
    expect(personLoad(cfg, 'anna.keller', '27Q1', load.issues).absent).toBe(8);
    expect(personLoad(cfg, 'daniel.frei', '27Q1', load.issues).absent).toBe(2.5);
    // Read again from GitLab
    await svc.loadPlan(['27Q1'], true);
    expect(svc.absences).toHaveLength(3);
    expect(personLoad(cfg, 'anna.keller', '27Q2', []).absent).toBe(2);
  });
});
