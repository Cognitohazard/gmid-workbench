// The least headroom that a sheet file states, for the whole sheet or for one transistor. Every expected
// headroom is the drain-source voltage that a transistor was sized at, less the V_DSAT of its operating
// point, never a number read back from the check under test.

import { describe, expect, it } from 'vitest';
import { withoutColumns } from '../../demo';
import type { DeviceTable } from '../../types';
import { UNIT_SPACE } from '../../units';
import { describe as describeItem, lineText } from '../describe';
import { evaluateSheet } from '../eval';
import { entryOfItem } from '../items';
import { checkLabelOf, checkSideText, checkUnitOf } from '../labels';
import { askedHeadrooms, sweepSheet, withParams } from '../index';
import { runTrial as runSheet } from '../trial.fixtures';
import { sheet, table, partOf, transistorAt } from '../library.fixtures';
import { checkMarginText, millivoltText } from '../quantity';
import { marginOf, type CheckResult, type SheetResult } from '../types';
import { validateSheet } from '../validate';
import type { LinedSheet } from '../lines';
import type { FileSheet, FileSized } from './form';
import { pathOf, readSheet } from './read';

type Change = Partial<FileSheet>;
type Typed = { V_mid?: number; V_out?: number };

/** Two transistors in a stack, each with a typed current and gm/ID, on nodes at imposed voltages. M1 has
 *  the lower drain-source voltage. */
const stack = (more: Change = {}, typed: Typed = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'stack',
    ports: ['in', 'bias'],
    imposed: { out: 'V_out', mid: 'V_mid', in: 'find', bias: 'find' },
    params: [
      { name: 'I1', owner: 'choice', value: 1e-5, unit: 'A' },
      { name: 'V_out', owner: 'choice', value: typed.V_out ?? 0.9, unit: 'V' },
      { name: 'V_mid', owner: 'choice', value: typed.V_mid ?? 0.26, unit: 'V' },
    ],
    transistors: [M1, M2],
    equations: [],
    checks: [],
    ...more,
  }) as FileSheet;
const M1 = {
  ...{ name: 'M1', type: 'n', d: 'mid', g: 'in', s: 'gnd', b: 'gnd' },
  ...{ L: 1e-6, id: 'I1', gm_id: 12 },
} as FileSized;
const M2 = {
  ...{ name: 'M2', type: 'n', d: 'out', g: 'bias', s: 'mid', b: 'gnd' },
  ...{ L: 5e-7, id: 'I1', gm_id: 12 },
} as FileSized;

const least = (min: number | string, kind: 'critical' | 'advisory' = 'critical') => ({ min, kind });

/** A sheet with one transistor of its own that uses `inner` as the block `cas`. */
const withBlock = (inner: FileSheet, more: Change = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'with a block',
    ports: ['in', 'in1', 'bias'],
    imposed: { x: 'V_x', in: 'find', in1: 'find', bias: 'find' },
    params: [
      { name: 'V_x', owner: 'choice', value: 0.6, unit: 'V' },
      { name: 'I9', owner: 'choice', value: 1e-5, unit: 'A' },
    ],
    transistors: [
      {
        ...{ name: 'M9', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd' },
        ...{ L: 1e-6, id: 'I9', gm_id: 12 },
      },
    ],
    blocks: [{ name: 'cas', ref: 'stack', ports: { in: 'in1', bias: 'bias' } }],
    sheets: [{ name: 'stack', sheet: inner }],
    equations: [],
    checks: [],
    ...more,
  }) as FileSheet;

const linesIn = (file: FileSheet): LinedSheet => {
  const { lines, findings, notYet } = readSheet(file);
  expect(findings).toEqual([]);
  expect(notYet).toEqual([]);
  return lines!;
};
const run = (file: FileSheet, on: DeviceTable = table): SheetResult =>
  evaluateSheet(linesIn(file), on);

/** V_DS less V_DSAT of a sized transistor. */
const headroomIn = (res: SheetResult, path: string): number => {
  const { vds, vdsat } = transistorAt(res, path).values;
  return Math.abs(vds) - Math.abs(vdsat);
};
const checkIn = (res: { checks: readonly CheckResult[] }, id = 'least headroom'): CheckResult =>
  res.checks.find((c) => c.id === id)!;
/** What the result says of a requirement: its item, as text. */
const saidOf = (res: SheetResult, name = 'least headroom', path: string[] = []): string => {
  const item = res.items!.find(
    (i) => i.kind === 'requirement' && i.name === name && i.path.join() === path.join(),
  )!;
  return describeItem(item).body.map(lineText).join(' ').replaceAll(UNIT_SPACE, ' ');
};

