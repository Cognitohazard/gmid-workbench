// The readers that take an item's status where they took an error warning or the withheld record,
// each shown in a case where the two readings differ: an equation that reads a name no entry
// declares, a value withheld only on it, and a design that rests on an assumed level. Today's
// fields stay what they were beside the stricter reading.

import { describe as group, it, expect } from 'vitest';
import { evaluateSheet, runSheet, sweepOf, sweepSheet, sweepSheet2 } from './index';
import { resolvedSheet } from './resolve';
import { sheetSensitivities } from './sensitivity';
import { devicePropertySensitivities } from './properties';
import { givesValue, unreadValues } from './items';
import { OPEN_RULINGS, sizedVerdictOf, isComplete, marginReadable, verdictOf } from './states';
import { heldDocument } from './lines.fixtures';
import { incompleteText, standardProblems } from './describe';
import {
  stands,
  unfinishedBecause,
  withoutRange,
  withParams,
  type CheckResult,
  type SheetDoc,
  type SheetResult,
} from './types';
import { atHalfMicron, loadLibrary, namedEnds, table, REFS } from './library.fixtures';
import { withoutColumns } from '../demo';

// The sheet's common-mode range as two named ends, the form these readers were written against.
const ota = namedEnds(atHalfMicron('otas/five-transistor-ota.json'));
/** Every requirement made advisory, so that none fails and decides the verdict. */
const soft = (d: SheetDoc): SheetDoc => ({
  ...d,
  checks: d.checks.map((c) => ({ ...c, kind: 'advisory' })),
});
/** The sheet with an equation that reads a name no entry declares, and one that reads it. */
const ghost: SheetDoc = soft({
  ...ota,
  equations: [
    ...ota.equations,
    { name: 'ghost', expr: 'undeclared_name * 2' },
    { name: 'ghost_twice', expr: 'ghost * 2' },
  ],
});
const evaluated = (d: SheetDoc) =>
  evaluateSheet(withoutRange(resolvedSheet(d, REFS).doc), table, undefined);

group('an advisory requirement', () => {
  const kinds = (kind: 'spec' | 'advisory', d: SheetDoc = ota): SheetDoc => ({
    ...d,
    params: d.params.map((p) =>
      p.name === 'GBW_target'
        ? { ...p, value: 1e12 }
        : p.name === 'vos_target'
          ? { ...p, value: 1 }
          : p,
    ),
    checks: d.checks.map((c) => (c.id === 'gbw-spec' ? { ...c, kind } : c)),
  });

  it('that is missed leaves the design feasible and is listed; a critical one decides', () => {
    const advisory = evaluated(kinds('advisory'));
    expect(advisory.verdict?.verdict).toBe('feasible');
    expect(advisory.feasible).toBe(true);
    expect(advisory.verdict?.missed?.map((m) => m.name)).toContain('gbw-spec');
    const own = advisory.verdict?.missed?.find((m) => m.name === 'gbw-spec')?.cause.data;
    expect(own?.lhs).toBe(advisory.values.GBW);
    expect(own?.rhs).toBe(1e12);
    const critical = evaluated(kinds('spec'));
    expect(critical.verdict?.verdict).toBe('non-compliant');
    expect(critical.feasible).toBe(false);
    expect(critical.verdict?.failed.map((f) => f.name)).toEqual(['gbw-spec']);
    // The numbers of the design do not depend on which it is.
    expect(critical.values).toEqual(advisory.values);
  });

  it('that gives no number decides nothing, and neither does an equation that only it reads', () => {
    const open = (kind: 'spec' | 'advisory'): SheetDoc => {
      const d = kinds('advisory');
      return {
        ...d,
        equations: [
          ...d.equations,
          { name: 'root', expr: 'sqrt(-square)' },
          { name: 'square', expr: 'Av^2' },
        ],
        checks: [...d.checks, { id: 'open', kind, lhs: 'root', op: '>=', rhs: '1' }],
      };
    };
    const advisory = evaluated(open('advisory'));
    expect(advisory.verdict?.verdict).toBe('feasible');
    expect(advisory.feasible).toBe(true);
    expect(isComplete(advisory)).toBe(true);
    expect(advisory.verdict?.notCalculated).toEqual([
      { kind: 'requirement', path: [], name: 'open' },
    ]);
    const critical = evaluated(open('spec'));
    expect(critical.verdict?.verdict).toBe('undetermined');
    expect(critical.feasible).toBe(false);
  });

  it('decides nothing through an equation that nothing reads and that waits on its values', () => {
    const d = kinds('advisory');
    const waits = (extra: SheetDoc['equations']): SheetDoc => ({
      ...d,
      equations: [...d.equations, { name: 'none', expr: '0/0' }, ...extra],
      checks: [...d.checks, { id: 'open', kind: 'advisory', lhs: 'none', op: '>=', rhs: '1' }],
    });
    const res = evaluated(
      waits([
        { name: 'twice', expr: 'none * 2' },
        { name: 'more', expr: 'twice + Av' },
      ]),
    );
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.feasible).toBe(true);
    expect(isComplete(res)).toBe(true);
    // An equation that nothing reads and that has no number for a reason of its own still counts.
    const own = evaluated(waits([{ name: 'own', expr: 'sqrt(-Av)' }]));
    expect(own.verdict?.verdict).toBe('undetermined');
    expect(own.verdict?.failed.map((f) => f.name)).toEqual(['own']);
  });

  it('that is not well written leaves the verdict undetermined, as a mistake in the sheet', () => {
    const d = kinds('advisory');
    const res = evaluated({
      ...d,
      checks: [...d.checks, { id: 'typo', kind: 'advisory', lhs: 'GBW *', op: '>=', rhs: '1' }],
    });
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
      .map(({ file, doc }) => ({ file, v: runSheet(doc, t, undefined, REFS).verdict }))
      .filter((r) => r.v?.verdict === 'undetermined');
    if (c.some) expect(open.length).toBeGreaterThan(0);
    const silent = open.filter((r) => !r.v?.failed.length && !r.v?.imposed?.length);
    expect(silent.map((r) => r.file)).toEqual([]);
  });
});

