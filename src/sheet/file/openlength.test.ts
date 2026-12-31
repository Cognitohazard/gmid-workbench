// A length that a sheet file leaves open. The search from the requirements finds one, as it does in the
// earlier form. The rows of the library sheets compare the two forms.

import { describe, expect, it } from 'vitest';
import { runConditions } from '../../corners';
import { findLength, foundFor, foundIsCurrent, searchLength, withFindResult } from '../../find';
import { lineText, standardProblems, targetsBetweenLengths, verdictReason } from '../describe';
import { runSheet } from '../index';
import { table, wholeFile } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import type { SheetResult } from '../types';
import { requireInstead } from './change';
import { amplifier } from './file.fixtures';
import type { FileParam, FileSheet } from './form';
import { readSheet } from './read';
import { device } from './sized.fixtures';
import { split } from './split';

const [TT, SS] = device.keys;
const noOther = (): undefined => undefined;

type Over = Parameters<typeof amplifier>[0];

/** The amplifier with some of its values left to the tool. */
const open = (names: readonly string[], over: Over = {}): FileSheet => {
  const file = amplifier(over);
  const params = file.params!.map((p) => (names.includes(p.name) ? { ...p, value: 'find' } : p));
  return { ...file, params: params as FileParam[] };
};
const linesOf = (file: FileSheet): LinedSheet => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return lines!;
};
const lineOf = (file: FileSheet, name = 'L_in') =>
  linesOf(file).params.find((p) => p.name === name)!;
const search = (sheet: LinedSheet, keys = [TT]) =>
  findLength(sheet, device, keys, noOther, undefined, TT);
const run = (lines: LinedSheet): SheetResult =>
  runConditions(lines, device, [TT], noOther, TT)[0].result!;
const reasons = (file: FileSheet): string[] => {
  const { verdict, items } = run(linesOf(file));
  expect(verdict!.verdict).toBe('undetermined');
  const [head, ...rest] = verdictReason(verdict!, items).map(lineText);
  expect(head).toBe('The statements of the sheet do not determine one design.');
  return rest;
};

/** A second length: that of the load. */
const LOAD: Over = {
  params: [...amplifier().params!, { name: 'L_ld', owner: 'choice', value: 5e-7, unit: 'm' }],
  transistors: amplifier().transistors!.map((t) => (t.name === 'M2' ? { ...t, L: 'L_ld' } : t)),
};

