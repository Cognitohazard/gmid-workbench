// The readers that take an item's status where they took an error warning or the withheld record,
// each shown in a case where the two readings differ: an equation that reads a name no entry
// declares, a value withheld only on it, and a design that rests on an assumed level. Today's
// fields stay what they were beside the stricter reading.

import { describe as group, it, expect } from 'vitest';
import { evaluateSheet, runSheet, sweepOf, sweepSheet } from './index';
import { sheetSensitivities } from './sensitivity';
import { devicePropertySensitivities } from './properties';
import { givesValue, unreadValues } from './items';
import { amplifier, linesOfFile } from './file/file.fixtures';
import { readSheet, type FileCheck, type FileParam, type FileSheet } from './file';
import type { LinedSheet } from './lines';
import { cornerCheckDoc } from './coverage';
import { OPEN_RULINGS, isComplete, marginReadable } from './states';
import { sizedVerdictOf, verdictOf } from './verdict';
import { olderForm } from './lines.fixtures';
import { incompleteText, standardProblems } from './describe';
import { stands, withoutRange, type CheckResult, type SheetDoc, type SheetResult } from './types';
import { loadLibrary, notACircuit, table } from './library.fixtures';
import { withoutColumns } from '../demo';

/** The gain of the stage, and its gain-bandwidth product with a load of 1 pF. */
const FIGURES = [
  { name: 'A0', expr: 'M1.gm/(M1.gds + M2.gds)' },
  { name: 'GBW', expr: 'M1.gm/(2*pi*1e-12)', unit: 'Hz' },
];
type Equation = { name: string; expr: string; unit?: string };
type Requirement = Partial<Omit<FileCheck, 'id'>> & Pick<FileCheck, 'id' | 'lhs'>;

/** A common-source stage with the two figures and `extra` equations. No requirement decides its verdict,
 *  apart from the regions of its two transistors and the ones that `checks` gives. At the low end of its
 *  output voltage, M1 is in saturation for a gm/ID of 9 and not for one of 6. */
const stageFile = (extra: Equation[] = [], checks: Requirement[] = [], gmId = 12): FileSheet => {
  const { params } = amplifier();
  return amplifier({
    params: params!.map((p) => ({
      ...p,
      ...(p.name === 'V_out' ? { operatingRange: { min: 0.3, max: 1.1 } } : {}),
      ...(p.name === 'gm_id_in' ? { value: gmId } : {}),
    })),
    equations: [...FIGURES, ...extra],
    checks: checks.map((c) => ({ kind: 'advisory', op: '>=', rhs: 1, ...c })),
  });
};
const stage = (...given: Parameters<typeof stageFile>): LinedSheet =>
  linesOfFile(stageFile(...given));
/** The one value of a sheet, for a sweep whose samples the test gives. */
const K: FileParam = { name: 'k', owner: 'choice', value: 1, range: { min: 0, max: 2 } };
/** The stage with an equation that reads a name no entry declares, and one that reads it. */
const ghost = stage([
  { name: 'ghost', expr: 'undeclared_name * 2' },
  { name: 'ghost_twice', expr: 'ghost * 2' },
]);
const evaluated = (d: LinedSheet) => evaluateSheet(withoutRange(d), table, undefined);