describe('the least headroom of a sheet file', () => {
  it('compares the transistor with the least headroom with the limit of the sheet', () => {
    const res = run(stack({ headroom: least(0.05) }));
    const here = headroomIn(res, 'M1');
    expect(here).toBeLessThan(headroomIn(res, 'M2'));
    expect(checkIn(res)).toMatchObject({
      kind: 'spec',
      text: 'headroom >= 0.05',
      transistor: 'M1',
      lhsValue: expect.closeTo(here, 9),
      rhsValue: 0.05,
      margin: expect.closeTo(here - 0.05, 9),
      status: 'pass',
    });
    expect(res.verdict?.verdict).toBe('compliant');
  });

  it('decides the verdict where it is critical, and is named beside it where it is advisory', () => {
    const critical = run(stack({ headroom: least('100m') }));
    expect(critical.verdict?.verdict).toBe('non-compliant');
    const here = headroomIn(critical, 'M1');
    expect(checkMarginText(marginOf(checkIn(critical)))).toBe(millivoltText(here - 0.1, true));
    expect(saidOf(critical)).toBe(
      `The headroom of transistor M1 is ${(here * 1e3).toFixed(0)} mV, and it must be at least 100 mV.`,
    );
    const { verdict } = run(stack({ headroom: least('100m', 'advisory') }));
    expect(verdict?.verdict).toBe('compliant');
    expect(verdict?.missed).toMatchObject([
      { name: 'least headroom', cause: { data: { transistor: 'M1', hard: false } } },
    ]);
  });

  it('never lets a transistor leave saturation, whatever the least headroom is', () => {
    const res = run(stack({ headroom: least(0.05, 'advisory') }, { V_mid: 0.1 }));
    expect(headroomIn(res, 'M1')).toBeLessThan(0);
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.verdict?.failed).toMatchObject([{ path: ['M1'], name: 'region' }]);
  });

  it('takes the limit of a transistor in place of the one of its sheet', () => {
    const own = { ...M1, headroom: least(0.02, 'advisory') };
    const res = run(stack({ headroom: least(0.1), transistors: [own, M2] }));
    expect(checkIn(res)).toMatchObject({ transistor: 'M2', status: 'pass' });
    expect(checkIn(res, 'least headroom of M1')).toMatchObject({
      kind: 'advisory',
      text: 'M1.headroom >= 0.02',
      transistor: 'M1',
      status: 'pass',
    });
    expect(res.verdict?.verdict).toBe('compliant');
  });

  it('reads a limit that is an expression, also one of a transistor', () => {
    const res = run(stack({ headroom: least('M2.vdsat/4') }));
    expect(checkIn(res).rhsValue).toBeCloseTo(transistorAt(res, 'M2').values.vdsat / 4, 9);
  });

  it('holds beside the one of the sheet that uses it as a block', () => {
    const inner = stack({ headroom: least(0.1) });
    const res = run(withBlock(inner, { headroom: least(0.05, 'advisory') }));
    expect(checkIn(partOf(res, 'cas'))).toMatchObject({ transistor: 'M1', status: 'fail' });
    expect(checkIn(res)).toMatchObject({ transistor: 'cas.M1', status: 'pass' });
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(saidOf(res, 'least headroom', ['cas'])).toMatch(
      /^The headroom of transistor cas\.M1 is \d+ mV, and it must be at least 100 mV\.$/,
    );
  });

  it('covers each transistor of a block, also one that states less there', () => {
    const inner = stack({ transistors: [{ ...M1, headroom: least(0.01) }, M2] });
    const res = run(withBlock(inner, { headroom: least(0.1) }));
    expect(checkIn(partOf(res, 'cas'), 'least headroom of M1').status).toBe('pass');
    expect(checkIn(res)).toMatchObject({ transistor: 'cas.M1', status: 'fail' });
  });

  it('covers no transistor that must not be in saturation', () => {
    const triode = { ...M1, region: 'triode' as const };
    const res = run(stack({ headroom: least(0.1), transistors: [triode, M2] }, { V_mid: 0.1 }));
    expect(checkIn(res)).toMatchObject({ transistor: 'M2', status: 'pass' });
    const none = [M1, M2].map((t) => ({ ...t, region: 'none' as const }));
    expect(checkIn(run(stack({ headroom: least(0.1), transistors: none })))).toBeUndefined();
  });

  it('reads the transistors at each end of the operating range', () => {
    const file = stack({ headroom: least(0.05) });
    const lines = linesIn(file);
    const res = evaluateSheet(
      {
        ...lines,
        operatingAxes: [{ param: 'V_mid', lo: '0.25', hi: '0.68' }],
      },
      table,
    );
    const [low, high] = res.rangeEnds!.map((e) => checkIn(e));
    expect(low).toMatchObject({ transistor: 'M1', status: 'pass' });
    expect(high).toMatchObject({ transistor: 'M2', status: 'fail' });
    expect(res.verdict?.verdict).toBe('non-compliant');
  });
});

