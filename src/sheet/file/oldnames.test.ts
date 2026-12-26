// An old sheet with names that the new file can't have: the converted sheet reads without a finding, it
// gives the numbers of the old one, and the report lists each new name.

import { describe, expect, it } from 'vitest';
import { evaluateLines } from '../eval';
import { runTrial as runSheet } from '../trial.fixtures';
import { relErr, table } from '../library.fixtures';
import { buildSheetRefIndex, resolveSheetRefs } from '../resolve';
import type { SheetBlock, SheetDoc } from '../types';
import { convertSheet } from './convert';
import { OLDER_LIBRARY as LIBRARY } from './older.fixtures';
import { readSheet } from './read';

const REFS = buildSheetRefIndex([...LIBRARY].map(([path, doc]) => ({ path, doc })));

/** An older sheet of the library with everything of its blocks in it, free to change. */
const free = (path: string): SheetDoc =>
  structuredClone(resolveSheetRefs(LIBRARY.get(path)!, REFS).doc);

/** The value with another text for each one that is `from`, also where it is a key. */
const withText = <T>(x: T, from: string, to: string): T =>
  JSON.parse(JSON.stringify(x).replaceAll(`"${from}"`, `"${to}"`)) as T;

/** Converts a sheet and compares each result with the one of the old sheet. Gives the new names. */
function newNamesOf(old: SheetDoc): string[] {
  const { file, report } = convertSheet(old, { library: LIBRARY });
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  const [was, is] = [runSheet(old, table), evaluateLines(lines!, table)];
  const values = report.renamed.filter((x) => x.kind === 'value' && x.sheet === undefined);
  const results = old.equations.map(({ name }) => {
    const now = values.find((x) => x.from === name)?.to ?? name;
    return [name, was.values[name], is.values[now]] as const;
  });
  expect(results.length).toBeGreaterThan(3);
  for (const [name, a, b] of results) {
    expect(a, name).toBeTypeOf('number');
    expect(relErr(b, a), name).toBeLessThan(1e-5);
  }
  return report.renamed.map(
    ({ sheet, kind, from, to }) => `${sheet ? `${sheet}: ` : ''}${kind} ${from} is ${to}`,
  );
}

describe('an old sheet with a name that the new file cannot have', () => {
  const ota = (): SheetDoc => free('otas/five-transistor-ota');
  const gate = (over: (doc: SheetDoc) => void): SheetDoc => {
    const doc = free('stages/common-gate');
    over(doc);
    return doc;
  };

  it.each([
    ['mir-1', 'mir_1'],
    ['mir 1', 'mir_1'],
    ['m.1', 'm_1'],
    ['m__1', 'm_1'],
    ['1m', 'n1m'],
    ['or', 'nor'],
    ['gnd!', 'gnd_2'],
    ['out!', 'out_2'],
  ])('calculates with a node %s', (from, to) => {
    expect(newNamesOf(withText(ota(), 'mir', from))).toEqual([`node ${from} is ${to}`]);
  });

  it('keeps every name of a sheet without one', () => {
    expect(newNamesOf(ota())).toEqual([]);
  });

  it.each([
    ['R-1', 'R_1'],
    ['1', 'R1'],
    ['CL', 'CL_2'],
  ])('calculates with a resistor %s beside a capacitor CL', (from, to) => {
    const doc = gate(({ elements }) => {
      Object.assign(elements![0], { name: from });
      Object.assign(elements![1], { name: 'CL' });
    });
    expect(newNamesOf(doc)).toEqual([`part ${from} is ${to}`]);
  });

  it('gives a component the name of no transistor', () => {
    const doc = ota();
    doc.elements!.push({ name: 'in', kind: 'C', between: ['out', 'gnd'], value: 1e-12 });
    expect(newNamesOf(doc)).toEqual(['part in is in_2']);
    // The transistor of such a sheet has no name yet.
    expect(newNamesOf(gate(({ elements }) => void (elements![0].name = 'M1')))).toEqual([]);
  });

  it('calculates with a value or an equation, and with what reads it', () => {
    const doc = gate(({ params, equations }) => {
      params.push(
        { name: 'a__b', value: 2 },
        { name: 'find', value: 3 },
        { name: 'a_b', value: 5 },
      );
      equations.push({ name: 'A-0', expr: 'gm*a__b' }, { name: 'y', expr: 'find*a_b*gm' });
    });
    expect(newNamesOf(doc)).toEqual([
      'value a__b is a_b_2',
      'value find is find_2',
      'value A-0 is A_0',
    ]);
  });

  it('calculates with a block', () => {
    const doc = withText(ota(), 'inr', 'not');
    expect(newNamesOf(JSON.parse(JSON.stringify(doc).replaceAll('inr__', 'not__')))).toEqual([
      'part not is xnot',
    ]);
  });

  it('calculates with a port and a value of the sheet of a block', () => {
    const doc = ota();
    const bias = doc.blocks!.find((b) => b.name === 'bias') as Required<SheetBlock>;
    bias.doc = withText(withText(bias.doc, 'vdd', 'vdd-1'), 'I_ref', 'I__ref');
    bias.doc.provides!.push('I__ref');
    bias.params = withText(bias.params, 'I_ref', 'I__ref');
    bias.ports = { 'vdd-1': 'vdd', vb: 'vbn' };
    doc.equations.push({ name: 'I_in', expr: '2*bias__I__ref' });
    const name = 'mirrors-bias/nmos-bias-reference';
    expect(newNamesOf(doc)).toEqual([
      `${name}: value I__ref is I_ref`,
      `${name}: node vdd-1 is vdd_1`,
    ]);
  });
});
