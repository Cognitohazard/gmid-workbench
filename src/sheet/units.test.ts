// The check of the units of a sheet: a warning where they do not agree, and the list of what could
// not be checked. Neither changes a value or a verdict.

import { describe, expect, it } from 'vitest';
import { REFS, loadLibrary, sheet, table } from './library.fixtures';
import { resolvedSheet, runSheet, validateSheet } from './index';
import { cloneDoc, type SheetDoc } from './types';
import { linesOf } from './lines';
import { unitsNotChecked, unitsNotCheckedText } from './units';
import { describe as describeItem, standardProblems } from './describe';

const warned = (doc: SheetDoc): (string | undefined)[][] =>
  validateSheet(doc)
    .filter((w) => w.rule === 'sheet-units')
    .map((w) => [w.location, w.message]);

/** The five-transistor OTA with its blocks in it, changed by `edit`. */
function ota(edit: (doc: SheetDoc) => void = () => {}): SheetDoc {
  const doc = cloneDoc(resolvedSheet(sheet('otas/five-transistor-ota.json'), REFS).doc);
  edit(doc);
  return doc;
}
const equation = (doc: SheetDoc, name: string) => doc.equations.find((e) => e.name === name)!;
const param = (doc: SheetDoc, name: string) => doc.params.find((p) => p.name === name)!;
const block = (doc: SheetDoc, name: string) => doc.blocks!.find((b) => b.name === name)!;

/** A sheet of equations alone, over a voltage, a current and a value with no unit. */
const plain = (...equations: SheetDoc['equations']): SheetDoc => ({
  title: 'plain',
  polarity: 'n',
  params: [
    { name: 'V1', value: 1, unit: 'V' },
    { name: 'I1', value: 1e-6, unit: 'A' },
    { name: 'k1', value: 2 },
  ],
  equations,
  checks: [],
});

describe('the units of the library', () => {
  const library = loadLibrary().map(({ file, doc }) => [file, doc] as const);
  it.each(library)('agree in every expression of %s', (_file, authored) => {
    const doc = resolvedSheet(authored, REFS).doc;
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(linesOf(doc))).toEqual([]);
  });
});

describe('units that do not agree', () => {
  it.each<[string, (doc: SheetDoc) => void, string, string]>([
    [
      'a voltage added to a current',
      (d) => void (equation(d, 'I_q').expr = 'tail__id + V_tail'),
      'I_q',
      'I_q adds A and V',
    ],
    [
      'a pole without its capacitance',
      (d) => void (equation(d, 'p_out').expr = '1/(2*pi*Rout)'),
      'p_out',
      'p_out is in S, declared Hz',
    ],
    [
      'a resistance with a conductance outside the brackets',
      (d) => void (equation(d, 'Rout').expr = '1/(in__gds) + ld__gds'),
      'Rout',
      'Rout adds Ω and S',
    ],
    [
      'a capacitance per width without its width',
      (d) => void (equation(d, 'cgg_in').expr = '(in__cgg/in__W + inr__cgg)/2'),
      'cgg_in',
      'cgg_in adds F/m and F',
    ],
    [
      'gm where gm/ID is meant',
      (d) => void (block(d, 'ldr').params!.gm_id_l = 'in__gm'),
      'ldr',
      'gm_id_l of ldr is in S, needs 1/V',
    ],
    [
      'a requirement against the target of another',
      (d) => void (d.checks[0].rhs = 'GBW_target'),
      'gain-spec',
      'gain compares V/V with Hz',
    ],
    [
      'a target that is not in SI units',
      (d) => void (param(d, 'vos_target').unit = 'mV'),
      'offset-spec',
      'offset compares V with mV',
    ],
    [
      'a node voltage set to a current',
      (d) => void (d.levels!.out = 'I_tail'),
      'out',
      'node out is in A, needs V',
    ],
    [
      'a capacitor given a slew rate',
      (d) => void (d.elements![0].value = 'SR_target'),
      'CL',
      'component CL is in V/s, needs F',
    ],
    [
      'a solved relation with a current on one side',
      (d) => void (param(d, 'V_tail').designConstraint!.rhs = 'I_tail'),
      'V_tail',
      'relation of V_tail compares V with A',
    ],
    [
      'a logarithm and an exponential of a voltage',
      (d) => void (equation(d, 'PM').expr = 'exp(V_tail)'),
      'PM',
      'PM gives V to exp, which needs a pure number',
    ],
    [
      'a ratio declared as a frequency',
      (d) => void (equation(d, 'GBW').expr = 'gm_pair*Rout'),
      'GBW',
      'GBW is a pure number, declared Hz',
    ],
  ])('names %s', (_case, edit, location, message) => {
    expect(warned(ota(edit))).toEqual([[location, message]]);
  });

  it('are named inside a block, under the name of the block', () => {
    const doc = ota((d) => {
      block(d, 'in').doc!.equations.push({ name: 'x', expr: 'gm + id', unit: 'S' });
    });
    expect(warned(doc)).toEqual([['in.x', 'block "in": x adds S and A']]);
  });

  it('change no value and no verdict', () => {
    const wrong = runSheet(
      ota((d) => void (param(d, 'vos_target').unit = 'mV')),
      table,
    );
    const right = runSheet(ota(), table);
    expect(wrong.warnings.map((w) => w.message)).toContain('offset compares V with mV');
    expect(wrong.values).toEqual(right.values);
    expect(wrong.verdict?.verdict).toBe(right.verdict?.verdict);
  });

  it('give one warning, on the equation that is wrong and not on what reads it', () => {
    const doc = plain(
      { name: 'a', expr: 'V1 + I1', unit: 'V' },
      { name: 'b', expr: 'V1/I1', unit: 'V' },
      { name: 'c', expr: 'a*b + I1', unit: 'A' },
    );
    expect(warned(doc)).toEqual([
      ['a', 'a adds V and A'],
      ['b', 'b is in Ω, declared V'],
    ]);
  });
});

