// The check of the units of a sheet: a warning where they do not agree, and the list of what could
// not be checked. Neither changes a value or a verdict.

import { describe, expect, it } from 'vitest';
import { REFS, loadLibrary, table } from './library.fixtures';
import { resolvedSheet, runSheet, validateSheet } from './index';
import { readSheet, type FileSheet } from './file';
import { example, linesOfFile, sought } from './file/file.fixtures';
import { linesOf, type LinedSheet } from './lines';
import { olderForm } from './lines.fixtures';
import { unitsNotChecked, unitsNotCheckedText } from './units';
import { describe as describeItem, standardProblems } from './describe';
import type { SheetDoc } from './types';

const unitWarnings = (sheet: LinedSheet): (string | undefined)[][] =>
  validateSheet(sheet)
    .filter((w) => w.rule === 'sheet-units')
    .map((w) => [w.location, w.message]);

const warned = (file: FileSheet) => unitWarnings(linesOfFile(file));

/** The sheet of the bias block of the OTA: a diode-connected transistor at a reference current. */
const BIAS: FileSheet = {
  formatVersion: 3,
  title: 'bias',
  params: [
    { name: 'I_ref', owner: 'choice', value: 2e-5, unit: 'A', range: { min: 1e-6, max: 1e-3 } },
    { name: 'gm_id_ref', owner: 'choice', value: 10, unit: 'S/A', range: { min: 4, max: 16 } },
    { name: 'L_ref', owner: 'choice', value: 5e-7, unit: 'm', range: { min: 1.8e-7, max: 2e-6 } },
  ],
  ports: ['vdd', 'vb'],
  transistors: [
    {
      name: 'ref',
      type: 'n',
      d: 'vb',
      g: 'vb',
      s: 'gnd',
      b: 'gnd',
      L: 'L_ref',
      gm_id: 'gm_id_ref',
    },
  ],
  elements: [{ name: 'iref', kind: 'I', between: ['vdd', 'vb'], value: 'I_ref' }],
};

/** The five-transistor OTA with the sheet of its bias block, changed by `edit`. */
function ota(edit: (file: FileSheet) => void = () => {}): FileSheet {
  const file: FileSheet = {
    ...example('five-transistor-ota'),
    sheets: [{ name: 'mirrors-bias/nmos-bias-reference', sheet: structuredClone(BIAS) }],
  };
  edit(file);
  return file;
}
const equation = (file: FileSheet, name: string) => file.equations!.find((e) => e.name === name)!;
const param = (file: FileSheet, name: string) => file.params!.find((p) => p.name === name)!;

/** A sheet of equations alone, over a voltage, a current and a value with no unit. */
const plain = (...equations: NonNullable<FileSheet['equations']>): FileSheet => ({
  formatVersion: 3,
  title: 'plain',
  params: [
    { name: 'V1', owner: 'spec', value: 1, unit: 'V' },
    { name: 'I1', owner: 'spec', value: 1e-6, unit: 'A' },
    { name: 'k1', owner: 'spec', value: 2 },
  ],
  equations,
});

describe('the units of the library', () => {
  const library = loadLibrary().map(({ file, doc }) => [file, doc] as const);
  it.each(library)('agree in every expression of %s', (_file, authored) => {
    const lines = linesOf(resolvedSheet(authored, REFS).doc);
    expect(unitWarnings(lines)).toEqual([]);
    expect(unitsNotChecked(lines)).toEqual([]);
  });
});