group('an equation that reads a name no entry declares', () => {
  it('stands today and gives no design to read, and the verdict is undetermined', () => {
    const res = evaluated(ghost);
    expect(stands(res)).toBe(true);
    expect(res.feasible).toBe(true);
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
    expect(isComplete(evaluated(soft(ota)))).toBe(true);
  });

  it('leaves a value that reads it with no number, withheld on the equation that reads the name', () => {
    const res = evaluated(ghost);
    // The gate withholds both, under its own cause (the empty string).
    expect(res.withheld?.ghost_twice).toBe('');
    expect(res.items?.find((i) => i.name === 'ghost_twice')?.status).toBe('withheld');
    expect(givesValue(res, 'ghost_twice')).toBe(false);
    expect(givesValue(res, 'Av')).toBe(true);
  });

  it('gives no point to differentiate around, in both sensitivity views, and says why', () => {
    const cause =
      'The statements of the sheet do not determine one design. Nothing defines undeclared_name, ' +
      'which ghost reads. Define undeclared_name, or change ghost.';
    const knobs = sheetSensitivities(ghost, table, undefined, { refs: REFS, params: ['gm_id_in'] });
    expect(knobs.map((k) => k.error)).toEqual([
      'The sheet does not evaluate at its own values, so there is no point to differentiate ' +
        `around. ${cause}`,
    ]);
    expect(
      sheetSensitivities(soft(ota), table, undefined, { refs: REFS, params: ['gm_id_in'] })[0]
        .error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(ghost, table, undefined, { refs: REFS }).error).toBe(
      `The sheet does not evaluate at its own values. ${cause}`,
    );
    expect(
      devicePropertySensitivities(soft(ota), table, undefined, { refs: REFS }).error,
    ).toBeUndefined();
  });

  it('is a value no requirement and no output reads, which still makes the verdict undetermined', () => {
    const unread = unreadValues(ghost);
    expect(unread.has('ghost')).toBe(true);
    expect(unread.has('ghost_twice')).toBe(true);
    // Read by a requirement, directly or through another equation.
    expect(unread.has('Av')).toBe(false);
    expect(OPEN_RULINGS.unreadValue).toBe('undetermined');
    expect(verdictOf(evaluated(ghost).items ?? [], unread).verdict).toBe('undetermined');
  });

  it('says why there is no design, from the text module', () => {
    const res = evaluated(ghost);
    expect(unfinishedBecause(res)).toEqual(['the evaluation did not complete']);
    const why = incompleteText(res.items ?? []);
    expect(why).toHaveLength(1);
    for (const f of why) for (const l of f.segments) expect(standardProblems(l)).toEqual([]);
  });
});