describe('a requirement with decibels on one side and a ratio on the other', () => {
  /** A gain in V/V and the same gain in dB, beside a target, with the requirement `lhs >= rhs`. */
  const gain = (lhs: string, rhs: string, unit?: string): SheetDoc => ({
    ...plain(
      { name: 'Av', expr: 'V1/(I1*1e5)', unit: 'V/V' },
      { name: 'Av_dB', expr: '20*log10(Av)' },
      { name: 'Av_least', expr: 'Av_min - 3', unit: 'V/V' },
    ),
    params: [
      ...plain().params,
      { name: 'R1', value: 1e5, unit: 'Ω' },
      { name: 'Av_min', value: 45, ...(unit ? { unit } : {}) },
    ],
    checks: [{ id: 'gain', kind: 'spec', lhs, op: '>=', rhs }],
  });

  it.each<[string, SheetDoc, string]>([
    ['a target that is a ratio', gain('Av_dB', 'Av_min', 'V/V'), 'gain compares dB with a ratio'],
    ['a target in decibels', gain('V1/(I1*R1)', 'Av_min', 'dB'), 'gain compares a ratio with dB'],
    ['an expression', gain('dB(Av)', '10*Av', 'V/V'), 'gain compares dB with a ratio'],
    [
      'a target that another equation reads',
      gain('Av_dB', 'Av_least', 'V/V'),
      'gain compares dB with a ratio',
    ],
  ])('is named for %s', (_case, doc, message) => {
    const own = warned(doc).filter(([at]) => at === 'gain');
    expect(own).toEqual([['gain', message]]);
  });

  it.each<[string, SheetDoc]>([
    ['both sides are in decibels', gain('dB(Av)', 'Av_min', 'dB')],
    ['both sides are ratios', gain('Av', 'Av_min', 'V/V')],
    ['the target is a typed number', gain('Av_dB', '45')],
    ['the target states no unit', gain('Av_dB', 'Av_min')],
  ])('is not named where %s', (_case, doc) => {
    expect(warned(doc).filter(([at]) => at === 'gain')).toEqual([]);
  });
});

