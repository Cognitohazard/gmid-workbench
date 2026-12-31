// What differs between two sheet files, in the words of the Design tab.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { damage, example, numbersFrom } from '../../src/sheet/file/file.fixtures';
import { choicesHtml, differenceRows, type DifferenceRow, type Form } from './differences';
import { htmlPlain } from './labels';
import { pairOf } from './pairs.fixtures';

type FileSheet = sheetFile.FileSheet;

const ota = example('five-transistor-ota');
/** The sheet with other entries, each under its path. A path leads into a list by the name of an entry. */
const changed = (file: FileSheet, ...changes: [string, unknown][]): FileSheet =>
  changes.reduce((now, [path, value]) => {
    const steps = path.split('/').reduce<(string | number)[]>((way, step) => {
      const list = sheetFile.at(now, way);
      const index = Array.isArray(list)
        ? list.findIndex((e: { name?: string; id?: string }) => (e.name ?? e.id) === step)
        : -1;
      return [...way, Array.isArray(list) ? (index < 0 ? list.length : index) : step];
    }, []);
    return sheetFile.withEntry(now, steps, value);
  }, file);

const words = (form: Form | undefined): string => {
  if (!form) return '–';
  return 'expr' in form ? form.expr : htmlPlain(form.html).replaceAll('\u00a0', ' ');
};
const named = ({ quantityHtml, nameHtml }: DifferenceRow): string =>
  htmlPlain(quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml);
/** A row in one line: its kind, its name, and what each sheet has. */
const inLine = (row: DifferenceRow): string =>
  [
    `${row.kind}: ${named(row)}`,
    ...(row.inside ? row.inside.map((r) => `(${inLine(r)})`) : [words(row.one), words(row.other)]),
    ...(row.difference ? [row.difference.replaceAll('\u00a0', ' ')] : []),
  ].join(' | ');
const between = (one: FileSheet, other: FileSheet): DifferenceRow[] =>
  differenceRows(pairOf(one), pairOf(other));
const rowsOf = (...changes: [string, unknown][]): string[] =>
  between(ota, changed(ota, ...changes)).map(inLine);