group('a design that rests on an assumed level', () => {
  // The output level classed assumed, and no longer held as the level of its wire, so no loop
  // holds it either.
  const { out: _out, ...levels } = (ota as unknown as { levels: Record<string, string> }).levels;
  const assumed = soft({
    ...ota,
    levels,
    feedback: undefined,
    params: ota.params.map((p) => (p.name === 'V_out_dc' ? { ...p, class: 'assumed' } : p)),
  } as SheetDoc);

  it('is feasible today and undetermined by its verdict', () => {
    const res = runSheet(withoutRange(assumed), table, undefined, REFS);
    expect(res.feasible).toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.items?.find((i) => i.name === 'V_out_dc')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'assumed-level', names: ['V_out_dc'] } },
    });
  });

  it('is complete, as it stands today, and its sensitivities are computed', () => {
    const res = evaluated(assumed);
    expect(stands(res)).toBe(true);
    expect(isComplete(res)).toBe(true);
    expect(
      sheetSensitivities(assumed, table, undefined, { refs: REFS, params: ['gm_id_in'] })[0].error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(assumed, table, undefined, { refs: REFS }).error).toBe(
      undefined,
    );
  });

  it('passes nowhere in a sweep, as its verdict is undetermined, where today it passes', () => {
    const s = sweepSheet(assumed, 'gm_id_in', table, 3, undefined, REFS, {
      range: 'checked',
      windows: true,
    });
    expect(s.feasible).toEqual([true, true, true]);
    expect(s.verdicts).toEqual(['undetermined', 'undetermined', 'undetermined']);
    expect(s.windows).toEqual([]);
    // Its range ends are not calculated, so they chart a gap, as today's no-answer does.
    for (const c of s.checks.filter((x) => x.rangeEnd !== undefined))
      expect(c.marginPct).toEqual([null, null, null]);
  });
});

group('a sweep', () => {
  it('passes where the sample reads feasible, beside today’s flag', () => {
    const s = sweepSheet(ghost, 'gm_id_in', table, 5, undefined, REFS, {
      range: 'checked',
      windows: true,
    });
    expect(s.feasible).toEqual([true, true, true, true, true]);
    expect(s.verdicts).toEqual(Array(5).fill('undetermined'));
    expect(s.windows).toEqual([]);
    const plain = sweepSheet(soft(ota), 'gm_id_in', table, 5, undefined, REFS, {
      range: 'checked',
      windows: true,
    });
    expect(plain.verdicts).toEqual(Array(5).fill('feasible'));
    expect(plain.windows).toHaveLength(1);
  });

  it('gives each cell of a map its verdict, beside today’s flag', () => {
    const m = sweepSheet2(ghost, 'gm_id_in', 'gm_id_ld', table, 3, undefined, REFS);
    expect(m.feasible).toEqual(Array(3).fill(Array(3).fill(true)));
    expect(m.verdicts).toEqual(Array(3).fill(Array(3).fill('undetermined')));
  });

  it('leaves a gap where a value’s item is not ok, though the withheld record holds none', () => {
    // A sample whose result holds a number for a value its own item withholds.
    const doc: SheetDoc = {
      title: 't',
      params: [{ name: 'k', value: 1, min: 0, max: 2 }],
      equations: [{ name: 'y', expr: 'k * 2' }],
      checks: [],
    };
    const res = (k: number): SheetResult => ({
      values: { k, y: 2 * k },
      checks: [],
      feasible: true,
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
        feasible: true,
        stands: true,
      }),
      undefined,
      'not-checked',
    );
    expect(s.values.find((c) => c.name === 'y')?.y).toEqual([null, null, null]);
  });
});

