// An old sheet with names that the new file can't have: the converted sheet reads without a finding, it
// gives the numbers of the old one, and the report lists each new name.

import { describe, expect, it } from 'vitest';
import { evaluateSheet } from '../../eval';
import { relErr, table } from '../../library.fixtures';
import { readSheet } from '../read';
import { convertSheet } from './convert';
import { OLDER_LIBRARY as LIBRARY, wholeOlder } from './older.fixtures';
import type { OldBlock, OldSheet } from './oldsheet';

/** The value with another text for each one that is `from`, also where it is a key. */
const withText = <T>(x: T, from: string, to: string): T =>
  JSON.parse(JSON.stringify(x).replaceAll(`"${from}"`, `"${to}"`)) as T;

/** The results of a converted sheet, and the report on its names. */
function resultsOf(old: OldSheet) {
  const { file, report } = convertSheet(old, { library: LIBRARY });
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return { report, values: evaluateSheet(lines!, table).values };
}

/** Converts a sheet and compares each result with that of `same`, the same sheet with names that a file can
 *  have. Gives the new names. */
function newNamesOf(old: OldSheet, same: OldSheet): string[] {
  const { report, values } = resultsOf(old);
  const { values: legal } = resultsOf(same);
  const renamed = report.renamed.filter((x) => x.kind === 'value' && x.sheet === undefined);
  const results = old.equations.map(({ name }, i) => {
    const now = renamed.find((x) => x.from === name)?.to ?? name;
    return [name, legal[same.equations[i].name], values[now]] as const;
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
  const ota = (): OldSheet => wholeOlder('otas/five-transistor-ota');
  const gate = (over: (doc: OldSheet) => void): OldSheet => {
    const doc = wholeOlder('stages/common-gate');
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
    expect(newNamesOf(withText(ota(), 'mir', from), ota())).toEqual([`node ${from} is ${to}`]);
  });

  it('keeps every name of a sheet without one', () => {
    expect(newNamesOf(ota(), ota())).toEqual([]);
  });

  it.each([
    ['R-1', 'R_1'],
    ['1', 'R1'],
    ['CL', 'CL_2'],
  ])('calculates with a resistor %s beside a capacitor CL', (from, to) => {
    const named = (resistor: string) =>
      gate(({ elements }) => {
        Object.assign(elements![0], { name: resistor });
        Object.assign(elements![1], { name: 'CL' });
      });
    expect(newNamesOf(named(from), named('R'))).toEqual([`part ${from} is ${to}`]);
  });

  it('gives a component the name of no transistor', () => {
    const having = (name: string): OldSheet => {
      const doc = ota();
      doc.elements!.push({ name, kind: 'C', between: ['out', 'gnd'], value: 1e-12 });
      return doc;
    };
    expect(newNamesOf(having('in'), having('C9'))).toEqual(['part in is in_2']);
    // The transistor of such a sheet has no name yet.
    const doc = gate(({ elements }) => void (elements![0].name = 'M1'));
    expect(
      newNamesOf(
        doc,
        gate(() => {}),
      ),
    ).toEqual([]);
  });

  it('calculates with a value or an equation, and with what reads it', () => {
    const named = (a: string, b: string, y: string) =>
      gate(({ params, equations }) => {
        params.push({ name: a, value: 2 }, { name: b, value: 3 }, { name: 'a_b', value: 5 });
        equations.push({ name: y, expr: `gm*${a}` }, { name: 'y', expr: `${b}*a_b*gm` });
      });
    expect(newNamesOf(named('a__b', 'find', 'A-0'), named('p', 'q', 'A0'))).toEqual([
      'value a__b is a_b_2',
      'value find is find_2',
      'value A-0 is A_0',
    ]);
  });

  it('calculates with a block', () => {
    const doc = withText(ota(), 'inr', 'not');
    const renamed = JSON.parse(JSON.stringify(doc).replaceAll('inr__', 'not__')) as OldSheet;
    expect(newNamesOf(renamed, ota())).toEqual(['part not is xnot']);
  });

  it('calculates with a port and a value of the sheet of a block', () => {
    const named = (supply: string, current: string): OldSheet => {
      const doc = ota();
      const bias = doc.blocks!.find((b) => b.name === 'bias') as Required<OldBlock>;
      bias.doc = withText(withText(bias.doc, 'vdd', supply), 'I_ref', current);
      bias.doc.provides!.push(current);
      bias.params = withText(bias.params, 'I_ref', current);
      bias.ports = { [supply]: 'vdd', vb: 'vbn' };
      doc.equations.push({ name: 'I_in', expr: `2*bias__${current}` });
      return doc;
    };
    const name = 'mirrors-bias/nmos-bias-reference';
    expect(newNamesOf(named('vdd-1', 'I__ref'), named('vdd', 'I_ref'))).toEqual([
      `${name}: value I__ref is I_ref`,
      `${name}: node vdd-1 is vdd_1`,
    ]);
  });
});