describe('the headroom that a sheet asks of each transistor', () => {
  const asked = (file: FileSheet) =>
    askedHeadrooms(linesIn(file), run(file)).map(({ device, here, least, isShort }) => ({
      device,
      headroom: here?.headroom,
      least,
      isShort,
    }));

  it('is the most that the sheet and its blocks ask, and saturation where none does', () => {
    const inner = stack({
      headroom: least(0.1),
      transistors: [M1, { ...M2, headroom: least(0.02) }],
    });
    const res = run(withBlock(inner));
    const [m1, m2, m9] = ['cas.M1', 'cas.M2', 'M9'].map((path) =>
      expect.closeTo(headroomIn(res, path), 9),
    );
    expect(asked(withBlock(inner))).toEqual([
      { device: 'cas.M1', headroom: m1, least: 0.1, isShort: true },
      { device: 'cas.M2', headroom: m2, least: 0.02, isShort: false },
      { device: 'M9', headroom: m9, least: 0, isShort: false },
    ]);
    expect(asked(withBlock(inner, { headroom: least(0.05, 'advisory') }))).toMatchObject([
      { least: 0.1, isShort: true },
      { least: 0.05, isShort: false },
      { least: 0.05, isShort: false },
    ]);
  });

  it('is met where the check of the sheet passes on its limit', () => {
    const here = headroomIn(run(stack()), 'M1');
    for (const [above, status] of [
      [1e-6, 'amber'],
      [1e-3, 'fail'],
    ] as const) {
      const file = stack({ headroom: least(here * (1 + above)) });
      expect(checkIn(run(file))).toMatchObject({ transistor: 'M1', status });
      expect(asked(file).map((h) => h.isShort)).toEqual([status === 'fail', false]);
    }
  });

  it('is missed by a transistor out of saturation, whatever the sheet asks', () => {
    expect(asked(stack({}, { V_mid: 0.1 }))).toMatchObject([
      { device: 'M1', least: 0, isShort: true },
      { device: 'M2', least: 0, isShort: false },
    ]);
  });

  it('is there without a headroom for a transistor that is not sized, and not for a diode', () => {
    const wide = { ...M1, L: 1e-3 };
    expect(asked(stack({ headroom: least(0.05), transistors: [wide, M2] }))).toMatchObject([
      { device: 'M1', headroom: undefined, least: 0.05, isShort: false },
      { device: 'M2', least: 0.05, isShort: false },
    ]);
    const diode = { ...M2, g: 'out' };
    expect(asked(stack({ transistors: [M1, diode] })).map((h) => h.device)).toEqual(['M1']);
  });
});

describe('a sweep', () => {
  it('has a trace of the least headroom beside the other requirements', () => {
    // A library document, with a least headroom as its lines can state one.
    const doc = Object.assign(sheet('otas/five-transistor-ota.json'), {
      headroom: { min: '50m', kind: 'spec' },
    });
    const { checks, x } = sweepSheet(doc, 'CM_dc', table, 5, () => table);
    const least = checks.find((c) => c.id === 'least headroom')!;
    x.forEach((value, i) => {
      const at = runSheet(withParams(doc, { CM_dc: value }), table, () => table);
      const { lhsValue } = checkIn(at);
      expect(least.marginPct[i]).toBeCloseTo(lhsValue / 0.05 - 1, 9);
    });
  });
});