group('a range end', () => {
  it('reads its verdict where today’s state complies, and charts no margin where it is undetermined', () => {
    const res = runSheet(ghost, table, undefined, REFS);
    for (const e of res.rangeEnds ?? []) {
      expect(e.state).toBe('complies');
      expect(e.verdict?.verdict).toBe('undetermined');
    }
    const s = sweepSheet(ghost, 'gm_id_in', table, 3, undefined, REFS, { range: 'checked' });
    // An undetermined end charts a gap, and a non-compliant one a negative margin: none charts the
    // room a compliant end would have.
    const ends = s.checks.filter((c) => c.rangeEnd !== undefined);
    expect(ends.flatMap((c) => c.marginPct).filter((m) => m !== null && m >= 0)).toEqual([]);
    expect(ends.flatMap((c) => c.marginPct).filter((m) => m === null).length).toBeGreaterThan(0);
    // Without the equation, the same ends chart a margin.
    const plain = sweepSheet(soft(ota), 'gm_id_in', table, 3, undefined, REFS, {
      range: 'checked',
    });
    for (const c of plain.checks.filter((x) => x.rangeEnd !== undefined))
      expect(c.marginPct.every((m) => typeof m === 'number')).toBe(true);
  });

  it('is not run and has no verdict where its own entry is refused, and names why', () => {
    const res = runSheet(
      {
        ...ota,
        operatingRange: ota.operatingRange?.map((e, k) => (k ? e : { ...e, set: { CM_dc: '((' } })),
      },
      table,
      undefined,
      REFS,
    );
    const [bad, other] = res.rangeEnds ?? [];
    expect(bad.verdict).toBeUndefined();
    expect(bad).toMatchObject({ state: 'not-run', set: {}, checks: [] });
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
    const res = runSheet(ghost, table, undefined, REFS);
    for (const e of res.rangeEnds ?? []) expect(isComplete(e)).toBe(false);
    for (const e of runSheet(soft(ota), table, undefined, REFS).rangeEnds ?? [])
      expect(isComplete(e)).toBe(true);
  });
});

