// The numbers of a calculated sheet file as the Design tab shows them: a five-transistor OTA and a
// common-source stage on the demo table, complete or with something missing.

import type { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withColumns } from '../../src/demo';
import { amplifier } from '../../src/sheet/file/file.fixtures';
import { inWords } from './fileitems';
import type { RequirementResult, ShownValue } from './filerows';
import {
  linesOf,
  ota,
  shown,
  switches,
  table,
  tableOf,
  triodeTable,
  withSpaces,
  words,
  wired,
} from './filevalues.fixtures';
import { htmlPlain, nameHtml } from './labels';

type FileSheet = sheetFile.FileSheet;

/** A requirement in one line: its mark, its value and its margin, then its worst point. */
const requirement = ({ rows, values }: ReturnType<typeof shown>, of: string): string => {
  const given = values.resultFor(rows.requirements.find((r) => r.of === of)!);
  if (!given || !('atDesign' in given)) return words(given);
  const { atDesign, worst } = given;
  return [atDesign, ...(worst ? [worst] : [])]
    .map((p) => [p.status, p.valueHtml, p.marginHtml, p.partHtml].filter(Boolean).join(' '))
    .concat(worst ? [worst.whereHtml] : [])
    .join(' | ')
    .replaceAll('\u00a0', ' ');
};