describe('an open length in the lines of a sheet file', () => {
  it('is searched from the short end, or from the end that the goal names', () => {
    expect(lineOf(open(['L_in']))).toMatchObject({ prefer: 'min', range: { min: 1.8e-7 } });
    expect(lineOf(open(['L_in']))).not.toHaveProperty('open');
    expect(lineOf(open(['L_in'], { goal: { min: 'L_in' } })).prefer).toBe('min');
    const longest = readSheet(open(['L_in'], { goal: { max: 'L_in' } }));
    expect(longest.notYet).toEqual([]);
    expect(longest.lines!.params.find((p) => p.name === 'L_in')!.prefer).toBe('max');
    expect(longest.lines!.goal).toEqual({ length: 'L_in' });
  });

  it('is searched from the short end where the sheet has no goal', () => {
    const { lines, notYet } = readSheet(open(['L_in'], { goal: 'none' }));
    expect(notYet).toEqual([]);
    expect(lines!.goal).toBe('none');
    expect(lines!.params.find((p) => p.name === 'L_in')!.prefer).toBe('min');
  });

  it.each([[{ min: 'M1.W' }], [{ max: '2*L_in' }], [{ min: 'I1' }]])(
    'keeps the message for another goal: %j',
    (goal) => {
      const messages = readSheet(open(['L_in'], { goal })).notYet.map((x) => x.message);
      expect(messages).toEqual(['The tool does not calculate with goal yet.']);
    },
  );

  it('keeps the message for a goal on another length that the search moves', () => {
    const later = ['The tool does not calculate with goal yet.'];
    const messages = (file: FileSheet) => readSheet(file).notYet.map((x) => x.message);
    // The requirement gives the second length, so the search finds the first one.
    const tied = open(['L_in', 'L_ld'], { ...LOAD, required: { L_ld: '2*L_in' } });
    expect(lineOf(tied)).toMatchObject({ prefer: 'min' });
    expect(messages(tied)).toEqual([]);
    expect(messages({ ...tied, goal: { max: 'L_ld' } })).toEqual(later);
    expect(messages({ ...tied, goal: { max: 'L_in' } })).toEqual([]);
    const twice = (LOAD.params as FileParam[]).map((p) =>
      p.name === 'L_ld' ? { ...p, value: '2*L_in' } : p,
    );
    const follows = open(['L_in'], { ...LOAD, params: twice as FileParam[] });
    expect(messages({ ...follows, goal: { max: 'L_ld' } })).toEqual(later);
    // With the first length typed there is no search, and so nothing that the goal could change.
    const typed = open(['L_ld'], { ...LOAD, required: { L_ld: '2*L_in' }, goal: { max: 'L_ld' } });
    expect(messages(typed)).toEqual([]);
    expect(run(linesOf(typed)).verdict!.verdict).toBe('compliant');
  });

  it('leaves the goal without effect once the length is typed', () => {
    const { lines, notYet } = readSheet(open([], { goal: { max: 'L_in' } }));
    expect(notYet).toEqual([]);
    expect(run(lines!).verdict!.verdict).toBe('compliant');
    // The goal is about the other length, so this one is searched from its short end.
    const other = open(['L_ld'], { ...LOAD, goal: { max: 'L_in' } });
    expect(lineOf(other, 'L_ld').prefer).toBe('min');
  });

  it('has what the file says was found for it', () => {
    const found = { for: 'some inputs', values: { L_in: 3e-7 } };
    expect(lineOf(open(['L_in'], { found })).found).toEqual({ value: 3e-7, for: 'some inputs' });
    expect(lineOf(open(['L_in'], { found: { for: '', values: {} } }))).not.toHaveProperty('found');
    // A typed length is the designer's, whatever was found before.
    expect(lineOf(open([], { found }))).toMatchObject({ value: 5e-7 });
    expect(lineOf(open([], { found }))).not.toHaveProperty('prefer');
  });

  it('is not searched where a statement gives it, or while something is missing', () => {
    const given = lineOf(open(['L_in'], { required: { 'M1.vgs': 0.6 } }));
    expect(given).toMatchObject({ open: 'find' });
    expect(given).not.toHaveProperty('prefer');
    const params = open(['L_in']).params!.filter((p) => p.name !== 'I1');
    const missing: FileParam = { name: 'I1', owner: 'choice', unit: 'A' };
    expect(lineOf(open([], { params: [...params, missing] }))).not.toHaveProperty('prefer');
  });

  it('can be only one', () => {
    const text = (l: string): string => l.replace(/\s/g, ' ');
    const two = reasons(open(['L_in', 'L_ld'], LOAD)).map(text);
    expect(two).toEqual([
      'L_in and L_ld are open, and the tool can find only one of them.',
      'Type the other.',
    ]);
    const typed = ['M1', 'M2'].map((name) => ({
      name: `L_${name}`,
      owner: 'choice',
      value: 'find',
    }));
    const file = amplifier();
    expect(
      reasons({
        ...file,
        params: [...file.params!.filter((p) => p.name !== 'L_in'), ...typed] as FileParam[],
        transistors: file.transistors!.map((t) => ({ ...t, L: `L_${t.name}` })),
      }).map(text),
    ).toEqual([
      'L of M1 and L of M2 are open, and the tool can find only one of them.',
      'Type the other.',
    ]);
    for (const l of two) expect(standardProblems(l), l).toEqual([]);
  });

  it('does not hide another value that nothing gives', () => {
    expect(reasons(open(['L_in', 'gm_id_in']))[0]).toMatch(
      /^No statement gives gm_id_in and V\(in\), /,
    );
  });

  it('inside a block has to be typed, and the message names the block', () => {
    const { params: _, ...inner } = amplifier();
    const params = open(['L_in']).params!;
    const file = {
      formatVersion: 3,
      title: 'stage in a block',
      imposed: { vdd: 1.8, out: 0.9, in: 'find', vb: 'find' },
      blocks: [{ name: 'a', ref: 'stage', ports: { vdd: 'vdd', in: 'in', vb: 'vb', out: 'out' } }],
      sheets: [{ name: 'stage', sheet: { ...inner, params } }],
      equations: [],
      checks: [],
    } as unknown as FileSheet;
    const lines = linesOf(file);
    expect(search(lines).length).toBeUndefined();
    expect(reasons(file)).toEqual([
      'No statement gives L_in of a, and the tool does not pick a value from the requirements yet.',
      'Give it a value, or a statement that sets it.',
    ]);
  });
});