describe('units that do not agree', () => {
  it.each<[string, (file: FileSheet) => void, string, string]>([
    [
      'a voltage added to a current',
      (d) => void (equation(d, 'I_q').expr = 'tail.id + V(tail)'),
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
      (d) => void (equation(d, 'Rout').expr = '1/(in.gds) + ld.gds'),
      'Rout',
      'Rout adds Ω and S',
    ],
    [
      'a capacitance per width without its width',
      (d) => void (equation(d, 'cgg_in').expr = '(in.cgg/in.W + inr.cgg)/2'),
      'cgg_in',
      'cgg_in adds F/m and F',
    ],
    [
      'gm where gm/ID is meant',
      (d) => void (d.blocks![0].params!.gm_id_ref = 'in.gm'),
      'bias',
      'gm_id_ref of bias is in S, needs S/A',
    ],
    [
      'a requirement against the target of another',
      (d) => void (d.checks![0].rhs = 'GBW_target'),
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
      (d) => void (d.imposed!.vinp = 'I_tail'),
      'vinp',
      'node vinp is in A, needs V',
    ],
    [
      'a capacitor given a slew rate',
      (d) =>
        void (d.elements = [
          { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'SR_target' },
        ]),
      'CL',
      'component CL is in V/s, needs F',
    ],
    [
      'a solved relation with a current on one side',
      (d) => void (d.required!['V(out)'] = 'I_tail'),
      'V(out)',
      'required V(out) compares V with A',
    ],
    [
      'a logarithm and an exponential of a voltage',
      (d) => void (equation(d, 'PM').expr = 'exp(V(tail))'),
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
      d.sheets![0].sheet.equations = [{ name: 'x', expr: 'ref.gm + ref.id', unit: 'S' }];
    });
    expect(warned(doc)).toEqual([['bias.x', 'block "bias": x adds S and A']]);
  });

  it('change no value and no verdict', () => {
    const wrong = runSheet(
      linesOfFile(ota((d) => void (param(d, 'vos_target').unit = 'mV'))),
      table,
    );
    const right = runSheet(linesOfFile(ota()), table);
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
  const gain = (lhs: string, rhs: string, unit?: string): FileSheet => ({
    ...plain(
      { name: 'Av', expr: 'V1/(I1*1e5)', unit: 'V/V' },
      { name: 'Av_dB', expr: '20*log10(Av)' },
      { name: 'Av_least', expr: 'Av_min - 3', unit: 'V/V' },
    ),
    params: [
      ...plain().params!,
      { name: 'R1', owner: 'spec', value: 1e5, unit: 'Ω' },
      { name: 'Av_min', owner: 'spec', value: 45, ...(unit ? { unit } : {}) },
    ],
    checks: [{ id: 'gain', kind: 'critical', lhs, op: '>=', rhs }],
  });

  it.each<[string, FileSheet, string]>([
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

  it.each<[string, FileSheet]>([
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
    const listed = runSheet(linesOfFile(doc), table).unitsNotChecked;
    expect(listed).toContainEqual({ name: 'p_out', path: '', without: ['CL'] });
    expect(listed).toContainEqual({ name: 'SR', path: '', without: ['CL'] });
    expect(listed?.some((u) => u.name === 'GBW')).toBe(false);
  });

  it('is absent from the result where every expression was checked', () => {
    expect(runSheet(linesOfFile(ota()), table)).not.toHaveProperty('unitsNotChecked');
  });

  it('is not needed where the units agree without it', () => {
    const doc = plain({ name: 'a', expr: 'k1*V1', unit: 'V' });
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(linesOfFile(doc))).toEqual([]);
  });

  it('is calculated for an equation, so a later equation is still checked', () => {
    const doc = plain({ name: 'r', expr: 'V1/I1' }, { name: 'bad', expr: 'r + V1', unit: 'V' });
    expect(warned(doc)).toEqual([['bad', 'bad adds Ω and V']]);
  });

  it('is the case for a unit that the check does not know', () => {
    const doc = plain({ name: 'a', expr: 'V1', unit: 'widgets' });
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(linesOfFile(doc))).toEqual([{ name: 'a', path: '', without: ['a'] }]);
  });

  it('gives the path of the block that writes the expression', () => {
    const doc = ota((d) => {
      const { sheet: small } = d.sheets![0];
      small.params!.push({ name: 'n', owner: 'spec', value: 1 });
      small.equations = [{ name: 'x', expr: 'ref.gm*n', unit: 'A' }];
    });
    expect(unitsNotChecked(linesOfFile(doc))).toEqual([
      { name: 'x', path: 'bias', without: ['n'] },
    ]);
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
  const caps = (over: Partial<FileSheet>): FileSheet => ({
    formatVersion: 3,
    title: 'caps',
    params: [
      { name: 'C1', owner: 'spec', value: 1e-12, unit: 'F' },
      { name: 'C2', owner: 'spec', value: 1e-12, unit: 'F' },
      { name: 'R1', owner: 'spec', value: 1e3, unit: 'ohm' },
    ],
    ...over,
  });
  const half = (name: string, expr: string) => ({ name, expr, unit: 'F' });
  /** The sheet of a block with a capacitance C, and the equation y of it. */
  const child = (y: string): FileSheet => ({
    formatVersion: 3,
    title: 'child',
    params: [{ name: 'C', owner: 'spec', value: 1e-12, unit: 'F' }],
    equations: [half('y', y)],
  });
  const check = (lhs: string, rhs: string) => ({
    id: 'k',
    label: 'k',
    kind: 'critical' as const,
    lhs,
    op: '>=' as const,
    rhs,
  });
  /** The lines of each item that failed, on the sheet and at the ends of its ranges. */
  const said = (sheet: LinedSheet | SheetDoc): string[][] => {
    const r = runSheet(sheet);
    return [r.items ?? [], ...(r.rangeEnds ?? []).map((e) => e.items ?? [])]
      .flat()
      .filter((i) => i.status === 'failed')
      .map((i) => [...describeItem(i).lines]);
  };

  const older = olderForm({
    title: 'caps',
    params: [
      { name: 'C1', value: 1e-12, unit: 'F' },
      { name: 'C2', value: 1e-12, unit: 'F' },
    ],
    equations: [],
    checks: [],
  });
  it.each<[string, LinedSheet | SheetDoc, string]>([
    [
      'an equation',
      linesOfFile(caps({ equations: [half('Ct', 'C1 || C2'), half('twice', '2*Ct')] })),
      'Ct is written as C1 || C2.',
    ],
    [
      'a check',
      linesOfFile(caps({ checks: [check('C1 || C2', '1p')] })),
      'The left side of k is written as C1 || C2.',
    ],
    [
      'a constraint',
      linesOfFile(
        caps({
          params: [
            ...caps({}).params!,
            {
              name: 'Cx',
              owner: 'choice',
              value: 'find',
              unit: 'F',
              range: { min: 1e-13, max: 1e-11 },
            },
          ],
          required: { Cx: 'C1 || C2' },
        }),
      ),
      'Cx is written as C1 || C2.',
    ],
    [
      'a value set for a block',
      linesOfFile(
        caps({
          sheets: [{ name: 'child', sheet: child('C*2') }],
          blocks: [{ name: 'b', ref: 'child', params: { C: 'C1 || C2' } }],
        }),
      ),
      'The expression for C is written as C1 || C2.',
    ],
    [
      'an end of the operating range',
      { ...older, operatingRange: [{ name: 'hot', set: { C1: 'C1 || C2' } }] },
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
      linesOfFile(
        caps({
          equations: [half('Ct', 'C1 || C2'), half('twice', '2*Ct'), half('sum', 'C1 + C2')],
        }),
      ),
    );
    expect(r.values.Ct).toBeUndefined();
    expect(r.values.twice).toBeUndefined();
    expect(r.values.sum).toBeCloseTo(2e-12, 24);
  });

  it('are refused inside a block, by the units of the block', () => {
    const doc = caps({
      sheets: [{ name: 'child', sheet: child('C || C') }],
      blocks: [{ name: 'b', ref: 'child' }],
    });
    expect(said(linesOfFile(doc))).toEqual([
      [
        'y in block b gives no number.',
        'y in block b is written as C || C.',
        'The sign || is for resistances only, so write C + C.',
      ],
    ]);
  });

  it('are an error of validation in a component and at a node, where no equation reads them', () => {
    const doc = caps({
      ports: ['a'],
      elements: [{ name: 'CL', kind: 'C', between: ['a', 'gnd'], value: 'C1 || C2' }],
    });
    expect(validateSheet(linesOfFile(doc)).filter((w) => w.rule === 'sheet-parse')).toMatchObject([
      { severity: 'error', location: 'CL', about: { value: 'C1 || C2' } },
    ]);
    const lines = said(linesOfFile(doc));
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
    expect(validateSheet(linesOfFile(doc)).filter((w) => w.severity === 'error')).toEqual([]);
    const { values } = runSheet(linesOfFile(doc));
    expect([values.n, values.m]).toEqual([undefined, undefined]);
    expect(values.R).toBeCloseTo(1e6, 6);
  });

  it.each([
    ['2n*V1', 'The number 2n can be read as 2e-9 or as 2*n, so write one of the two.'],
    ['V1 \u2212 10m', 'The number 10m can be read as 10e-3 or as 10*m, so write one of the two.'],
  ])('is a number whose prefix is also a value of the sheet, as in %s', (expr, why) => {
    const doc = plain({ name: 'm', expr: 'k1*3' }, { name: 'x', expr }, { name: 'y', expr: '10k' });
    doc.params!.push({ name: 'n', owner: 'spec', value: 1.3 });
    const { items, values } = runSheet(linesOfFile(doc));
    expect(values).toMatchObject({ m: 6, y: 1e4 });
    expect(values.x).toBeUndefined();
    const failed = (items ?? []).filter((i) => i.status === 'failed');
    expect(failed.map((i) => describeItem(i).lines)).toEqual([
      ['x gives no number.', `x is written as ${expr}.`, why],
    ]);
  });

  it.each(['not', 'or', 'and'])('reads the name of a value as the operator %s', (word) => {
    const { lines: doc, findings } = readSheet({
      formatVersion: 3,
      title: 'an operator as a name',
      params: [{ name: 'k1', owner: 'spec', value: 2 }],
      equations: [
        { name: word, expr: '3*k1' },
        { name: 'x', expr: `${word} + 1` },
      ],
    });
    const { items, values, verdict } = runSheet(doc!);
    expect([verdict?.verdict, values.x]).toEqual(['undetermined', undefined]);
    const lines = (items ?? [])
      .filter((i) => i.status === 'failed')
      .map((i) => [i.name, describeItem(i).lines.at(-1)]);
    // An expression can start with `not`, so x is an expression that the tool refuses. The other two
    // words stand between two values, so the finding on the name is the only one.
    expect(lines).toEqual([
      ['', `${word} is a logical operator, so it can't be a name.`],
      ...(word === 'not'
        ? [['x', 'The word not is a logical operator, so give the value not a different name.']]
        : []),
    ]);
    expect(findings).toHaveLength(1);
  });

  it('says what to write in a relation that a search solves', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'log',
      params: [sought('x', 0.5, 3)],
      required: { 'log(x)': 0.5 },
    });
    expect(
      (runSheet(doc).items ?? []).flatMap((i) =>
        i.status === 'failed' ? describeItem(i).lines : [],
      ),
    ).toEqual([
      'A requirement is written as log(x). The name log stands for two functions, so write ln or log10.',
    ]);
  });
});