describe('the numbers of a calculated sheet file', () => {
  const complete = shown(ota());
  const { valueFor } = complete.values;

  it('have the unit of what the row shows', () => {
    const names = ['Rout', 'gain', 'V(x)', 'M1.W', 'M1.id', 'M1.vgs', 'M1.vds', 'M1.gm_id', 'CL'];
    expect(names.map((name) => [name, words(valueFor(name))])).toMatchInlineSnapshot(`
      [
        [
          "Rout",
          "203.6 kΩ",
        ],
        [
          "gain",
          "30.54",
        ],
        [
          "V(x)",
          "1.179 V",
        ],
        [
          "M1.W",
          "1.587 µm",
        ],
        [
          "M1.id",
          "10 µA",
        ],
        [
          "M1.vgs",
          "613.7 mV",
        ],
        [
          "M1.vds",
          "692.6 mV",
        ],
        [
          "M1.gm_id",
          "15",
        ],
        [
          "CL",
          "1 pF",
        ],
      ]
    `);
  });

  it('have the voltage of a node inside a block, by the path of the block', () => {
    const { formatVersion, ports, imposed, ...inner } = ota();
    const { values } = shown({
      ...{ formatVersion, imposed, title: 'an OTA in a block', params: [], transistors: [] },
      params: inner.params!.slice(0, 1),
      equations: [],
      checks: [],
      blocks: [{ name: 'amp', ref: 'ota', ports: Object.fromEntries(ports!.map((p) => [p, p])) }],
      sheets: [{ name: 'ota', sheet: { formatVersion, ports, ...inner, checks: [] } }],
    } as FileSheet);
    for (const node of ['V(tail)', 'V(out)'])
      expect(words(values.valueFor(`amp.${node}`)), node).toBe(words(valueFor(node)));
    expect(words(values.valueFor('amp.V(tail)'))).toMatch(/^\d+(\.\d+)?\u00a0?\s?mV$/);
    expect(nameHtml('amp.V(tail)')).toBe('V(tail) in amp');
  });

  it('give a requirement its value and its margin, and the point where it is worst', () => {
    expect(['gain', 'V(vdd) - V(x)', 'headroom'].map((of) => requirement(complete, of)))
      .toMatchInlineSnapshot(`
      [
        "pass 30.54 +53 %",
        "pass 621.1 mV +11 %",
        "pass 294 mV +244 mV M5",
      ]
    `);
  });

  it('mark what the design must reach as reached where the search ended, also where that is zero', () => {
    const { rows, values } = shown(
      ota({
        imposed: { vdd: 'VDD', inp: 'V_in', inn: 'V_in', vb: 'find' },
        params: [...ota().params!, { name: 'V_in', owner: 'choice', value: 'find', unit: 'V' }],
        required: { 'V(tail)*V(tail) - 0.16': 0 },
      }),
    );
    const row = rows.requirements.find(({ path }) => path[0] === 'required')!;
    const { value, status } = (values.resultFor(row) as RequirementResult).atDesign;
    expect(value).not.toBe(0);
    expect(Math.abs(value)).toBeLessThan(1e-6);
    expect(status).toBe('pass');
  });

  describe('of what the design must reach', () => {
    const sized = (name: string, nodes: string, W: number) => ({
      ...wired(name, name > 'M2' && name < 'M5' ? 'p' : 'n', nodes),
      ...{ L: 5e-7, W },
    });
    /** An amplifier of typed sizes that must have a current of M5. The inputs work down to `min`. */
    const tail = (id: number, min = 1.1) =>
      shown(
        ota({
          params: [
            {
              name: 'V_in',
              owner: 'spec',
              value: 1.1,
              unit: 'V',
              operatingRange: { min, max: 1.2 },
            },
          ],
          imposed: { vdd: 1.8, inp: 'V_in', inn: 'V_in', vb: 'find' },
          transistors: [
            sized('M1', 'x inp tail gnd', 5e-6),
            sized('M2', 'out inn tail gnd', 5e-6),
            sized('M3', 'x x vdd vdd', 2e-5),
            sized('M4', 'out x vdd vdd', 2e-5),
            sized('M5', 'tail vb gnd gnd', 5e-6),
          ],
          required: { 'M5.id': id },
          ...{ equations: [], checks: [], headroom: undefined },
        }),
      );
    const missed = { why: 'the circuit cannot give it', isMissed: true };
    const at = ({ rows, values }: ReturnType<typeof tail>) => [
      values.resultFor(rows.requirements.find((r) => r.of === 'M5.id')!),
      values.valueFor('M5.id'),
    ];

    it('are missing where the circuit cannot give it, also in the row of the transistor', () => {
      const [result, inRow] = at(tail(5e-5));
      expect(result).toMatchObject({ atDesign: { status: 'pass' } });
      expect(words(inRow as ShownValue)).toBe('50 µA');
      expect(at(tail(1e-2))).toEqual([missed, missed]);
    });

    it('name another point where the circuit cannot give it', () => {
      const [result, inRow] = at(tail(5e-5, 0.3));
      expect(result).toMatchObject({ ...missed, elsewhere: { whereHtml: 'V_in=lo' } });
      expect(words(inRow as ShownValue)).toBe('50 µA');
    });
  });

  it('name the point where a requirement is worst, also where it fails only there', () => {
    const at = (rhs: number) =>
      shown(amplifier({ checks: [{ id: 'gain', kind: 'critical', lhs: 'A0', op: '>=', rhs }] }));
    expect([15, 19.5].map((rhs) => requirement(at(rhs), 'A0'))).toMatchInlineSnapshot(`
      [
        "pass 20.4 +36 % | pass 19.88 +33 % | V(out)=lo",
        "amber 20.4 +5 % | amber 19.88 +2 % | V(out)=lo",
      ]
    `);
  });

  it('stand in a field that the tool finds', () => {
    const { rows, values } = complete;
    const field = rows.outside.find((r) => r.path[1] === 'vb')!.field;
    expect(values.foundFor(field)).toMatchInlineSnapshot(`
      {
        "mark": undefined,
        "text": "578.1 m",
        "title": "The tool finds this value. Type a number to set it.",
      }
    `);
    expect(values.foundFor(rows.outside[0].field)).toBeUndefined();
  });

  it('have the headroom of each transistor that must be in saturation', () => {
    const headroomIn = (min: number, ...names: string[]) => {
      const { headroomFor } = shown(ota({ headroom: { min, kind: 'advisory' } })).values;
      return names.map((name) => {
        const { value, shortOfHtml } = headroomFor(name) ?? {};
        return [name, value ? words(value) : 'none', withSpaces(shortOfHtml ?? 'enough')].join(
          ', ',
        );
      });
    };
    expect(headroomIn(0.05, 'M1', 'M3', 'M5')).toMatchInlineSnapshot(`
      [
        "M1, 551 mV, enough",
        "M3, none, enough",
        "M5, 294 mV, enough",
      ]
    `);
    expect(headroomIn(0.3, 'M1', 'M5')).toMatchInlineSnapshot(`
      [
        "M1, 551 mV, enough",
        "M5, 294 mV, 300 mV",
      ]
    `);
  });

  it('have a hatch for the headroom that is not calculated, and nothing at a diode', () => {
    const { headroomFor } = shown(
      ota({ imposed: { vdd: 'VDD', inp: 0.2, inn: 0.2, vb: 'find' } }),
    ).values;
    expect(
      ['M1', 'M2', 'M3', 'M4', 'M5'].map((name) => {
        const headroom = headroomFor(name);
        return `${name}: ${headroom ? words(headroom.value) : 'none'}`;
      }),
    ).toMatchInlineSnapshot(`
      [
        "M1: waits for V(tail)",
        "M2: waits for V(tail)",
        "M3: none",
        "M4: waits for V(tail)",
        "M5: waits for V(tail)",
      ]
    `);
  });

  it('say what a transistor misses at its worst point, and nothing for one that passes', () => {
    const missed = (over: Parameters<typeof ota>[0]) => {
      const { missesOf } = shown(ota(over)).values;
      return Object.fromEntries(
        ['M1', 'M2', 'M3', 'M4', 'M5'].flatMap((name) => {
          const texts = missesOf(name).map((m) =>
            withSpaces(
              [m.status, m.what, m.valueHtml, m.marginHtml, m.whereHtml && `at ${m.whereHtml}`]
                .filter(Boolean)
                .join(' '),
            ),
          );
          return texts.length ? [[name, texts]] : [];
        }),
      );
    };
    expect(missed({})).toEqual({});
    // With the input this low, the tail transistor has no voltage left.
    const { imposed, params } = ota();
    expect(
      missed({
        imposed: { ...imposed, inp: 'V_cm', inn: 'V_cm' },
        params: [
          ...params!,
          { name: 'V_cm', owner: 'spec', value: 1.1, unit: 'V', operatingRange: { min: 0.6 } },
        ],
      }),
    ).toMatchInlineSnapshot(`
      {
        "M5": [
          "fail saturation −123 mV at V_cm=lo",
        ],
      }
    `);
    const narrow = shown(ota(), { ...table, meta: { ...table.meta, minWidth: 5e-6 } }).values;
    expect(narrow.missesOf('M1').map(({ what }) => what)).toMatchInlineSnapshot(`
      [
        "smallest width",
      ]
    `);
  });

  it('name the least headroom of every point, in red where it is short, and each point without one', () => {
    /** The input from `min` to `max`, with a critical requirement that has no number below 0.95 V. */
    const leastFrom = ([min, max]: [number, number]): string => {
      const { leastHeadroom } = shown(
        ota({
          params: [
            ...ota().params!,
            { name: 'V_cm', owner: 'spec', value: 1, unit: 'V', operatingRange: { min, max } },
          ],
          imposed: { ...ota().imposed, inp: 'V_cm', inn: 'V_cm' },
          equations: [...ota().equations!, { name: 'root', expr: 'sqrt(V_cm - 0.95)' }],
          checks: [{ id: 'root', kind: 'critical', lhs: 'root', op: '>=', rhs: 0 }],
        }),
      ).values;
      const { transistor, here, worst, withoutHtml } = leastHeadroom!;
      const number = (n?: { html: string; isShort: boolean }): string =>
        n ? `${withSpaces(n.html)}${n.isShort ? ' short' : ''}` : 'none';
      return [
        `${transistor} ${number(here)}`,
        ...(worst ? [`${number(worst)} at ${worst.whereHtml}`] : []),
        ...withoutHtml.map((where) => `not at ${where}`),
      ].join(', ');
    };
    const ranges: [number, number][] = [
      [0.9, 1.02],
      [0.7, 1.02],
      [0.9999999, 1.02],
      [0.9, 1.7],
    ];
    expect(ranges.map(leastFrom)).toMatchInlineSnapshot(`
      [
        "M5 211 mV, 127 mV at V_cm=lo",
        "M5 211 mV, −39 mV short at V_cm=lo",
        "M5 211 mV",
        "M5 211 mV, 127 mV at V_cm=lo, not at V_cm=hi",
      ]
    `);
  });

  it('stay where the units do not fit, with a warning that corrects nothing', () => {
    const { rows } = complete;
    expect(rows.toCorrect).toEqual([]);
    expect([...rows.unitNotes]).toEqual([['equations.2', 'V plus A.']]);
    expect(words(valueFor('mixed'))).toMatchInlineSnapshot(`"1.179"`);
  });
});