describe('a unit that is not stated', () => {
  it('leaves the expression that it matters to not checked, and names the value', () => {
    const doc = ota((d) => void delete param(d, 'CL').unit);
    expect(warned(doc)).toEqual([]);
    const listed = runSheet(doc, table).unitsNotChecked;
    expect(listed).toContainEqual({ name: 'p_out', path: '', without: ['CL'] });
    expect(listed).toContainEqual({ name: 'SR', path: '', without: ['CL'] });
    expect(listed?.some((u) => u.name === 'GBW')).toBe(false);
  });

  it('is absent from the result where every expression was checked', () => {
    expect(runSheet(ota(), table)).not.toHaveProperty('unitsNotChecked');
  });

  it('is not needed where the units agree without it', () => {
    const doc = plain({ name: 'a', expr: 'k1*V1', unit: 'V' });
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(linesOf(doc))).toEqual([]);
  });

  it('is calculated for an equation, so a later equation is still checked', () => {
    const doc = plain({ name: 'r', expr: 'V1/I1' }, { name: 'bad', expr: 'r + V1', unit: 'V' });
    expect(warned(doc)).toEqual([['bad', 'bad adds Ω and V']]);
  });

  it('is the case for a unit that the check does not know', () => {
    const doc = plain({ name: 'a', expr: 'V1', unit: 'widgets' });
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(linesOf(doc))).toEqual([{ name: 'a', path: '', without: ['a'] }]);
  });

  it('gives the path of the block that writes the expression', () => {
    const doc = ota((d) => {
      const small = block(d, 'in').doc!;
      small.params.push({ name: 'n', value: 1 });
      small.equations.push({ name: 'x', expr: 'gm*n', unit: 'A' });
    });
    expect(unitsNotChecked(linesOf(doc))).toEqual([{ name: 'x', path: 'in', without: ['n'] }]);
  });

  it('is told in one line, which names three expressions at most', () => {
    const listed = (...names: string[]) =>
      names.map((name) => ({ name, path: name === 'x' ? 'in' : '', without: ['CL'] }));
    expect(unitsNotCheckedText([])).toBeUndefined();
    expect(unitsNotCheckedText(listed('p_out'))).toBe('CL has no unit · p_out not checked');
    expect(unitsNotCheckedText(listed('p_out', 'x'))).toBe(
      'CL has no unit · p_out and x of in not checked',
    );
    expect(
      unitsNotCheckedText([
        ...listed('p_out', 'GBW', 'SR', 'PM'),
        { name: 'vos', path: '', without: ['avt', '300'] },
      ]),
    ).toBe('CL, avt and 300 have no unit · p_out, GBW, SR and 2 more not checked');
  });
});

describe('values in parallel that are not resistances', () => {
  const WHY = 'The sign || is for resistances only, so write C1 + C2.';
  /** A sheet of two capacitances and a resistance, changed by `over`. */
  const caps = (over: Partial<SheetDoc>): SheetDoc => ({
    title: 'caps',
    polarity: 'n',
    params: [
      { name: 'C1', value: 1e-12, unit: 'F' },
      { name: 'C2', value: 1e-12, unit: 'F' },
      { name: 'R1', value: 1e3, unit: 'ohm' },
    ],
    equations: [],
    checks: [],
    ...over,
  });
  const half = (name: string, expr: string) => ({ name, expr, unit: 'F' });
  const child = (over: Partial<SheetDoc> = {}): SheetDoc => ({
    title: 'child',
    polarity: 'n',
    params: [{ name: 'C', value: 1e-12, unit: 'F' }],
    equations: [half('y', 'C*2')],
    checks: [],
    ...over,
  });
  const check = (lhs: string, rhs: string) => ({
    id: 'k',
    label: 'k',
    kind: 'spec' as const,
    lhs,
    op: '>=' as const,
    rhs,
    unit: 'F',
  });
  /** The lines of each item that failed, on the sheet and at the ends of its ranges. */
  const said = (doc: SheetDoc): string[][] => {
    const r = runSheet(doc);
    return [r.items ?? [], ...(r.rangeEnds ?? []).map((e) => e.items ?? [])]
      .flat()
      .filter((i) => i.status === 'failed')
      .map((i) => [...describeItem(i).lines]);
  };

  it.each<[string, SheetDoc, string]>([
    [
      'an equation',
      caps({ equations: [half('Ct', 'C1 || C2'), half('twice', '2*Ct')] }),
      'Ct is written as C1 || C2.',
    ],
    [
      'a check',
      caps({ checks: [check('C1 || C2', '1p')] }),
      'The left side of k is written as C1 || C2.',
    ],
    [
      'a constraint',
      caps({
        params: [
          ...caps({}).params,
          {
            name: 'Cx',
            value: 1e-12,
            unit: 'F',
            min: 1e-13,
            max: 1e-11,
            designConstraint: { lhs: 'Cx', rhs: 'C1 || C2' },
          },
        ],
        checks: [check('Cx', '1f')],
      }),
      'One side of the relation of Cx is written as C1 || C2.',
    ],
    [
      'a value set for a block',
      caps({ blocks: [{ name: 'b', doc: child(), params: { C: 'C1 || C2' } }] }),
      'The expression for C is written as C1 || C2.',
    ],
    [
      'an end of the operating range',
      caps({ operatingRange: [{ name: 'hot', set: { C1: 'C1 || C2' } }] }),
      'Range end hot sets C1 to C1 || C2.',
    ],
  ])('give no number in %s, and the result says what to write', (_place, doc, written) => {
    const lines = said(doc);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).toContain(written);
      expect(l).toContain(WHY);
      for (const x of l) expect(standardProblems(x), x).toEqual([]);
    }
    expect(runSheet(doc).verdict?.verdict).toBe('undetermined');
  });

  it('withhold what reads them and nothing else', () => {
    const r = runSheet(
      caps({
        equations: [half('Ct', 'C1 || C2'), half('twice', '2*Ct'), half('sum', 'C1 + C2')],
      }),
    );
    expect(r.values.Ct).toBeUndefined();
    expect(r.values.twice).toBeUndefined();
    expect(r.values.sum).toBeCloseTo(2e-12, 24);
  });

  it('are refused inside a block, by the units of the block', () => {
    const doc = caps({
      blocks: [{ name: 'b', doc: child({ equations: [half('y', 'C || C')] }), params: {} }],
    });
    expect(said(doc)).toEqual([
      [
        'y in block b gives no number.',
        'y in block b is written as C || C.',
        'The sign || is for resistances only, so write C + C.',
      ],
    ]);
  });

  it('are an error of validation in a component and at a node, where no equation reads them', () => {
    const doc = caps({
      formatVersion: 2,
      ports: ['a'],
      elements: [{ name: 'CL', kind: 'C', between: ['a', 'gnd'], value: 'C1 || C2' }],
    });
    expect(validateSheet(doc).filter((w) => w.rule === 'sheet-parse')).toMatchObject([
      { severity: 'error', location: 'CL', about: { value: 'C1 || C2' } },
    ]);
    const lines = said(doc);
    expect(lines).toEqual([['The sheet writes component CL as C1 || C2.', WHY]]);
  });
});

