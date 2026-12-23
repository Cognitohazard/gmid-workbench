// The check of the units of a sheet: a warning where they do not agree, and the list of what could
// not be checked. Neither changes a value or a verdict.

import { describe, expect, it } from 'vitest';
import { REFS, loadLibrary, sheet, table } from './library.fixtures';
import { resolvedSheet, runSheet, validateSheet } from './index';
import { cloneDoc, type SheetDoc } from './types';
import { unitsNotChecked, unitsNotCheckedText } from './units';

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
    expect(unitsNotChecked(doc)).toEqual([]);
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
    expect(wrong.feasible).toBe(right.feasible);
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
    expect(unitsNotChecked(doc)).toEqual([]);
  });

  it('is calculated for an equation, so a later equation is still checked', () => {
    const doc = plain({ name: 'r', expr: 'V1/I1' }, { name: 'bad', expr: 'r + V1', unit: 'V' });
    expect(warned(doc)).toEqual([['bad', 'bad adds Ω and V']]);
  });

  it('is the case for a unit that the check does not know', () => {
    const doc = plain({ name: 'a', expr: 'V1', unit: 'widgets' });
    expect(warned(doc)).toEqual([]);
    expect(unitsNotChecked(doc)).toEqual([{ name: 'a', path: '', without: ['a'] }]);
  });

  it('gives the path of the block that writes the expression', () => {
    const doc = ota((d) => {
      const small = block(d, 'in').doc!;
      small.params.push({ name: 'n', value: 1 });
      small.equations.push({ name: 'x', expr: 'gm*n', unit: 'A' });
    });
    expect(unitsNotChecked(doc)).toEqual([{ name: 'x', path: 'in', without: ['n'] }]);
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