describe('the fingers of the transistors', () => {
  const [narrow, wide] = [tableOf(1e-6), tableOf(4e-6)];
  /** The OTA on fingers of 1 µm, with more keys for some of its transistors. */
  const withFingers = (over: Readonly<Record<string, object>> = {}): FileSheet =>
    ota({
      Wf: 1e-6,
      transistors: (ota().transistors as { name: string }[]).map((t) => ({
        ...t,
        ...over[t.name],
      })),
    });

  it('stand under the width', () => {
    expect(withSpaces(shown(ota(), narrow).values.fingersFor('M1')!)).toBe('1.59 × 1 µm');
    const { values } = shown(withFingers({ M1: { Wf: 4e-6 } }), narrow, wide);
    // M2 takes the finger width of M1, because it takes its W.
    for (const name of ['M1', 'M2'])
      expect(withSpaces(values.fingersFor(name)!)).toBe('0.397 × 4 µm');
  });

  it('have no count where the transistor is not calculated', () => {
    const { values } = shown(ota(), narrow, wide);
    expect(values.fingersFor('M1')).toBeUndefined();
  });
});

describe('the list of the parts of the capacitance of a node', () => {
  const file = ota({
    elements: [{ name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true }],
    equations: [
      { name: 'p_mir', expr: 'M3.gm/(2*pi*C(x))' },
      { name: 'GBW', expr: 'M1.gm/(2*pi*C(out))' },
      { name: 'ratio', expr: 'p_mir/GBW' },
    ],
    checks: [],
  });
  const W = table.meta.W as number;
  const drain = { cdd: 1e-9 * W, cgd: 3e-10 * W };
  const listed = ({ values }: ReturnType<typeof shown>, name: string): string[] | undefined => {
    const list = values.listOf(name);
    return list && linesOf(list);
  };

  it('has each transistor and capacitor on the node, the largest first', () => {
    const now = shown(file, withColumns(table, { ...drain, cdg: 2e-10 * W }));
    expect(listed(now, 'C(x)')).toMatchInlineSnapshot(`
      [
        "C(x) | other nodes at AC ground | 24.98 fF",
        "M3 | gate, drain | Cgg+Cdd−Cgd−Cdg | 11.98 fF",
        "M4 | gate | Cgg | 11.41 fF",
        "M1 | drain | Cdd | 1.587 fF",
      ]
    `);
    expect(listed(now, 'C(out)')).toMatchInlineSnapshot(`
      [
        "C(out) | other nodes at AC ground | 1.003 pF",
        "CL |  |  | 1.000 pF",
        "M2 | drain | Cdd | 1.587 fF",
        "M4 | drain | Cdd | 1.141 fF",
      ]
    `);
    expect(words(now.values.valueFor('p_mir'))).toMatchInlineSnapshot(`"637.2 MHz"`);
  });

  it('marks the numbers that rest on a lesser form, and says what stands in its place', () => {
    const now = shown(file, withColumns(table, drain));
    expect(listed(now, 'C(x)')).toMatchInlineSnapshot(`
      [
        "C(x) | other nodes at AC ground | ≈ 24.86 fF",
        "M3 | gate, drain | Cgg+Cdd−2Cgd | ≈ 11.87 fF",
        "M4 | gate | Cgg | 11.41 fF",
        "M1 | drain | Cdd | 1.587 fF",
        "≈ The table has no Cdg. Cgd stands in its place.",
      ]
    `);
    // The value of the equation that reads the node has the mark. What follows from it has none.
    expect(['C(x)', 'p_mir', 'GBW', 'ratio'].map((n) => words(now.values.valueFor(n))))
      .toMatchInlineSnapshot(`
      [
        "≈ 24.86 fF",
        "≈ 640.1 MHz",
        "23.81 MHz",
        "26.88",
      ]
    `);
  });

  it('has its mark at a requirement too, and a warning about it is told there', () => {
    const lacking = withColumns(table, drain);
    const limit = (id: string, lhs: string, op: string, rhs: number) => ({
      ...{ id, kind: 'critical', lhs, op, rhs },
    });
    const now = shown(
      {
        ...file,
        checks: [
          limit('pole', 'p_mir', '>=', 1e9),
          limit('node', 'C(x)', '<=', 1e-13),
          limit('ratio', 'ratio', '>=', 3),
        ],
      } as FileSheet,
      lacking,
    );
    expect(['p_mir', 'C(x)', 'ratio'].map((of) => requirement(now, of))).toMatchInlineSnapshot(`
      [
        "fail ≈ 640.1 MHz −36 %",
        "pass ≈ 24.86 fF +75 %",
        "pass 26.88 +796 %",
      ]
    `);
    const { device } = table.id;
    expect(now.values.marksAll(device)).toBe(true);
    // Only a transistor reads this one, so no number on the screen has the mark.
    const reader = {
      ...wired('MD', 'p', 'vdd inp vdd vdd'),
      L: 1e-6,
      W: '1e8*C(x)',
      region: 'none',
    };
    const transistors = [...file.transistors!, reader];
    const hidden = shown({ ...file, transistors, equations: [] } as FileSheet, lacking);
    expect(hidden.values.marksAll(device)).toBe(false);
  });

  it('is absent where the capacitance has no number, and where a name is no capacitance', () => {
    const now = shown(file);
    expect(listed(now, 'C(x)')).toBeUndefined();
    expect(words(now.values.valueFor('p_mir'))).toMatchInlineSnapshot(
      `"not calculated, because the table of transistor M1 holds no column for cdd"`,
    );
    expect(listed(now, 'V(x)')).toBeUndefined();
    expect(listed(now, 'p_mir')).toBeUndefined();
  });

  it('says that the sum leaves out what no column gives', () => {
    const capacitor = (name: string, nodes: string) => ({
      ...wired(name, 'p', nodes),
      ...{ L: 1e-6, W: 1e-6, region: 'none' },
    });
    const now = shown(
      {
        ...file,
        transistors: [
          ...file.transistors!,
          capacitor('MC', 'x gnd x vdd'),
          capacitor('MD', 'vdd inp vdd vdd'),
        ],
        equations: [
          { name: 'at_x', expr: 'C(x)' },
          { name: 'at_vdd', expr: 'C(vdd)' },
        ],
      } as FileSheet,
      withColumns(table, { ...drain, cdg: 2e-10 * W, css: 1e-9 * W }),
    );
    expect(listed(now, 'C(x)')).toMatchInlineSnapshot(`
      [
        "C(x) | other nodes at AC ground | ≈ 26.98 fF",
        "M3 | gate, drain | Cgg+Cdd−Cgd−Cdg | 11.98 fF",
        "M4 | gate | Cgg | 11.41 fF",
        "MC | drain, source | Cdd+Css | ≈ 2.000 fF",
        "M1 | drain | Cdd | 1.587 fF",
        "≈ The table has no Cds. The sum leaves it out.",
        "≈ The table has no Csd. The sum leaves it out.",
      ]
    `);
    expect(listed(now, 'C(vdd)')).toMatchInlineSnapshot(`undefined`);
  });
});