group('a requirement that cannot be evaluated', () => {
  // A requirement that reads a name no entry declares gives no number, beside one that fails: the
  // offset is 46 mV at three sigmas, and 28 mV at the top of the gm/ID slider.
  const na: SheetDoc = {
    ...withParams(ota, { vos_target: 30e-3 }),
    checks: [
      ...ota.checks,
      { id: 'reads-nothing', kind: 'spec', lhs: 'undeclared_name', op: '>=', rhs: '0' },
    ],
  };

  it('leaves the run complete, and its sensitivities are computed, as today', () => {
    const res = evaluated(na);
    expect(stands(res)).toBe(true);
    expect(isComplete(res)).toBe(true);
    expect(
      sheetSensitivities(na, table, undefined, { refs: REFS, params: ['gm_id_in'] })[0].error,
    ).toBeUndefined();
    expect(devicePropertySensitivities(na, table, undefined, { refs: REFS }).error).toBe(undefined);
  });

  it('beside one that fails, reads non-compliant: the failing one is charted, it leaves a gap', () => {
    const res = runSheet(na, table, undefined, REFS);
    expect(res.verdict?.verdict).toBe('non-compliant');
    const s = sweepSheet(na, 'gm_id_in', table, 3, undefined, REFS, { range: 'checked' });
    const curve = (id: string) => s.checks.find((c) => c.id === id)?.marginPct;
    expect(curve('reads-nothing')).toEqual([null, null, null]);
    expect(curve('offset-spec')?.every((m) => typeof m === 'number')).toBe(true);
    // Each range end is non-compliant and complete, and charts the margin that fails there. At the
    // last sample offset-spec passes, the requirement that gives no number is all that is left, and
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
  const badTolerance: SheetDoc = {
    ...ota,
    checks: ota.checks.map((c) => (c.id === 'gain-spec' ? { ...c, op: '==', tolPct: -1 } : c)),
  };

  it('does not stand today, and is complete, with a verdict that is not feasible', () => {
    const res = runSheet(badTolerance, table, undefined, REFS);
    expect(stands(res)).toBe(false);
    expect(isComplete(res)).toBe(true);
    expect(res.verdict?.verdict).not.toBe('feasible');
  });

  it('is refused by both sensitivity views and passes nowhere in a sweep, as today', () => {
    expect(
      sheetSensitivities(badTolerance, table, undefined, { refs: REFS, params: ['gm_id_in'] })[0]
        .error,
    ).toBeDefined();
    expect(devicePropertySensitivities(badTolerance, table, undefined, { refs: REFS }).error).toBe(
      'The sheet does not validate, so it has no formulas to read.',
    );
    const s = sweepSheet(soft(badTolerance), 'gm_id_in', table, 3, undefined, REFS, {
      range: 'checked',
      windows: true,
    });
    expect(s.feasible).toEqual([false, false, false]);
    expect(s.windows).toEqual([]);
  });
});

group('each sample of a sweep', () => {
  it('says whether its numbers are all there, beside today’s flag', () => {
    const s = sweepSheet(ghost, 'gm_id_in', table, 3, undefined, REFS, { range: 'checked' });
    expect(s.stands).toEqual([true, true, true]);
    expect(s.complete).toEqual([false, false, false]);
    expect(
      sweepSheet(soft(ota), 'gm_id_in', table, 3, undefined, REFS, { range: 'checked' }).complete,
    ).toEqual([true, true, true]);
  });

  // A one-param sheet whose sampler is the test's: the verdict and the items are what it says.
  const doc: SheetDoc = {
    title: 't',
    params: [{ name: 'k', value: 1, min: 0, max: 2 }],
    equations: [],
    checks: [
      { id: 'holds', kind: 'spec', lhs: 'k', op: '>=', rhs: '0' },
      { id: 'stale', kind: 'spec', lhs: 'k', op: '>=', rhs: '9' },
    ],
    operatingRange: [{ name: 'hi', set: { k: '2' } }],
  };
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
    const verdicts = ['compliant', undefined, 'non-compliant'] as const;
    let i = 0;
    const s = sweepOf(
      doc,
      'k',
      3,
      undefined,
      () => ({
        res: { values: {}, checks: [], feasible: true, warnings: [], items: [] },
        feasible: true,
        stands: true,
        ...(verdicts[i] ? { verdict: verdicts[i] } : {}),
        complete: (i++, true),
      }),
      () => ({ feasible: false, stands: true, verdict: 'non-compliant', complete: true }),
      'not-checked',
    );
    expect(s.verdicts).toEqual(['compliant', null, 'non-compliant']);
    // The middle sample has no verdict and is read by its flag, as today.
    expect(s.windows?.map((w) => [w.lo, w.hi])).toEqual([[0, expect.any(Number)]]);
  });

  it('charts a range end from the requirements whose own margin may be read', () => {
    const end = {
      name: 'hi',
      state: 'does-not-comply' as const,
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
        res: { values: {}, checks: [], feasible: true, warnings: [], items: [], rangeEnds: [end] },
        feasible: true,
        stands: true,
      }),
      undefined,
      'checked',
    );
    expect(s.checks.find((c) => c.rangeEnd === 'hi')?.marginPct).toEqual([-0.5, -0.5]);
  });
});

group('the result of a corner check', () => {
  it('carries the sized-design verdict its own list gives, as the corners module computes it today', () => {
    const doc = withoutRange(resolvedSheet(ota, REFS).doc);
    const base = evaluateSheet(doc, table, undefined);
    const held = heldDocument(doc, base);
    const res = evaluateSheet(held.doc, table, undefined, { cornerCheck: true });
    expect(res.sizedVerdict).toBeDefined();
    expect(res.sizedVerdict).toEqual(sizedVerdictOf(res.items ?? [], unreadValues(held.doc)));
    // A run that is not held carries none.
    expect(base.sizedVerdict).toBeUndefined();
  });

  it('gives each block of a corner check the sized design’s verdict, and the design run the design’s', () => {
    const doc = withoutRange(resolvedSheet(ota, REFS).doc);
    const base = evaluateSheet(doc, table, undefined);
    const res = evaluateSheet(heldDocument(doc, base).doc, table, undefined, {
      cornerCheck: true,
    });
    expect(res.blocks?.length).toBeGreaterThan(0);
    for (const b of res.blocks ?? []) {
      expect(b.verdict, b.name).toBeUndefined();
      expect(b.sizedVerdict?.verdict, b.name).toBe('compliant');
    }
    for (const b of base.blocks ?? []) {
      expect(b.sizedVerdict, b.name).toBeUndefined();
      expect(b.verdict?.verdict, b.name).toBe('feasible');
    }
  });
});