group('an advisory requirement', () => {
  /** A target that the stage misses. */
  const missed = (kind: FileCheck['kind'] = 'advisory'): Requirement => ({
    id: 'gbw-spec',
    kind,
    lhs: 'GBW',
    rhs: 1e12,
  });

  it('that is missed leaves the design feasible and is listed; a critical one decides', () => {
    const advisory = evaluated(stage([], [missed()]));
    expect(advisory.verdict?.verdict).toBe('feasible');
    expect(advisory.verdict?.missed?.map((m) => m.name)).toContain('gbw-spec');
    const own = advisory.verdict?.missed?.find((m) => m.name === 'gbw-spec')?.cause.data;
    expect(own?.lhs).toBe(advisory.values.GBW);
    expect(own?.rhs).toBe(1e12);
    const critical = evaluated(stage([], [missed('critical')]));
    expect(critical.verdict?.verdict).toBe('non-compliant');
    expect(critical.verdict?.failed.map((f) => f.name)).toEqual(['gbw-spec']);
    // The numbers of the design do not depend on which it is.
    expect(critical.values).toEqual(advisory.values);
  });

  it('that gives no number decides nothing, and neither does an equation that only it reads', () => {
    const open = (kind: FileCheck['kind']): LinedSheet =>
      stage(
        [
          { name: 'root', expr: 'sqrt(-square)' },
          { name: 'square', expr: 'A0^2' },
        ],
        [missed(), { id: 'open', kind, lhs: 'root' }],
      );
    const advisory = evaluated(open('advisory'));
    expect(advisory.verdict?.verdict).toBe('feasible');
    expect(isComplete(advisory)).toBe(true);
    expect(advisory.verdict?.notCalculated).toEqual([
      { kind: 'requirement', path: [], name: 'open' },
    ]);
    const critical = evaluated(open('critical'));
    expect(critical.verdict?.verdict).toBe('undetermined');
  });

  it('decides nothing through an equation that nothing reads and that waits on its values', () => {
    const waits = (extra: Equation[]): LinedSheet =>
      stage([{ name: 'none', expr: '0/0' }, ...extra], [missed(), { id: 'open', lhs: 'none' }]);
    const res = evaluated(
      waits([
        { name: 'twice', expr: 'none * 2' },
        { name: 'more', expr: 'twice + A0' },
      ]),
    );
    expect(res.verdict?.verdict).toBe('feasible');
    expect(isComplete(res)).toBe(true);
    // An equation that nothing reads and that has no number for a reason of its own still counts.
    const own = evaluated(waits([{ name: 'own', expr: 'sqrt(-A0)' }]));
    expect(own.verdict?.verdict).toBe('undetermined');
    expect(own.verdict?.failed.map((f) => f.name)).toEqual(['own']);
  });

  it('that is not well written leaves the verdict undetermined, as a mistake in the sheet', () => {
    const res = evaluated(stage([], [missed(), { id: 'typo', lhs: 'GBW *' }]));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.failed.map((f) => f.name)).toContain('typo');
  });
});

group('an undetermined verdict', () => {
  const CAPS = ['cgg', 'cgs', 'cgd', 'cgb', 'cdb', 'csb', 'cdd', 'css', 'cbb'];
  it.each([
    { columns: 'every column', gone: [], some: false },
    { columns: 'no capacitances', gone: CAPS, some: true },
    { columns: 'no capacitances and no noise', gone: [...CAPS, 'sth', 'sfl', 'gamma'], some: true },
  ])('names a failed item or an imposed value in each library sheet: $columns', (c) => {
    const t = c.gone.length ? withoutColumns(table, c.gone) : table;
    const open = loadLibrary()
      .map(({ file, doc }) => ({ file, v: runSheet(doc, t).verdict }))
      .filter((r) => r.v?.verdict === 'undetermined');
    if (c.some) expect(open.length).toBeGreaterThan(0);
    const silent = open.filter((r) => !r.v?.failed.length && !r.v?.imposed?.length);
    expect(silent.map((r) => r.file)).toEqual([]);
  });
});