describe('a sheet file with something missing', () => {
  const without = (index: number, key: string) =>
    ota().transistors!.map((t, i) => {
      if (i !== index) return t;
      return Object.fromEntries(Object.entries(t).filter(([k]) => k !== key));
    });
  const cells = ({ values }: ReturnType<typeof shown>, ...names: string[]) =>
    names.map((name) => `${name}: ${words(values.valueFor(name))}`);

  it('says in each place what the number waits for, and has the numbers that wait for nothing', () => {
    const now = shown(ota({ transistors: without(0, 'gm_id') }));
    expect(cells(now, 'gain', 'Rout', 'M1.W', 'M1.id', 'M2.vgs', 'M3.W', 'V(x)', 'V(vdd)'))
      .toMatchInlineSnapshot(`
      [
        "gain: waits for gm/ID of M1",
        "Rout: waits for gm/ID of M1",
        "M1.W: waits for gm/ID of M1",
        "M1.id: waits for gm/ID of M1",
        "M2.vgs: waits for gm/ID of M1",
        "M3.W: waits for gm/ID of M1",
        "V(x): 1.179 V",
        "V(vdd): 1.8 V",
      ]
    `);
    expect(requirement(now, 'gain')).toMatchInlineSnapshot(`"waits for gm/ID of M1"`);
    expect(requirement(now, 'headroom')).toMatchInlineSnapshot(`"waits for gm/ID of M1"`);
  });

  it('shows the value of a requirement without a limit', () => {
    const now = shown(ota({ checks: [{ id: 'g', kind: 'critical', lhs: 'gain', op: '>=' }] }));
    expect(requirement(now, 'gain')).toMatchInlineSnapshot(`"30.54"`);
  });

  it('gives the reason where nothing is left to set', () => {
    const now = shown(ota({ imposed: { vdd: 'VDD', inp: 0.2, inn: 0.2, vb: 'find' } }));
    expect(now.rows.left).toEqual([]);
    expect(cells(now, 'gain', 'M1.W', 'V(tail)')).toMatchInlineSnapshot(`
      [
        "gain: waits for V(tail)",
        "M1.W: waits for V(tail)",
        "V(tail): not calculated, because no value was found for V(tail)",
      ]
    `);
  });

  it('names the part whose entry has a mistake', () => {
    const wrong = (name: string) =>
      ota().transistors!.map((t) => (t.name === name ? { ...t, type: 'q' } : t));
    expect(cells(shown(ota({ transistors: wrong('M1') })), 'gain', 'V(tail)', 'M3.W', 'V(vdd)'))
      .toMatchInlineSnapshot(`
      [
        "gain: waits for M1",
        "V(tail): waits for M1",
        "M3.W: waits for M1",
        "V(vdd): 1.8 V",
      ]
    `);
    // A typed width keeps its unit where its own transistor has the mistake.
    const marked = switches(0.6, { region: 'saturation', bidirectional: true });
    expect(cells(shown(marked, triodeTable), 'M1.W', 'M1.id')).toMatchInlineSnapshot(`
      [
        "M1.W: 1 µm",
        "M1.id: not calculated",
      ]
    `);
    const noValue = [{ name: 'R1', kind: 'R', between: ['out', 'gnd'], value: '' }];
    const now = shown(ota({ elements: noValue }));
    expect(cells(now, 'V(out)', 'mixed', 'M1.W')).toMatchInlineSnapshot(`
      [
        "V(out): waits for R1",
        "mixed: waits for R1",
        "M1.W: waits for R1",
      ]
    `);
    expect(requirement(now, 'gain')).toMatchInlineSnapshot(`"waits for R1"`);
  });

  it('names what nothing defines, and says which currents have no way out of a node', () => {
    const undefinedSupply = shown(ota({ imposed: { ...ota().imposed, vdd: 'nope' } }));
    expect(cells(undefinedSupply, 'V(vdd)', 'V(x)', 'M3.vds')).toMatchInlineSnapshot(`
      [
        "V(vdd): waits for nope",
        "V(x): waits for nope",
        "M3.vds: waits for nope",
      ]
    `);
    const extra = ['M6', 'M7'].map((name) => ({
      ...wired(name, 'n', 'z vb gnd gnd'),
      ...{ L: 1e-6, id: 1e-6 },
    }));
    const oneWay = shown(ota({ transistors: [...ota().transistors!, ...extra] }));
    expect(cells(oneWay, 'V(z)', 'M6.vds', 'gain')).toMatchInlineSnapshot(`
      [
        "V(z): not calculated, because the current of M6 and M7 leaves node z, but nothing brings it there",
        "M6.vds: not calculated, because the current of M6 and M7 leaves node z, but nothing brings it there",
        "gain: 30.54",
      ]
    `);
  });

  it('names a value outside its table at its field, with the value that was meant', () => {
    const file = ota();
    const now = shown({
      ...file,
      params: [...file.params!, { name: 'L_p', owner: 'choice', value: 0.5, unit: 'm' }],
      transistors: file.transistors!.map((t) =>
        'L' in t && t.L === 1e-6 && t.type === 'p' ? { ...t, L: 'L_p' } : t,
      ),
    });
    const [item] = now.rows.toCorrect;
    const message = now.rows.messages.get(item.to)!;
    const words = [message.html, ...message.fixes.map((f) => f.html)];
    expect(words.map((html) => htmlPlain(html).replaceAll('\u00a0', ' '))).toEqual([
      'L is 0.5 m. The table has 180 nm to 2 µm.',
      'use 0.5 µm',
    ]);
  });

  it.each([
    ['gm/gds of M1', { gm_gds: 60 }, {}, 'gm/gds'],
    ['gm/gds of M1', { gm_gds: 'A_t' }, {}, 'gm/gds'],
    ['Av', {}, { Av: 60 }, 'Av'],
  ])(
    'offers "at least" and "at most" for a number that no stored length gives exactly: %s',
    (at, sizes, required, name) => {
      const stage = {
        formatVersion: 3,
        title: 'one transistor',
        params: [
          { name: 'L1', owner: 'choice', value: 'find', unit: 'm' },
          { name: 'A_t', owner: 'spec', value: 60, unit: 'V/V' },
        ],
        imposed: { in: 'find', out: 0.9 },
        transistors: [
          { ...wired('M1', 'n', 'out in gnd gnd'), L: 'L1', gm_id: 15, id: 1e-5, ...sizes },
        ],
        equations: [{ name: 'Av', expr: 'M1.gm/M1.gds' }],
        required,
      } as unknown as FileSheet;
      const { rows, counted } = shown(stage);
      expect(rows.toCorrect.map((item) => htmlPlain(inWords(item)))).toEqual([at]);
      const { html, fixes } = rows.messages.get(rows.toCorrect[0].to)!;
      expect([html, ...fixes.map((f) => f.html)].map(htmlPlain)).toEqual([
        `A found L comes in steps, so ${name} can't be exactly 60.`,
        'at least 60',
        'at most 60',
      ]);
      const [least, most] = fixes.map(({ change }) => {
        const next = change();
        const { sheet, design } = 'pair' in next ? next.pair : counted.pair;
        return shown({ sheet, design });
      });
      expect([...least.rows.toCorrect, ...most.rows.toCorrect]).toEqual([]);
      const said = ({ rows: { requirements } }: typeof least) =>
        requirements.map((r) => [htmlPlain(r.nameHtml), r.op, r.field.text]);
      const nameOf = name === 'Av' ? 'Av' : 'gm/gds,M1';
      expect(said(least)).toEqual([[nameOf, '≥', '60']]);
      expect(said(most)).toEqual([[nameOf, '≤', '60']]);
    },
  );

  it('names a number typed in a transistor that its table does not reach', () => {
    const typed = (sizes: object) => {
      const M1 = { ...wired('M1', 'n', 'x inp tail gnd'), ...sizes };
      const { rows } = shown(ota({ transistors: [M1, ...ota().transistors!.slice(1)] }));
      return rows.toCorrect.map((item) => {
        const { html, fixes } = rows.messages.get(item.to)!;
        const said = [inWords(item), html, ...fixes.map((f) => f.html)];
        return said.map((x) => withSpaces(htmlPlain(x)));
      });
    };
    const outside = [
      { L: 5e-7, gm_id: 45 },
      { L: 5e-7, vstar: 0.02 },
      { L: 0.5, gm_id: 45 },
    ];
    expect(outside.flatMap(typed)).toMatchInlineSnapshot(`
      [
        [
          "gm/ID of M1",
          "gm/ID is 45 /V. At this L the table has 2.586 to 29.74 /V.",
        ],
        [
          "V* of M1",
          "V* is 20 mV. At this L the table has 67.25 to 773.4 mV.",
        ],
        [
          "L of M1",
          "L is 0.5 m. The table has 180 nm to 2 µm.",
          "use 0.5 µm",
        ],
      ]
    `);
  });
});