describe('an expression that the engine refuses', () => {
  it('stops only what reads it, so the sheet still loads and gives the rest', () => {
    const doc = plain(
      { name: 'n', expr: 'log(k1)' },
      { name: 'm', expr: '2*n' },
      { name: 'R', expr: 'V1/I1', unit: 'ohm' },
    );
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
    const { values } = runSheet(doc);
    expect([values.n, values.m]).toEqual([undefined, undefined]);
    expect(values.R).toBeCloseTo(1e6, 6);
  });

  it.each([
    ['2n*V1', 'The number 2n can be read as 2e-9 or as 2*n, so write one of the two.'],
    ['V1 \u2212 10m', 'The number 10m can be read as 10e-3 or as 10*m, so write one of the two.'],
  ])('is a number whose prefix is also a value of the sheet, as in %s', (expr, why) => {
    const doc = plain({ name: 'm', expr: 'k1*3' }, { name: 'x', expr }, { name: 'y', expr: '10k' });
    const { items, values } = runSheet({
      ...doc,
      params: [...doc.params, { name: 'n', value: 1.3 }],
    });
    expect(values).toMatchObject({ m: 6, y: 1e4 });
    expect(values.x).toBeUndefined();
    const failed = (items ?? []).filter((i) => i.status === 'failed');
    expect(failed.map((i) => describeItem(i).lines)).toEqual([
      ['x gives no number.', `x is written as ${expr}.`, why],
    ]);
  });

  it.each(['not', 'or', 'and'])('reads the name of a value as the operator %s', (word) => {
    const doc = plain({ name: word, expr: '3*k1' }, { name: 'x', expr: `${word} + 1` });
    const { items, values, verdict } = runSheet(doc);
    expect([verdict?.verdict, values.x]).toEqual(['undetermined', undefined]);
    const lines = (items ?? [])
      .filter((i) => i.status === 'failed')
      .map((i) => [i.name, describeItem(i).lines.at(-1)]);
    expect(lines).toEqual([
      [word, expect.stringContaining('so no value can have it as its name.')],
      ['x', `The word ${word} is a logical operator, so give the value ${word} a different name.`],
    ]);
    expect(validateSheet(doc).map((w) => [w.location, w.severity])).toEqual([[word, 'error']]);
  });

  it('says what to write in a relation that a search solves', () => {
    const doc: SheetDoc = {
      title: 'log',
      polarity: 'n',
      params: [
        { name: 'x', value: 1, min: 0.5, max: 3, designConstraint: { lhs: 'log(x)', rhs: '0.5' } },
      ],
      equations: [],
      checks: [],
    };
    expect(
      (runSheet(doc).items ?? []).flatMap((i) =>
        i.status === 'failed' ? describeItem(i).lines : [],
      ),
    ).toEqual([
      'x gives no number.',
      'One side of the relation of x is written as log(x).',
      'The name log stands for two functions, so write ln or log10.',
    ]);
  });
});