describe('what differs between two sheets', () => {
  it('names each typed number as its field, with the difference in percent or in dB', () => {
    expect(
      rowsOf(
        ['params/gm_id_in/value', 15],
        ['params/L_ld/value', 1e-6],
        ['params/VDD/value', 1.7],
        ['params/CL/value', 3e-12],
        ['params/Av_target/value', 30],
        ['params/PM_target/value', 65],
      ),
    ).toMatchInlineSnapshot(`
      [
        "requirement: gain | ≥ 23.52 dB | ≥ 29.54 dB | +6 dB",
        "requirement: phase margin | ≥ 60 ° | ≥ 65 ° | +5 °",
        "transistor: gm/ID of in | 12 S/A | 15 S/A | +25 %",
        "transistor: L of ldr | 500 nm | 1 µm | +100 %",
        "outside: V(vdd) | 1.8 V | 1.7 V | −6 %",
        "component: CL | 2 pF | 3 pF | +50 %",
      ]
    `);
  });

  it('names an equation, a connection and a tie', () => {
    expect(
      rowsOf(
        ['equations/PM/expr', '180 - x'],
        ['equations/new', { name: 'new', expr: '2*Av' }],
        ['equations/SR/unit', 'V/us'],
        ['transistors/in/b', 'tail'],
        ['transistors/inr/b', 'tail'],
        ['transistors/ld/L', 1e-6],
        ['transistors/ld/W', '2*ldr.W'],
      ),
    ).toMatchInlineSnapshot(`
      [
        "equation: PM | 180 - (atan(GBW/p_out) + atan(GBW/p_mir) - atan(GBW/z_mir))*180/pi | 180 - x",
        "equation: unit of SR | V/s | V/us",
        "equation: new | – | 2*Av",
        "connection: body of in, inr | GND | tail",
        "transistor: L of ld | as ldr | 1 µm",
        "transistor: W of ld | as ldr | 2 × ldr",
      ]
    `);
  });

  it('names a transistor that follows another one only where nothing else differs', () => {
    // Both read `L_ld`. The other sheet then writes the same tie as `ldr.L`.
    const follows: [string, unknown] = ['transistors/ld/L', 'ldr.L'];
    expect(rowsOf(follows, ['transistors/ldr/L', 'in.L'])).toEqual([
      'transistor: L of ldr | 500 nm | as in',
    ]);
    expect(rowsOf(follows)).toEqual(['transistor: L of ld | L_ld | ldr.L']);
  });

  it('names a value of another quantity, a searched value and the end of a range', () => {
    expect(
      rowsOf(
        ['transistors/in/gm_id', undefined],
        ['transistors/in/id', 'id_in'],
        ['params/id_in', { name: 'id_in', owner: 'choice', value: 1e-5, unit: 'A' }],
        ['params/gm_id_ld/value', 'find'],
        ['params/gm_id_ld/range/max', 20],
        ['params/CM_dc/operatingRange/max', 1.4],
      ),
    ).toMatchInlineSnapshot(`
      [
        "transistor: gm/ID of ldr | 8 S/A | find",
        "transistor: range of gm/ID of ldr | 4 S/A to 14 S/A | 4 S/A to 20 S/A",
        "transistor: gm/ID of in | 12 S/A | –",
        "transistor: ID of in | – | 10 µA",
        "outside: range of V(vinp) | 1 V to 1.35 V | 1 V to 1.4 V",
      ]
    `);
  });

  it('names the finger width of the sheet and of a transistor, and the number of fingers', () => {
    expect(
      rowsOf(
        ['Wf', 1e-6],
        ['transistors/in/Wf', 4e-6],
        ['transistors/inr/Wf', 'in.Wf'],
        ['transistors/ldr/gm_id', undefined],
        ['transistors/ldr/nf', 6],
      ),
    ).toMatchInlineSnapshot(`
      [
        "transistor: finger width of in | – | 4 µm",
        "transistor: finger width of inr | – | as in",
        "transistor: gm/ID of ldr | 8 S/A | –",
        "transistor: fingers of ldr | – | 6",
        "transistor: finger width | – | 1 µm",
      ]
    `);
    // One that states none has that of the sheet, or that of the transistor that it matches.
    const apart = between(
      changed(ota, ['Wf', 1e-6]),
      changed(ota, ['Wf', 1e-6], ['transistors/in/Wf', 4e-6], ['transistors/ldr/Wf', 1e-6]),
    );
    expect(apart.map(inLine)).toMatchInlineSnapshot(`
      [
        "transistor: finger width of in | 1 µm | 4 µm | +300 %",
        "transistor: finger width of ldr | – | 1 µm",
      ]
    `);
    const matched = between(
      changed(ota, ['Wf', 1e-6], ['transistors/in/Wf', 4e-6]),
      changed(ota, ['Wf', 1e-6], ['transistors/in/Wf', 4e-6], ['transistors/inr/Wf', 1e-6]),
    );
    expect(matched.map(inLine)).toMatchInlineSnapshot(`
      [
        "transistor: finger width of inr | as in | 1 µm",
      ]
    `);
    const wider = between(changed(ota, ['Wf', 1e-6]), changed(ota, ['Wf', 4e-6]));
    expect(wider.map(inLine)).toMatchInlineSnapshot(`
      [
        "transistor: finger width | 1 µm | 4 µm | +300 %",
      ]
    `);
  });

  it('names a requirement by its limit, and a part that only one sheet has', () => {
    const part = { type: 'p', d: 'out', g: 'mir', s: 'vdd', b: 'vdd', L: 'ld.L', gm_id: 12 };
    expect(
      rowsOf(
        ['checks/gain-spec/kind', 'advisory'],
        ['checks/noise-spec', undefined],
        ['checks/sr-spec/tolPct', 2],
        ['headroom/min', 0.1],
        ['transistors/M9', { name: 'M9', ...part }],
        ['elements/R1', { name: 'R1', kind: 'R', between: ['out', 'gnd'], value: 1e5 }],
      ),
    ).toMatchInlineSnapshot(`
      [
        "requirement: headroom | ≥ 50 mV | ≥ 100 mV | +50 mV",
        "requirement: kind of gain | critical | advisory",
        "requirement: tolerance, % of slew rate | – | 2",
        "requirement: noise | ≤ 30 nV/√Hz | –",
        "transistor: M9 | – | p-channel",
        "transistor: L of M9 | – | as ld",
        "transistor: gm/ID of M9 | – | 12",
        "component: R1 | – | 100 kΩ",
      ]
    `);
  });

  it('has the tolerance of a requirement with = beside its limit', () => {
    const exact = changed(ota, ['checks/gain-spec/op', '==']);
    const within = (tolPct: unknown): FileSheet =>
      changed(exact, ['checks/gain-spec/tolPct', tolPct]);
    expect(between(exact, within(1)).map(inLine)).toEqual([
      'requirement: gain | = 23.52 dB | = 23.52 dB ± 1 %',
    ]);
    expect(between(within(1), ota).map(inLine)).toEqual([
      'requirement: gain | = 23.52 dB ± 1 % | ≥ 23.52 dB',
    ]);
    expect(between(within(1), within(1))).toEqual([]);
  });

  it('lists what differs inside another version of a block', () => {
    const whole = example('two-stage-ota');
    const other = structuredClone(whole);
    const stage = other.sheets![0] as { sheet: FileSheet };
    stage.sheet = changed(
      stage.sheet,
      ['transistors/in/b', 'tail'],
      ['transistors/inr/b', 'tail'],
      ['transistors/ld/W', '2*ldr.W'],
    );
    expect(between(whole, other).map(inLine)).toMatchInlineSnapshot(`
      [
        "block: first, another version of user/first-stage | (connection: body of in, inr | GND | tail) | (transistor: W of ld | as ldr | 2 × ldr)",
      ]
    `);
  });

  it('has a row for every change, and none where the version is the same', () => {
    const next = numbersFrom(7);
    let same = 0;
    for (let n = 0; n < 400; n++) {
      const before = n % 2 ? ota : example('two-stage-ota');
      const damaged = structuredClone(before);
      if (n % 5) damage(damaged, next);
      const file = JSON.parse(JSON.stringify(damaged)) as FileSheet;
      // The number of a value in the sheet of a block is lost where the sheet around the block gives one.
      const [one, other] = [before, file].map((x) => sheetFile.filled(pairOf(x)));
      const isSame = sheetFile.versionOf(one) === sheetFile.versionOf(other);
      if (isSame) same++;
      expect([n, between(before, file).length === 0]).toEqual([n, isSame]);
    }
    expect(same).toBeGreaterThan(0);
    expect(same).toBeLessThan(200);
  });
});

describe('the choices of a kept design in one line', () => {
  const inList = (...changes: [string, unknown][]): string =>
    htmlPlain(choicesHtml(between(changed(ota, ...changes), ota))).replaceAll('\u00a0', ' ');

  it('are those of the kept design, and say how many more there are', () => {
    expect(inList(['params/gm_id_in/value', 15])).toMatchInlineSnapshot(`"gm/ID of in 15 S/A"`);
    expect(
      inList(
        ['params/gm_id_in/value', 15],
        ['params/gm_id_ld/value', 10],
        ['params/L_ld/value', 1e-6],
        ['params/VDD/value', 1.7],
        ['params/CL/value', 3e-12],
      ),
    ).toMatchInlineSnapshot(`"gm/ID of in 15 S/A, of ldr 10 S/A, L of ldr 1 µm and 2 more"`);
  });

  it('name an equation where no choice differs', () => {
    expect(inList(['equations/PM/expr', '180 - x'])).toMatchInlineSnapshot(`"PM"`);
  });
});