describe('a least headroom without a number', () => {
  it('waits on a transistor that is not sized', () => {
    const res = run(stack({ headroom: least(0.05), transistors: [{ ...M1, L: 1e-3 }, M2] }));
    expect(checkIn(res)).toMatchObject({ transistor: 'M1', status: 'na', lhsValue: NaN });
    expect(saidOf(res)).toBe(
      'The headroom is not calculated, because transistor M1 is outside its table.',
    );
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('fails where another transistor is below the limit', () => {
    const res = run(stack({ headroom: least(0.5), transistors: [M1, { ...M2, L: 1e-3 }] }));
    expect(checkIn(res)).toMatchObject({ transistor: 'M1', status: 'fail' });
    expect(res.verdict?.verdict).toBe('non-compliant');
  });

  it('names a transistor whose table has no V_DSAT, also in a block', () => {
    const bare = withoutColumns(table, ['vdsat']);
    const res = run(withBlock(stack(), { headroom: least(0.05) }), bare);
    expect(saidOf(res)).toBe(
      'The headroom of transistor cas.M1 is not calculated, because its vdsat gives no number.',
    );
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it.each([
    [
      'nosuch',
      'The headroom asked of each transistor reads nosuch, and the sheet does not define nosuch.',
    ],
    [
      'M7.gm',
      'The headroom asked of each transistor reads M7.gm, and the sheet has no transistor or block named M7.',
    ],
    [
      '0/0',
      'The headroom asked of each transistor gives no number. The headroom asked of each transistor divides by zero.',
    ],
  ])('says why the limit %s has none', (min, why) => {
    const res = run(stack({ headroom: least(min) }));
    expect(saidOf(res)).toBe(why);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('decides nothing where it is advisory, and neither does an equation that only it reads', () => {
    const equations = [{ name: 'V_m', expr: 'sqrt(0 - V_mid)', unit: 'V' }];
    const at = (kind: 'critical' | 'advisory') =>
      run(stack({ equations, headroom: least('V_m', kind) } as Change)).verdict?.verdict;
    expect(at('advisory')).toBe('compliant');
    expect(at('critical')).toBe('undetermined');
  });
});

describe('the checks of a least headroom', () => {
  const said = (file: FileSheet): string[] =>
    validateSheet(linesIn(file)).map((w) => `${w.severity} ${w.location}: ${w.message}`);

  it('are one for each transistor that states it, also where two have one name', () => {
    const [one, other] = [
      { ...M1, headroom: least(0.05) },
      { ...M2, headroom: least(0.02) },
    ];
    const doc = linesIn(stack({ transistors: [one, other] }));
    const transistors = doc.transistors.map((t) => ({ ...t, name: 'M1' }));
    const { checks } = evaluateSheet({ ...doc, transistors }, table);
    const limits = checks.flatMap((c) => (c.id.startsWith('least headroom') ? [c.text] : []));
    expect(limits).toEqual(['M1.headroom >= 0.05', 'M1.headroom >= 0.02']);
  });

  it('find nothing in one that is written well', () => {
    expect(said(stack({ headroom: least('50m') }))).toEqual([]);
    expect(said(stack({ transistors: [{ ...M1, headroom: least('V_mid/5') }, M2] }))).toEqual([]);
  });

  it('name one on a transistor that needs no saturation', () => {
    const with1 = (more: Partial<FileSized>) =>
      said(stack({ transistors: [{ ...M1, ...more, headroom: least(0.05) } as FileSized, M2] }));
    const of = 'warning least headroom of M1: the headroom asked of M1 has no effect, because M1';
    expect(with1({ region: 'triode' })).toEqual([`${of} must be in triode`]);
    expect(with1({ region: 'none' })).toEqual([`${of} can be in any region`]);
    const diode = { ...M1, g: 'mid', headroom: least(0.05) } as FileSized;
    expect(said(stack({ transistors: [diode, M2] }))).toEqual([`${of} is diode-connected`]);
  });

  it('refuse a requirement with the same id', () => {
    const checks = [{ id: 'least headroom', kind: 'critical', lhs: 'V_mid', op: '>=', rhs: '0.1' }];
    expect(said(stack({ headroom: least(0.05), checks } as Change))).toEqual([
      expect.stringMatching(/^error least headroom: duplicate check id "least headroom"/),
    ]);
  });
});

describe('the entry of a least headroom', () => {
  const file = withBlock(
    stack({ headroom: least(0.05), transistors: [{ ...M1, headroom: least(0.1) }, M2] }),
    { headroom: least(0.05) },
  );
  const lines = linesIn(file);

  it.each([
    [[], 'least headroom', ['headroom']],
    [['cas'], 'least headroom', ['sheets', 0, 'sheet', 'headroom']],
    [['cas'], 'least headroom of M1', ['sheets', 0, 'sheet', 'transistors', 0, 'headroom']],
  ])('is found from its item in block [%s], %s', (path, name, place) => {
    const entry = entryOfItem(lines, { kind: 'requirement', path, name });
    expect(entry && pathOf(file, entry)).toEqual(place);
  });

  it('has a name and a unit', () => {
    const names = ['least headroom', 'cas.least headroom', 'cas.least headroom of M1'];
    expect(names.map((id) => checkLabelOf(lines, id))).toEqual([
      'headroom',
      'headroom of cas',
      'headroom of cas.M1',
    ]);
    expect(names.map((id) => checkUnitOf(lines, id))).toEqual(['V', 'V', 'V']);
    expect(checkSideText(lines, 'cas.least headroom', 0.05)).toBe(`50${UNIT_SPACE}mV`);
  });
});