group('an equation that reads a name no entry declares', () => {
  it('raises no error, gives no design to read, and leaves the verdict undetermined', () => {
    const res = evaluated(ghost);
    expect(stands(res)).toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(isComplete(res)).toBe(false);
    expect(verdictOf(res.items ?? []).verdict).toBe('undetermined');
    // The structure gate finds the name before anything is evaluated, and the equation that reads
    // it fails with that finding.
    expect(res.items?.find((i) => i.name === 'ghost')).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: { why: 'unresolved', names: ['undeclared_name'] },
      },
    });
    // The same sheet without it gives a design.
    expect(isComplete(evaluated(stage()))).toBe(true);
  });

  it('leaves a value that reads it with no number, withheld on the equation that reads the name', () => {
    const res = evaluated(ghost);
    // The gate withholds both, under its own cause (the empty string).
    expect(res.withheld?.ghost_twice).toBe('');
    expect(res.items?.find((i) => i.name === 'ghost_twice')?.status).toBe('withheld');
    expect(givesValue(res, 'ghost_twice')).toBe(false);
    expect(givesValue(res, 'A0')).toBe(true);
  });

  it('gives no point to differentiate around, in both sensitivity views, and says why', () => {
    const cause =
      'The statements of the sheet do not determine one design. Nothing defines undeclared_name, ' +
      'which ghost reads. Define undeclared_name, or change ghost.';
    const knobs = sheetSensitivities(ghost, table, undefined, { params: ['gm_id_in'] });
    expect(knobs.map((k) => k.error)).toEqual([
      'The sheet does not evaluate at its own values, so there is no point to differentiate ' +
        `around. ${cause}`,
    ]);
    expect(
      sheetSensitivities(stage(), table, undefined, { params: ['gm_id_in'] })[0].error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(ghost, table, undefined).error).toBe(
      `The sheet does not evaluate at its own values. ${cause}`,
    );
    expect(devicePropertySensitivities(stage(), table, undefined).error).toBeUndefined();
  });

  it('is a value no requirement and no output reads, which still makes the verdict undetermined', () => {
    const unread = unreadValues(ghost);
    expect(unread.has('ghost')).toBe(true);
    expect(unread.has('ghost_twice')).toBe(true);
    // Read by a requirement, directly or through another equation.
    const read = unreadValues(stage([{ name: 'half', expr: 'A0/2' }], [{ id: 'x', lhs: 'half' }]));
    expect([read.has('half'), read.has('A0'), read.has('GBW')]).toEqual([false, false, true]);
    expect(OPEN_RULINGS.unreadValue).toBe('undetermined');
    expect(verdictOf(evaluated(ghost).items ?? [], unread).verdict).toBe('undetermined');
  });

  it('says why there is no design, from the text module', () => {
    const res = evaluated(ghost);
    const why = incompleteText(res.items ?? []);
    expect(why).toHaveLength(1);
    for (const f of why) for (const l of f.segments) expect(standardProblems(l)).toEqual([]);
  });
});

group('a design that rests on an assumed level', () => {
  const assumed: SheetDoc = olderForm(
    notACircuit({
      title: 'a drain voltage that is a guess',
      params: [
        { name: 'V_out', value: 0.9, unit: 'V', class: 'assumed' },
        { name: 'gm_id_in', value: 12, min: 6, max: 18 },
      ],
      givens: { L: '0.5e-6', id: '20e-6', gm_id: 'gm_id_in', vds: 'V_out' },
      equations: [{ name: 'GBW', expr: 'gm/(2*pi*1e-12)', unit: 'Hz' }],
      checks: [{ id: 'gbw-spec', kind: 'advisory', lhs: 'GBW', op: '>=', rhs: '1' }],
      operatingRange: [{ name: 'hi', set: { V_out: '1.1' } }],
    }),
  );

  it('leaves the verdict undetermined', () => {
    const res = runSheet(withoutRange(assumed), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.items?.find((i) => i.name === 'V_out')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'assumed-level', names: ['V_out'] } },
    });
  });

  it('is complete, and its sensitivities are computed', () => {
    const res = evaluateSheet(withoutRange(assumed), table, undefined);
    expect(stands(res)).toBe(true);
    expect(isComplete(res)).toBe(true);
    expect(
      sheetSensitivities(assumed, table, undefined, { params: ['gm_id_in'] })[0].error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(assumed, table, undefined).error).toBe(undefined);
  });

  it('passes nowhere in a sweep, as its verdict is undetermined', () => {
    const s = sweepSheet(assumed, 'gm_id_in', table, 3, undefined, undefined, {
      range: 'checked',
      windows: true,
    });
    expect(s.verdicts).toEqual(['undetermined', 'undetermined', 'undetermined']);
    expect(s.windows).toEqual([]);
    // Its range ends are not calculated, so they chart a gap.
    for (const c of s.checks.filter((x) => x.rangeEnd !== undefined))
      expect(c.marginPct).toEqual([null, null, null]);
  });
});