describe('the search on a sheet file', () => {
  it('finds a length that passes, and the next shorter one of the table fails a requirement', () => {
    const lines = linesOf(open(['L_in']));
    const found = search(lines).length!;
    expect(found.value).toBe(5e-7);
    expect(found.by).toMatchObject({ id: 'gain' });
    const at = (L: number): string =>
      run(
        linesOf(
          amplifier({
            params: amplifier().params!.map(
              (p) => (p.name === 'L_in' ? { ...p, value: L } : p) as FileParam,
            ),
          }),
        ),
      ).verdict!.verdict;
    expect(at(found.value!)).toBe('compliant');
    expect(at(1.8e-7)).toBe('non-compliant');
  });

  it('keeps what it found with the file until an input changes', () => {
    const lines = linesOf(open(['L_in']));
    const result = search(lines);
    const values = { L_in: result.length!.value! };
    const kept = linesOf(open(['L_in'], { found: { for: result.for, values } }));
    expect(kept.params).toEqual(withFindResult(lines, result).params);
    expect(run(kept).verdict!.verdict).toBe('compliant');
    const inputs = (l: LinedSheet, keys = [TT]): string => foundFor(l, device, keys, noOther, TT);
    expect(foundIsCurrent(kept, inputs(kept))).toBe(true);
    expect(foundIsCurrent(kept, inputs(kept, [TT, SS]))).toBe(false);
    const checks = [{ ...amplifier().checks![0], rhs: 20 }];
    const edited = linesOf(open(['L_in'], { checks, found: { for: result.for, values } }));
    expect(foundIsCurrent(edited, inputs(edited))).toBe(false);
    expect(search(edited).length!.value).toBeGreaterThan(values.L_in);
  });

  it('finds none where a requirement fails at each length', () => {
    const lines = linesOf(open(['L_in'], { checks: [{ ...amplifier().checks![0], rhs: 1e4 }] }));
    expect(run(lines).verdict!.verdict).toBe('undetermined');
    const result = search(lines);
    expect(result.length!.none).toMatchObject({ why: 'never', by: { id: 'gain' } });
    expect(run(withFindResult(lines, result)).verdict!.verdict).toBe('undetermined');
  });

  it('moves an equation that reads the length too', () => {
    const file = open(['L_in'], {
      equations: [...amplifier().equations!, { name: 'area', expr: 'L_in*M1.W', unit: 'm^2' }],
      checks: [
        ...amplifier().checks!,
        { id: 'long', kind: 'critical', lhs: 'L_in', op: '>=', rhs: '0.4u' },
      ],
    });
    const lines = linesOf(file);
    const result = search(lines);
    expect(result.length!).toMatchObject({ by: { id: 'long' } });
    expect(result.length!.value).toBe(5e-7);
    const { values } = run(withFindResult(lines, result));
    expect(values.area).toBeCloseTo(5e-7 * values.M1__W, 20);
  });

  it.each([
    ['L_ld', 1e-6, 5e-7],
    ['L_in', 1e-6, 5e-7],
  ])(
    'finds the shortest %s of a library amplifier that keeps the offset',
    (name, length, shorter) => {
      const file = wholeFile('otas/five-transistor-ota');
      const at = (value: number | 'find', goal?: FileSheet['goal']): LinedSheet =>
        linesOf({
          ...file,
          ...(goal && { goal }),
          params: file.params!.map((p) =>
            p.name === name
              ? { ...p, value }
              : p.name === 'vos_target'
                ? { ...p, value: 0.025 }
                : p,
          ) as FileParam[],
        });
      const found = search(at('find', { min: name })).length!;
      expect(found).toMatchObject({ value: length, by: { id: 'offset-spec' } });
      const failed = (value: number) => run(at(value)).verdict!.failed.map((f) => f.name);
      expect(failed(length)).toEqual([]);
      expect(failed(shorter)).toEqual(['offset-spec']);
    },
  );

  it('takes the lines, and says so for a whole file', () => {
    const file = open(['L_in']) as unknown as LinedSheet;
    const reason = 'Open the sheet file with openSheet, and give its lines.';
    expect(() => runSheet(file, table)).toThrow(reason);
    for (const f of [searchLength, findLength, foundFor])
      expect(() => f(file, device, [TT], noOther)).toThrow(reason);
  });
});

