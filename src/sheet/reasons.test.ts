// The reason behind a number of the sensitivities: the parts of the change, what moves each part, and what is left.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { sizeDevice } from '../device';
import { fixTable } from '../series';
import type { DeviceTable } from '../types';
import { evaluateSheet } from './eval';
import type { FileSheet } from './file';
import { settings, wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { sheet, table, transistorAt } from './library.fixtures';
import type { LinedSheet } from './lines';
import { reasonIn, sheetReason, type ReasonAsked, type SheetReason } from './reasons';
import { openChoices, sheetSensitivities, type SensitivityOptions } from './sensitivity';
import { SIDES, solvedValuesIn, withParams, type Side } from './types';

const devices: Record<string, DeviceTable> = { n: table, p: signedMirrorDemo(table) };
const resolve = Object.assign((name: string) => devices[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const reasonFor = (
  doc: LinedSheet,
  param: string,
  of: ReasonAsked['of'],
  { side = 'more', ...options }: Omit<SensitivityOptions, 'params'> & { side?: Side } = {},
): SheetReason | undefined => sheetReason(doc, table, resolve, { param, side, of }, options);

/** The names of each part. */
const namesOf = ({ parts }: SheetReason): string[][] =>
  parts.map(({ of }) => of.map(({ name }) => name));
const partNamed = ({ parts }: SheetReason, name: string) =>
  parts.find(({ of }) => of.some((x) => x.name === name))!;

const fiveT = sheet('otas/five-transistor-ota.json');

describe('the parts of a change', () => {
  /** The quantities of the four transistors at the output, from a whole run. */
  type Ota = Record<'in' | 'inr' | 'ld' | 'ldr', Record<string, number>>;
  const param = 'gm_id_ld';
  const { value } = fiveT.params.find(({ name }) => name === param)!;
  const at = (x: number, near?: Readonly<Record<string, number>>) =>
    evaluateSheet(withParams(fiveT, { [param]: x }), table, resolve, { settings, near });
  const shown = at(value);
  const quantitiesIn = (res: typeof shown): Ota => {
    const of = (name: string) => transistorAt(res, name).values;
    return { in: of('in'), inr: of('inr'), ld: of('ld'), ldr: of('ldr') };
  };
  const near = solvedValuesIn(shown);
  const own = quantitiesIn(shown);
  const at1 = { more: at(1.01 * value, near), less: at(0.99 * value, near) };
  /** The gain by its equations. */
  const gain = ({ in: a, inr: b, ld, ldr }: Ota): number => {
    const Ai = ld.gm / (ldr.gm + ldr.gds + b.gds);
    return (b.gm * Ai + a.gm) / 2 / (ld.gds + (a.gds * (1 + Ai)) / 2);
  };
  /** The gain of a design where some transistors have one quantity from another design. */
  const withFrom = (from: Ota, names: readonly (keyof Ota)[], key: string, of: Ota): number =>
    gain(
      names.reduce((all, name) => {
        return { ...all, [name]: { ...all[name], [key]: from[name][key] } };
      }, of),
    );

  describe.each(SIDES)('for 1 %% %s', (side) => {
    const there = quantitiesIn(at1[side]);
    const reason = reasonFor(fiveT, param, { result: 'Av' }, { settings, side })!;

    it('are each the mean of what the equations give where this part moves first and where it moves last', () => {
      expect(gain(own)).toBeCloseTo(reason.result.value, 6);
      expect(reason.parts.length).toBeGreaterThan(1);
      for (const { of, moves } of reason.parts) {
        const names = of.map(({ name }) => name.split('.')[0] as keyof Ota);
        const key = of[0].name.split('.')[1];
        const first = withFrom(there, names, key, own) - gain(own);
        const last = gain(there) - withFrom(own, names, key, there);
        expect(moves / ((first + last) / 2)).toBeCloseTo(1, 3);
        for (const [i, { change }] of of.entries())
          expect(change / (there[names[i]][key] - own[names[i]][key])).toBeCloseTo(1, 3);
      }
    });

    it('have causes that are each one read of the table', () => {
      const part = partNamed(reason, 'ld.gds');
      const read = (over: Record<string, number>): number => {
        const { L, vds, vsb, gm_id, id }: Record<string, number> = { ...own.ld, ...over };
        return sizeDevice({ table: fixTable(devices.p, { vds, vsb }), L, gm_id, id }).quantities
          .gds;
      };
      expect(part.causes!.length).toBeGreaterThan(0);
      for (const { key, changes } of part.causes!)
        expect(changes[0] / (read({ [key]: there.ld[key] }) - read({}))).toBeCloseTo(1, 2);
    });
  });
});

/** The sum of what the parts do. */
const together = ({ parts }: SheetReason): number =>
  parts.reduce((sum, { moves }) => sum + moves, 0);

const choice = (name: string, value: number) => ({ name, owner: 'choice' as const, value });
const fileOf = (of: Partial<FileSheet>): LinedSheet =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...of });
/** A sheet with typed values and equations only. */
const equations = (values: Record<string, number>, of: Record<string, string>): LinedSheet =>
  fileOf({
    params: Object.entries(values).map(([name, value]) => choice(name, value)),
    equations: Object.entries(of).map(([name, expr]) => ({ name, expr })),
  });

describe('the change that a reason explains', () => {
  it.each([
    'mirrors-bias/cascode-current-mirror',
    'otas/current-mirror-ota',
    'stages/source-follower',
  ])('is the number of the tab: %s', (path) => {
    const doc = sheet(`${path}.json`);
    let count = 0;
    for (const { entry, step } of openChoices(doc, table, resolve, {})) {
      const { param, results, checks } = entry();
      const numbers = [
        ...results.map((r) => [{ result: r.name }, r] as const),
        ...checks.map((c) => [{ check: c.id }, c] as const),
      ];
      for (const side of SIDES) {
        const there = step!(side);
        if (!there || 'why' in there) continue;
        for (const [of, changes] of numbers) {
          const { changePct } = changes[side];
          if (changePct === undefined) continue;
          count += 1;
          const where = `${JSON.stringify(of)} for 1 % ${side} of ${param}`;
          const reason = reasonIn(there, of)!;
          expect(reason, where).toBeDefined();
          const { value, change } = reason.result;
          expect((100 * change) / value, where).toBeCloseTo(changePct, 9);
          expect((together(reason) + reason.rest) / value, where).toBeCloseTo(change / value, 12);
        }
      }
    }
    expect(count).toBeGreaterThan(40);
  });

  it('is the one to the next longer length, or to the next shorter one', () => {
    const next = { more: 1e-6, less: 0.5e-6 };
    const nextLengths = new Map([['L_ld', next]]);
    const [{ results }] = sheetSensitivities(fiveT, table, resolve, {
      ...{ params: ['L_ld'], nextLengths },
    });
    const gain = results.find(({ name }) => name === 'Av')!;
    for (const side of SIDES) {
      const reason = reasonFor(fiveT, 'L_ld', { result: 'Av' }, { nextLengths, side })!;
      const { choice, result, parts } = reason;
      expect(choice.value + choice.change).toBeCloseTo(next[side], 15);
      expect((100 * result.change) / result.value).toBeCloseTo(gain[side].changePct!, 9);
      expect(parts[0].of[0].name).toBe('ld.gds');
    }
    const ended = { nextLengths: new Map([['L_ld', { ...next, more: 'table' as const }]]) };
    expect(reasonFor(fiveT, 'L_ld', { result: 'Av' }, ended)).toBeUndefined();
  });

  it('is that of the sized design where the requirement is read at an end of the operating range', () => {
    const points = new Map([['gain-spec', { rangeEnd: 'CM_dc=lo' }]]);
    const [{ pointChecks }] = sheetSensitivities(fiveT, table, resolve, {
      ...{ params: ['I_tail'], points },
    });
    const { changePct } = pointChecks[0].more;
    const { result } = reasonFor(fiveT, 'I_tail', { check: 'gain-spec' }, { points })!;
    expect((100 * result.change) / result.value).toBeCloseTo(changePct!, 9);
    const atDesign = reasonFor(fiveT, 'I_tail', { check: 'gain-spec' })!;
    expect(result.value).not.toBeCloseTo(atDesign.result.value, 3);
  });

  it('names a size of the sized design by its transistor', () => {
    const points = new Map([['offset-spec', { rangeEnd: 'CM_dc=hi' }]]);
    const reason = reasonFor(fiveT, '__in__gm_id', { check: 'offset-spec' }, { points })!;
    expect(namesOf(reason)).toContainEqual(['in.W']);
    expect(partNamed(reason, 'in.W').of[0]).toMatchObject({ unit: 'm' });
  });

  it('is asked for by the names of the file, and has them', () => {
    const byFile = reasonFor(fiveT, 'in.gm_id', { result: 'in.gm' })!;
    expect(byFile).toEqual(reasonFor(fiveT, '__in__gm_id', { result: 'in__gm' }));
    const region = reasonFor(fiveT, 'in.gm_id', { check: 'ld.region' })!;
    expect([byFile, region].map(({ result }) => result.name)).toEqual(['in.gm', 'abs(ld.vds)']);
    expect(JSON.stringify([byFile, region])).not.toContain('__');
  });

  it('is none where the sheet has no such number', () => {
    const absStep = 1e-3;
    const zero = equations({ a: 0 }, { y: '1 + a' });
    expect(reasonFor(zero, 'a', { result: 'y' }, { absStep })).toBeUndefined();
    expect(reasonFor(fiveT, 'I_tail', { result: 'no_such' })).toBeUndefined();
    expect(reasonFor(fiveT, 'I_tail', { check: 'no-such' })).toBeUndefined();
    expect(reasonFor(fiveT, 'no_such', { result: 'Av' })).toBeUndefined();
    expect(
      reasonFor(equations({ a: 1 }, { y: 'sqrt(1 - a)' }), 'a', { result: 'y' }),
    ).toBeUndefined();
  });
});

describe('the share of a part', () => {
  const shareIn = (values: Record<string, number>, of: Record<string, string>, param: string) => {
    const reason = reasonFor(equations(values, of), param, { result: 'y' })!;
    return partNamed(reason, param).share;
  };
  const values = { a: 1, b: 3, c: 2 };

  it('is what it is of the sum that it goes into', () => {
    expect(shareIn(values, { y: 'c/(a + b)' }, 'a')).toEqual({ in: 'y', of: 0.25 });
    expect(shareIn(values, { g: 'a + b', y: 'c/g' }, 'a')).toEqual({ in: 'g', of: 0.25 });
    expect(shareIn(values, { y: 'c/(-a - b)' }, 'a')).toEqual({ in: 'y', of: 0.25 });
    expect(shareIn(values, { y: 'a^2 + b^2' }, 'a')).toEqual({ in: 'y', of: 0.1 });
  });

  it('is absent where it would not say how much the part can do', () => {
    // A difference can be close to zero.
    expect(shareIn(values, { y: 'b - a' }, 'a')).toBeUndefined();
    // A plain number is no quantity of the circuit.
    expect(shareIn(values, { y: '1 + a' }, 'a')).toBeUndefined();
    // The part of the inner sum is not the part of the result.
    expect(shareIn(values, { y: 'c + 1/(a + b)' }, 'a')).toBeUndefined();
    // It acts outside the sum too.
    expect(shareIn(values, { y: 'a/(a + b)' }, 'a')).toBeUndefined();
    // It is the whole sum.
    expect(shareIn(values, { y: 'a + 2*a' }, 'a')).toBeUndefined();
  });
});

describe('what a change comes down to', () => {
  it('is one part and its share of a sum, with the larger ones beside it', () => {
    const reason = reasonFor(equations({ a: 1, b: 9 }, { y: 'a + b' }), 'a', { result: 'y' })!;
    expect(reason.inShort).toEqual({ kind: 'share', part: reason.parts[0] });
    expect(namesOf(reason)).toEqual([['a'], ['b']]);
    expect(reason.parts[1]).toMatchObject({ moves: 0, share: { of: 0.9 } });
  });

  it.each([
    // More current is more gm and less output resistance.
    ['stages/cascode-cs-amp', 'I_bias', 'Av', 'in.gm', 'load.gds'],
    // A larger K raises the current of the output and its target.
    ['mirrors-bias/simple-mirror', 'K', 'err_max', 'K', 'out.id'],
  ])('is two parts that nearly cancel: %s', (path, param, result, larger, smaller) => {
    const reason = reasonFor(sheet(`${path}.json`), param, { result })!;
    const [more, less] = [larger, smaller].map((name) => partNamed(reason, name));
    expect(reason.parts).toEqual([more, less]);
    expect(reason.inShort).toEqual({ kind: 'against', more, less });
  });

  it('is left out where three parts count', () => {
    const doc = sheet('stages/cs-amp-current-source-load.json');
    const reason = reasonFor(doc, 'gbw_margin', { result: 'Av' })!;
    expect(namesOf(reason).flat().sort()).toEqual(['gbw_margin', 'in.gds', 'load.gds']);
    expect(reason.inShort).toBeUndefined();
  });

  it('is left out where one part moves the result and is of no sum', () => {
    const reason = reasonFor(equations({ a: 2 }, { y: 'a^2' }), 'a', { result: 'y' })!;
    expect(reason.parts).toHaveLength(1);
    expect(reason.inShort).toBeUndefined();
  });
});

describe('the parts and the causes in a circuit', () => {
  const doc = fileOf({
    params: [choice('I', 2e-5), choice('g', 15), choice('gp', 10), choice('Lp', 1e-6)],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 'g' },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 'Lp', gm_id: 'gp' },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 'Lp', W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I' },
    ],
    equations: [
      { name: 'gm', expr: '(M1.gm + M2.gm)/2' },
      { name: 'go', expr: 'M2.gds + M4.gds' },
      { name: 'gx', expr: 'M3.gds' },
      { name: 'g1', expr: 'M1.gds' },
      { name: 'load', expr: 'M3.W*M4.gds' },
      { name: 'root', expr: 'sqrt(M1.id - 0.995*M1.gm/M1.gm_id)*M1.gds' },
      { name: 'ratio', expr: 'M2.W/M5.W' },
      { name: 'alias', expr: 'go' },
      { name: 'Av', expr: 'gm/alias' },
    ],
  });
  const why = (param: string, result: string): SheetReason => reasonFor(doc, param, { result })!;

  it('put two equal currents in one part, where the smaller of the two gives the result', () => {
    const doc = sheet('otas/current-mirror-ota.json');
    const nextLengths = new Map([['L_tail', { more: 1e-6, less: 'table' as const }]]);
    const slewRate = reasonFor(doc, 'L_tail', { result: 'SR' }, { nextLengths })!;
    expect(namesOf(slewRate)).toEqual([['moutp.id', 'moutn.id']]);
    const { result, rest } = slewRate;
    expect(result.change).toBeGreaterThan(0);
    expect(Math.abs(rest / result.change)).toBeLessThan(1e-6);
  });

  it('divide in equal halves what two parts do only together', () => {
    const nextLengths = new Map([['Lp', { more: 2e-6, less: 'table' as const }]]);
    const reason = reasonFor(doc, 'Lp', { result: 'load' }, { nextLengths })!;
    const [W, gds] = ['M3.W', 'M4.gds'].map((name) => partNamed(reason, name));
    const [[a, da], [b, db]] = [W, gds].map(({ of: [x] }) => [x.value, x.change]);
    const both = da * db;
    expect(W.moves / (da * b + both / 2)).toBeCloseTo(1, 9);
    expect(gds.moves / (a * db + both / 2)).toBeCloseTo(1, 9);
    const { result, rest } = reason;
    expect(Math.abs(both / result.change)).toBeGreaterThan(0.1);
    expect(Math.abs(rest / result.change)).toBeLessThan(1e-9);
  });

  it('are listed beside a part that has no number where it changes alone', () => {
    // With 1 % less current and the same gm, the root is of a negative number.
    const reason = reasonFor(doc, 'I', { result: 'root' }, { side: 'less' })!;
    expect(namesOf(reason)).toEqual([['M1.gds']]);
    expect(reason.rest).toBeCloseTo(reason.result.change - reason.parts[0].moves, 12);
  });

  it('put the same quantity of matched transistors in one part', () => {
    expect(namesOf(why('g', 'gm'))).toEqual([['M1.gm', 'M2.gm']]);
    // The two of the output do not match.
    expect(why('Lp', 'go').parts.every(({ of }) => of.length === 1)).toBe(true);
  });

  it('name the equations that the parts stand in, without one that only passes a value on', () => {
    const equationsIn = (param: string): string[] =>
      why(param, 'Av').equations.map(({ name }) => name);
    expect(equationsIn('I')).toEqual(['Av', 'go', 'gm']);
    // Only the output conductance moves.
    expect(equationsIn('Lp')).toEqual(['go']);
  });

  it('follow a width that a transistor copies', () => {
    expect(namesOf(why('g', 'ratio'))).toEqual([['M1.W']]);
  });

  it('name no drain voltage for a diode, because its gate sets it', () => {
    const causes = (result: string, name: string): string[] =>
      partNamed(why('gp', result), name).causes!.map(({ key }) => key);
    // The gate of M3 moves the drain of M1 too.
    expect(why('gp', 'gx').parts[0].of[0].change).not.toBe(0);
    expect(causes('gx', 'M3.gds')).not.toContain('vds');
    expect(causes('g1', 'M1.gds')).toContain('vds');
  });

  it('do not give the choice as the only cause', () => {
    expect(why('g', 'M1__gm').parts[0].causes).toEqual([]);
  });

  it('have the asked quantity itself where no equation gives it', () => {
    const reason = why('g', 'V(tail)');
    expect(reason.equations).toEqual([]);
    expect(namesOf(reason)).toEqual([['V(tail)']]);
    expect(reason.parts[0].moves).toBe(reason.result.change);
    // The table does not tell what moves a node voltage.
    expect(reason.parts[0].causes).toBeUndefined();
  });
});