group('a sweep', () => {
  it('passes where the sample reads feasible', () => {
    const s = sweepSheet(ghost, 'gm_id_in', table, 5, undefined, undefined, {
      range: 'checked',
      windows: true,
    });
    // An equation reads a name that nothing defines, so a requirement that fails decides no sample.
    expect(s.verdicts).toEqual(Array(5).fill('undetermined'));
    expect(s.windows).toEqual([]);
    const plain = sweepSheet(stage(), 'gm_id_in', table, 5, undefined, undefined, {
      range: 'checked',
      windows: true,
    });
    // The first sample leaves the range at one end. Each one is what a run of the same values gives.
    expect(plain.verdicts).toEqual(['non-compliant', ...Array(4).fill('feasible')]);
    expect(plain.verdicts).toEqual(
      plain.x.map((gm_id_in) => runSheet(stage([], [], gm_id_in), table).verdict?.verdict),
    );
    expect(plain.windows).toHaveLength(1);
    const [{ lo, below }] = plain.windows!;
    expect(lo).toBeGreaterThan(plain.x[0]);
    expect(lo).toBeLessThanOrEqual(plain.x[1]);
    expect(below).toEqual(['V_out=lo@M1.region']);
  });

  it('leaves a gap where a value’s item is not ok, though the withheld record holds none', () => {
    // A sample whose result holds a number for a value its own item withholds.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 't',
      params: [K],
      equations: [{ name: 'y', expr: 'k * 2' }],
    });
    const res = (k: number): SheetResult => ({
      values: { k, y: 2 * k },
      checks: [],
      warnings: [],
      items: [
        { kind: 'sheet', path: [], name: '', status: 'ok' },
        {
          kind: 'value',
          path: [],
          name: 'y',
          status: 'withheld',
          on: [{ kind: 'value', path: [], name: 'k', cause: 'cannot-evaluate' }],
        },
      ],
    });
    const s = sweepOf(
      doc,
      'k',
      3,
      undefined,
      (d) => ({
        res: res(d.params[0].value),
        verdict: 'feasible',
        complete: false,
      }),
      undefined,
      'not-checked',
    );
    expect(s.values.find((c) => c.name === 'y')?.y).toEqual([null, null, null]);
  });
});

group('a range end', () => {
  it('charts no margin where its verdict is undetermined', () => {
    const res = runSheet(ghost, table);
    for (const e of res.rangeEnds ?? []) {
      expect(e.verdict?.verdict).toBe('undetermined');
    }
    const s = sweepSheet(ghost, 'gm_id_in', table, 3, undefined, undefined, { range: 'checked' });
    // An undetermined end charts a gap, and a non-compliant one a negative margin: none charts the
    // room a compliant end would have.
    const ends = s.checks.filter((c) => c.rangeEnd !== undefined);
    expect(ends.flatMap((c) => c.marginPct).filter((m) => m !== null && m >= 0)).toEqual([]);
    expect(ends.flatMap((c) => c.marginPct).filter((m) => m === null).length).toBeGreaterThan(0);
    // Without the equation, the same ends chart a margin.
    const plain = sweepSheet(stage(), 'gm_id_in', table, 3, undefined, undefined, {
      range: 'checked',
    });
    for (const c of plain.checks.filter((x) => x.rangeEnd !== undefined))
      expect(c.marginPct.every((m) => typeof m === 'number')).toBe(true);
  });

  it('is not run and has no verdict where its own entry is refused, and names why', () => {
    const doc = olderForm(
      notACircuit({
        title: 't',
        params: [{ name: 'x', value: 1 }],
        equations: [],
        checks: [{ id: 'r', kind: 'spec', lhs: 'x', op: '>=', rhs: '0' }],
        operatingRange: [
          { name: 'lo', set: { x: '((' } },
          { name: 'hi', set: { x: '2' } },
        ],
      }),
    );
    const res = runSheet(doc, table);
    const [bad, other] = res.rangeEnds ?? [];
    expect(bad.verdict).toBeUndefined();
    expect(bad).toMatchObject({ set: {}, checks: [] });
    expect(bad.items).toEqual([
      expect.objectContaining({
        kind: 'sheet',
        status: 'failed',
        cause: expect.objectContaining({ kind: 'not-read' }),
      }),
    ]);
    expect(other.verdict?.verdict).toBeDefined();
    // The sheet's own verdict is not feasible while the finding about the end stands.
    expect(res.verdict?.verdict).not.toBe('feasible');
  });

  it('is not complete where it read no number, for the sensitivity view of a check at that end', () => {
    const res = runSheet(ghost, table);
    for (const e of res.rangeEnds ?? []) expect(isComplete(e)).toBe(false);
    for (const e of runSheet(stage(), table).rangeEnds ?? []) expect(isComplete(e)).toBe(true);
  });
});