describe('an exact target with an open length', () => {
  // The gain is 14.1, 20.4, 25.9 and 31.1 at the four stored lengths.
  const exactly = (A0: number): FileSheet => open(['L_in'], { checks: [], required: { A0 } });

  it.each([20.4, 20.41])('takes the stored length that gives it to 0.1 %%: %s', (gain) => {
    const { verdict, values } = run(linesOf(exactly(gain)));
    expect(verdict!.verdict).toBe('compliant');
    expect(values.L_in).toBe(5e-7);
    expect(values.A0).toBeCloseTo(20.4, 9);
  });

  it('is not met between two stored lengths, and "at least" takes the next one that meets it', () => {
    const { sheet, design } = split(exactly(24));
    const { lines } = readSheet(sheet, design);
    const result = run(lines!);
    expect(result.values.L_in).toBeUndefined();
    expect(result.verdict!.verdict).toBe('undetermined');
    const reason = verdictReason(result.verdict!, result.items).map(lineText);
    expect(reason).toEqual([
      "A found L comes in steps, so A0 can't be exactly 24.",
      'Require at least 24.',
    ]);
    expect(reason.flatMap((said) => standardProblems(said))).toEqual([]);
    const [target, ...others] = targetsBetweenLengths(result);
    expect([target, others]).toEqual([{ name: 'A0', value: 24, text: '24' }, []]);

    const change = requireInstead({ sheet, design }, target.name, '>=');
    const { lines: after } =
      'pair' in change ? readSheet(change.pair.sheet, change.pair.design) : {};
    const { verdict, values } = run(withFindResult(after!, search(after!)));
    const most = requireInstead({ sheet, design }, target.name, '<=');
    expect('pair' in most && most.pair.design.requirements).toEqual({ A0_max: 24 });
    expect(verdict!.verdict).toBe('compliant');
    expect(values.L_in).toBe(1e-6);
  });

  it('with a name in the sheet is said as its number, and "at least" keeps the name', () => {
    const { params = [] } = open(['L_in']);
    const { sheet, design } = split(
      open(['L_in'], {
        params: [...params, { name: 'A_t', owner: 'spec', value: 24, unit: 'V/V' }],
        checks: [],
        required: { A0: 'A_t' },
      }),
    );
    const result = run(readSheet(sheet, design).lines!);
    const [reason] = verdictReason(result.verdict!, result.items).map(lineText);
    expect(reason).toBe("A found L comes in steps, so A0 can't be exactly 24.");
    const change = requireInstead({ sheet, design }, targetsBetweenLengths(result)[0].name, '>=');
    expect('pair' in change && change.pair.sheet).toMatchObject({
      params: expect.arrayContaining([expect.objectContaining({ name: 'A_t' })]) as unknown,
      checks: [{ kind: 'critical', lhs: 'A0', op: '>=', rhs: 'A_t' }],
    });
    expect('pair' in change && change.pair.sheet.required).toBeUndefined();
    expect('pair' in change && change.pair.design.values).toHaveProperty('A_t', 24);
  });

  it('that no length reaches keeps the reason that a longer one is needed', () => {
    const result = run(linesOf(exactly(1000)));
    expect(targetsBetweenLengths(result)).toEqual([]);
    expect(verdictReason(result.verdict!, result.items).map(lineText).join(' ')).toContain(
      'Load a table that holds a wider range of lengths.',
    );
  });
});