group('a requirement that cannot be evaluated', () => {
  // A requirement that reads a name no entry declares gives no number, beside one that fails: the gain
  // is 1.7 V per S/A of gm/ID, so it reaches 25 at the last sample of the sweep only.
  const na = stage(
    [],
    [
      { id: 'gain-spec', kind: 'critical', lhs: 'A0', rhs: 25 },
      { id: 'reads-nothing', kind: 'critical', lhs: 'undeclared_name', rhs: 0 },
    ],
  );

  it('leaves the run complete, and its sensitivities are computed', () => {
    const res = evaluated(na);
    expect(stands(res)).toBe(true);
    expect(isComplete(res)).toBe(true);
    expect(
      sheetSensitivities(na, table, undefined, { params: ['gm_id_in'] })[0].error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(na, table, undefined).error).toBe(undefined);
  });

  it('beside one that fails, reads non-compliant: the failing one is charted, it leaves a gap', () => {
    const res = runSheet(na, table);
    expect(res.verdict?.verdict).toBe('non-compliant');
    const s = sweepSheet(na, 'gm_id_in', table, 3, undefined, undefined, { range: 'checked' });
    const curve = (id: string) => s.checks.find((c) => c.id === id)?.marginPct;
    expect(curve('reads-nothing')).toEqual([null, null, null]);
    expect(curve('gain-spec')?.every((m) => typeof m === 'number')).toBe(true);
    // Each range end is non-compliant and complete, and charts the margin that fails there. At the
    // last sample gain-spec passes, the requirement that gives no number is all that is left, and
    // the end is undetermined: a gap.
    for (const e of res.rangeEnds ?? []) {
      expect(e.verdict?.verdict).toBe('non-compliant');
      expect(isComplete(e)).toBe(true);
    }
    expect(s.verdicts).toEqual(['non-compliant', 'non-compliant', 'undetermined']);
    for (const c of s.checks.filter((x) => x.rangeEnd !== undefined)) {
      expect(c.marginPct.slice(0, 2).every((m) => typeof m === 'number' && m < 0)).toBe(true);
      expect(c.marginPct[2]).toBeNull();
    }
  });
});

group('a validation error on a requirement’s own entry only', () => {
  const badTolerance = readSheet(
    stageFile([], [{ id: 'gain-spec', lhs: 'A0', op: '==', tolPct: -1 }]),
  ).lines!;

  it('does not stand, and has an undetermined verdict', () => {
    const res = runSheet(badTolerance, table);
    expect(stands(res)).toBe(false);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('is refused by both sensitivity views and passes nowhere in a sweep', () => {
    expect(
      sheetSensitivities(badTolerance, table, undefined, { params: ['gm_id_in'] })[0].error,
    ).toBeDefined();
    expect(devicePropertySensitivities(badTolerance, table, undefined).error).toBe(
      'The sheet does not evaluate at its own values. tolPct of requirement gain-spec is -1. It takes ' +
        'a number of 0 or more.',
    );
    const s = sweepSheet(badTolerance, 'gm_id_in', table, 3, undefined, undefined, {
      range: 'checked',
      windows: true,
    });
    expect(s.verdicts).toEqual(['undetermined', 'undetermined', 'undetermined']);
    expect(s.windows).toEqual([]);
  });
});

group('each sample of a sweep', () => {
  it('says whether its numbers are all there', () => {
    const s = sweepSheet(ghost, 'gm_id_in', table, 3, undefined, undefined, { range: 'checked' });
    expect(s.complete).toEqual([false, false, false]);
    expect(
      sweepSheet(stage(), 'gm_id_in', table, 3, undefined, undefined, { range: 'checked' })
        .complete,
    ).toEqual([true, true, true]);
  });

  // A one-param sheet whose sampler is the test's: the verdict and the items are what it says.
  const doc = linesOfFile({
    formatVersion: 3,
    title: 't',
    params: [K, { name: 'x', owner: 'spec', value: 1, operatingRange: { min: 0, max: 2 } }],
    checks: [
      { id: 'holds', kind: 'critical', lhs: 'k', op: '>=', rhs: 0 },
      { id: 'stale', kind: 'critical', lhs: 'k', op: '>=', rhs: 9 },
    ],
  });
  const check = (id: string, marginPct: number): CheckResult => ({
    id,
    kind: 'spec',
    op: '>=',
    text: `${id} >= 0`,
    lhsValue: 0,
    rhsValue: 0,
    margin: marginPct,
    marginPct,
    rawMargin: marginPct,
    status: marginPct < 0 ? 'fail' : 'pass',
  });

  it('carries a sized design’s verdict, passes where it is compliant, and gaps where none is given', () => {
    const verdicts = ['compliant', null, 'non-compliant'] as const;
    let i = 0;
    const s = sweepOf(
      doc,
      'k',
      3,
      undefined,
      () => ({
        res: { values: {}, checks: [], warnings: [], items: [] },
        verdict: verdicts[i++],
        complete: true,
      }),
      () => ({ verdict: 'non-compliant', complete: true }),
      'not-checked',
    );
    expect(s.verdicts).toEqual(['compliant', null, 'non-compliant']);
    expect(s.windows?.map((w) => [w.lo, w.hi])).toEqual([[0, expect.any(Number)]]);
  });

  it('charts a range end from the requirements whose own margin may be read', () => {
    const end = {
      name: 'x=hi',
      set: {},
      checks: [check('holds', -0.5), check('stale', -0.9)],
      solved: {},
      warnings: [],
      verdict: { verdict: 'non-compliant' as const, failed: [] },
      items: [
        { kind: 'sheet' as const, path: [], name: '', status: 'ok' as const },
        {
          kind: 'requirement' as const,
          path: [],
          name: 'holds',
          status: 'failed' as const,
          cause: {
            kind: 'fails' as const,
            data: {
              text: { lhs: 'k', op: '>=' as const, rhs: '0' },
              lhs: 0,
              rhs: 0,
              margin: -0.5,
              marginPct: -0.5,
              hard: true,
            },
          },
        },
        {
          kind: 'requirement' as const,
          path: [],
          name: 'stale',
          status: 'withheld' as const,
          on: [{ kind: 'sheet' as const, path: [], name: '', cause: 'not-read' as const }],
        },
      ],
    };
    expect(marginReadable(end.items[1])).toBe(true);
    expect(marginReadable(end.items[2])).toBe(false);
    const s = sweepOf(
      doc,
      'k',
      2,
      undefined,
      () => ({
        res: {
          values: {},
          checks: [],
          warnings: [],
          items: [],
          rangeEnds: [{ ...end, name: 'x=lo' }, end],
        },
        verdict: 'feasible',
        complete: true,
      }),
      undefined,
      'checked',
    );
    expect(s.checks.find((c) => c.rangeEnd === 'x=hi')?.marginPct).toEqual([-0.5, -0.5]);
  });
});

group('the result of a corner check', () => {
  it('carries the verdict of its point that its own list gives', () => {
    const doc = withoutRange(stage());
    const base = evaluateSheet(doc, table, undefined);
    const held = cornerCheckDoc(doc, base);
    const res = evaluateSheet(held.doc, table, undefined, { cornerCheck: true });
    expect(res.designPoint).toBeDefined();
    expect(res.designPoint).toEqual(sizedVerdictOf(res.items ?? [], unreadValues(held.doc)));
  });

  it('gives each block the word of its point, where it is sized and where it is checked', () => {
    const doc = withoutRange(stage());
    const base = evaluateSheet(doc, table, undefined);
    const res = evaluateSheet(cornerCheckDoc(doc, base).doc, table, undefined, {
      cornerCheck: true,
    });
    expect(res.blocks?.length).toBeGreaterThan(0);
    for (const run of [res, base])
      for (const b of run.blocks ?? []) expect(b.verdict?.verdict, b.name).toBe('compliant');
    // The run that checks the sized design has the word of its point too, and not that of a design.
    expect([base.verdict?.verdict, res.verdict?.verdict]).toEqual(['feasible', 'compliant']);
  });
});
