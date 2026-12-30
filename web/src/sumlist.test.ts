// What the list of a number says of its calculation, on a five-transistor OTA with the demo table.

import type { LengthFound } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withoutColumns } from '../../src/demo';
import { linesOf, ota, shown, switches, table, triodeTable } from './filevalues.fixtures';
import { calculatedList, foundList, numberText, waitingList, type FoundWords } from './sumlist';

type Shown = ReturnType<typeof shown>;

const complete = shown(ota());

function listOf(name: string, { values }: Shown = complete): string[] | undefined {
  const value = values.valueFor(name);
  const list = value && 'html' in value ? value.list?.() : undefined;
  return list && linesOf(list);
}
/** The lists of the value and of the margin of a requirement, at one of its points. */
function listsOf(
  of: string,
  { rows, values }: Shown = complete,
  at: 'atDesign' | 'worst' = 'atDesign',
): (string[] | undefined)[] {
  const result = values.resultFor(rows.requirements.find((r) => r.of === of)!);
  const point = result && 'atDesign' in result ? result[at] : undefined;
  return [point?.valueList, point?.marginList].map((list) => list && linesOf(list()));
}

describe('the list of a transistor', () => {
  it('has the relation of the size, with the point of the table in the row of what it read', () => {
    expect(listOf('M1.W')).toMatchInlineSnapshot(`
      [
        "W | of M1 | 1.587 µm",
        "id/id_w",
        "ID | KCL at node tail | 10 µA",
        "ID/W | table at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV | 6.3 µA/µm",
      ]
    `);
    expect(listOf('M2.id')).toMatchInlineSnapshot(`
      [
        "ID | of M2 | 10 µA",
        "W*id_w",
        "W | WM1 | 1.587 µm",
        "ID/W | table at VGS 613.7 mV, L 500 nm, VDS 692.6 mV, VSB 486.3 mV | 6.3 µA/µm",
      ]
    `);
  });

  it('has the fingers that give a width', () => {
    const [first, ...others] = ota().transistors!;
    const { gm_id: _, ...wires } = first as Record<string, unknown>;
    const file = ota({ transistors: [{ ...wires, nf: 5, Wf: 5e-7 }, ...others] });
    expect(listOf('M1.W', shown(file))).toMatchInlineSnapshot(`
      [
        "W | of M1 | 2.5 µm",
        "(nf)*Wf",
        "nf | 5",
        "Wf | 500 nm",
      ]
    `);
  });

  it('has the balance of the currents for a current that KCL gives', () => {
    expect(listOf('M1.id')).toMatchInlineSnapshot(`
      [
        "ID | of M1 | 10 µA",
        "M1__id_w*M5__id/(M1__id_w + M2__id_w)",
        "ID/W of M1 | 6.3 µA/µm",
        "ID of M5 | 20 µA",
        "ID/W of M2 | 6.3 µA/µm",
        "KCL at node tail sets it.",
      ]
    `);
    expect(listOf('M3.id')).toMatchInlineSnapshot(`
      [
        "ID | of M3 | 10 µA",
        "ID of M1 | 10 µA",
        "KCL at node x sets it.",
      ]
    `);
  });

  it('says between which nodes a current flows that is against the drawing', () => {
    const marked = (input: number) => shown(switches(input, { bidirectional: true }), triodeTable);
    expect(listOf('M1.id', marked(0.45))).toMatchInlineSnapshot(`
      [
        "ID | of M1 | −21.83 µA",
        "W*id_w",
        "W |  | 1 µm",
        "ID/W | table at VGS 1.35 V, L 500 nm, VDS 24.47 mV, VSB 450 mV | −21.83 µA/µm",
        "The current flows from out to in, so the drain and the source are exchanged in the table.",
      ]
    `);
    expect(listOf('M1.gds', marked(0.45))).toMatchInlineSnapshot(`
      [
        "gds | of M1 | 877.6 µS",
        "VGS | 1.35 V",
        "L | 500 nm",
        "VDS | 24.47 mV",
        "VSB | 450 mV",
        "W | 1 µm",
        "Read from the table of nmos_ekv at this point.",
        "The current flows from out to in, so the drain and the source are exchanged in the table.",
      ]
    `);
    expect(listOf('M1.id_w', marked(0.45))).toMatchInlineSnapshot(`
      [
        "ID/W | of M1 | −21.83 A/m",
        "-id/w",
        "ID | 10.92 µA",
        "W | 500 nm",
        "Its parts are read from the table of nmos_ekv at VGS 1.35 V, L 500 nm, VDS 24.47 mV, VSB 450 mV.",
        "The transistor in the table is 500 nm wide.",
        "The current flows from out to in, so the drain and the source are exchanged in the table.",
      ]
    `);
    // The two voltages of the drawing have their sign from their equation.
    expect(listOf('M1.vds', marked(0.45))?.join()).not.toContain('flows');
    expect(listOf('M1.id', marked(0.6))?.join()).not.toContain('flows');
  });

  it('has no equation for a read of the table, but the point of the read', () => {
    expect(listOf('M1.vgs')).toMatchInlineSnapshot(`
      [
        "VGS | of M1 | 613.7 mV",
        "gm/ID | 15",
        "L | 500 nm",
        "VDS | 692.6 mV",
        "VSB | 486.3 mV",
        "Read from the table of nmos_demo at this point.",
      ]
    `);
    expect(listOf('M3.vgs')).toMatchInlineSnapshot(`
      [
        "VGS | of M3 | 621.1 mV",
        "gm/ID | 10",
        "L | 1 µm",
        "VSB | 0 V",
        "Read from the table of nmos_demo at this point.",
        "The drain is on the gate, so VDS is VGS.",
      ]
    `);
  });

  it('has the definition of a quantity that no column holds, with the numbers of the table', () => {
    expect(listOf('M1.ft')).toMatchInlineSnapshot(`
      [
        "fT | of M1 | 3.007 GHz",
        "gm/(2*pi*cgg)",
        "gm | 150 µS",
        "Cgg | 7.936 fF",
        "Its parts are read from the table of nmos_demo at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV.",
      ]
    `);
    expect(listOf('M1.ro')).toMatchInlineSnapshot(`
      [
        "ro | of M1 | 319.3 kΩ",
        "1/gds",
        "gds | 3.132 µS",
        "Its parts are read from the table of nmos_demo at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV, W 1.587 µm.",
      ]
    `);
    expect(listOf('M3.vnth_m')).toMatchInlineSnapshot(`
      [
        "vn,th | of M3 | 14.1 nV/√Hz",
        "sqrt(4*k*T*gamma*(gm+gmb))/gm",
        "T | 300.2 K",
        "γ | 1",
        "gm | 99.98 µS",
        "gmb | 20 µS",
        "Its parts are read from the table of nmos_demo at gm/ID 10, L 1 µm, VSB 0 V, W 1.141 µm.",
        "The drain is on the gate, so VDS is VGS.",
      ]
    `);
  });

  it('has the numbers of the transistor in the table where the width follows from them', () => {
    expect(listOf('M1.id_w')).toMatchInlineSnapshot(`
      [
        "ID/W | of M1 | 6.3 A/m",
        "id/w",
        "ID | 3.15 µA",
        "W | 500 nm",
        "Its parts are read from the table of nmos_demo at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV.",
        "The transistor in the table is 500 nm wide.",
      ]
    `);
  });

  it('says that the slope of the flicker noise is a stand-in where the table states none', () => {
    expect(listOf('M1.ef')).toMatchInlineSnapshot(`
      [
        "EF | of M1 | 1",
        "The header of the table of nmos_demo gives it.",
      ]
    `);
    const now = shown(ota(), { ...table, meta: { ...table.meta, EF: undefined } });
    expect(listOf('M1.ef', now)).toMatchInlineSnapshot(`
      [
        "EF | of M1 | 1",
        "≈ The table has no EF, so EF is 1.",
      ]
    `);
    expect(listOf('M1.fco', now)).toMatchInlineSnapshot(`
      [
        "fco | of M1 | 285.2 kHz",
        "(sfl/sth)^(1/ef)",
        "Sfl | 850.6e-21 A²/Hz",
        "Sth | 2.983e-24 A²/Hz",
        "EF | 1",
        "Its parts are read from the table of nmos_demo at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV.",
        "≈ The table has no EF, so EF is 1.",
      ]
    `);
  });

  it('has the voltages of the nodes for a voltage between two of them', () => {
    expect(listOf('M1.vsb')).toMatchInlineSnapshot(`
      [
        "VSB | of M1 | 486.3 mV",
        "V(tail) | 486.3 mV",
      ]
    `);
    expect(listOf('M5.vsb')).toMatchInlineSnapshot(`
      [
        "VSB | of M5 | 0 V",
        "The source and the body are on one node.",
      ]
    `);
  });

  it('is not there for a number that the designer typed', () => {
    for (const name of ['CL', 'M1.gm_id', 'V(inp)']) expect(listOf(name)).toBeUndefined();
  });

  it('says what stands in the place of a column that the table does not have', () => {
    const now = shown(ota(), withoutColumns(table, ['gmb']));
    expect(listOf('M1.vnth_m', now)).toMatchInlineSnapshot(`
      [
        "vn,th | of M1 | 10.51 nV/√Hz",
        "sqrt(4*k*T*gamma/gm)",
        "T | 300.2 K",
        "γ | 1",
        "gm | 150 µS",
        "Its parts are read from the table of nmos_demo at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV, W 1.587 µm.",
        "≈ The table has no gmb, so vn,th is 4k·T·γgm.",
      ]
    `);
  });
});

describe('the list of a node', () => {
  it('has the two sides that the search made equal, and what the voltage is', () => {
    expect(listOf('V(tail)')).toMatchInlineSnapshot(`
      [
        "V(tail) |  | 486.3 mV",
        "V(inp) - V(tail) == M1__vgs",
        "V(inp) | 1.1 V",
        "V(tail) | 486.3 mV",
        "VGS of M1 | 613.7 mV",
        "V(tail) is the voltage where both sides are equal.",
      ]
    `);
    expect(listOf('V(out)')).toMatchInlineSnapshot(`
      [
        "V(out) |  | 1.179 V",
        "M1__id_w*M4__id_w/(M2__id_w*M3__id_w) == 1",
        "ID/W of M1 | 6.3 µA/µm",
        "ID/W of M4 | 8.764 µA/µm",
        "ID/W of M2 | 6.3 µA/µm",
        "ID/W of M3 | 8.764 µA/µm",
        "V(out) is the voltage where KCL holds.",
      ]
    `);
  });

  it('has the unit of the two sides where each is more than one name', () => {
    const list = calculatedList(
      {
        name: 'V(fold)',
        unit: 'V',
        value: 1.4,
        kind: 'search',
        law: 'KVL',
        sides: [
          { expr: 'V(vcp) - V(fold)', unit: 'V', value: -0.6844 },
          { expr: '-(M1.vgs)', unit: 'V', value: -0.6844 },
        ],
        parts: [],
      },
      { nameHtml: 'V(fold)' },
      { numberOf: ({ value, unit }) => numberText(value!, unit), howOf: () => undefined },
    );
    expect(linesOf(list)).toMatchInlineSnapshot(`
      [
        "V(fold) |  | ",
        "V(vcp) - V(fold) == -(M1__vgs)",
        "V(fold) is the voltage where both sides are equal.",
        "Each side is −684.4 mV.",
      ]
    `);
  });

  it('has the sum of the voltages on the way to it', () => {
    expect(listOf('V(x)')).toMatchInlineSnapshot(`
      [
        "V(x) |  | 1.179 V",
        "VDD - M3__vgs",
        "VDD | typed | 1.8 V",
        "VGS of M3 | table at gm/ID 10, L 1 µm, VSB 0 V | 621.1 mV",
      ]
    `);
  });
});

describe('the list of an equation and of a requirement', () => {
  it('has the number of each name', () => {
    expect(listOf('Rout')).toMatchInlineSnapshot(`
      [
        "Rout |  | 203.6 kΩ",
        "M2__ro || M4__ro",
        "ro of M2 | 319.3 kΩ",
        "ro of M4 | 562.1 kΩ",
      ]
    `);
  });

  it('has a gain in dB beside the ratio that the equation gives', () => {
    const inDb = shown(
      ota({
        equations: [
          { name: 'Rout', expr: 'M2.ro || M4.ro' },
          { name: 'gain', expr: 'M1.gm*Rout', unit: 'V/V', displayUnit: 'dB' },
        ],
      }),
    );
    expect(listOf('gain', inDb)).toMatchInlineSnapshot(`
      [
        "gain | = 30.54 | 29.7 dB",
        "M1__gm*Rout",
        "gm of M1 | 150 µS",
        "Rout | 203.6 kΩ",
      ]
    `);
  });

  it('has the target in the margin', () => {
    expect(listsOf('gain')).toMatchInlineSnapshot(`
      [
        [
          "gain |  | 30.54",
          "M1__gm*Rout",
          "gm of M1 | 150 µS",
          "Rout | 203.6 kΩ",
        ],
        [
          "margin | of gain | +53 %",
          "(gain - limit)/limit",
          "gain | 30.54",
          "limit | 20",
        ],
      ]
    `);
  });

  it('has the headroom of a transistor, which is its own margin', () => {
    const { rows } = complete;
    const { of } = rows.requirements.find(({ path }) => path[0] === 'headroom')!;
    expect(listsOf(of)).toMatchInlineSnapshot(`
      [
        [
          "headroom |  | 294 mV",
          "M5__vds - M5__vdsat",
          "VDS of M5 | 486.3 mV",
          "Vdsat of M5 | 192.2 mV",
        ],
        [
          "margin | of headroom | +244 mV",
          "M5__headroom - limit",
          "headroom of M5 | 294.1 mV",
          "limit | 50 mV",
        ],
      ]
    `);
  });

  it('is of the worst point where that one is shown, and says which it is', () => {
    const file = ota({
      params: [
        ...ota().params!.slice(1),
        {
          name: 'VDD',
          owner: 'spec',
          value: 1.8,
          unit: 'V',
          operatingRange: { min: 1.7, max: 1.9 },
        },
      ],
      checks: [{ id: 'swing', kind: 'critical', lhs: 'V(vdd) - V(tail)', op: '<=', rhs: 1.5 }],
    });
    const now = shown(file);
    expect(listsOf('V(vdd) - V(tail)', now)).toMatchInlineSnapshot(`
      [
        [
          "V(vdd) - V(tail) |  | 1.314 V",
          "V(vdd) - V(tail)",
          "V(vdd) | 1.8 V",
          "V(tail) | 486.3 mV",
        ],
        [
          "margin | of V(vdd) - V(tail) | +12 %",
          "(limit - value)/limit",
          "value | V(vdd)−V(tail) | 1.314 V",
          "limit |  | 1.5 V",
        ],
      ]
    `);
    expect(listsOf('V(vdd) - V(tail)', now, 'worst')).toMatchInlineSnapshot(`
      [
        [
          "V(vdd) - V(tail) | at VDD=hi | 1.412 V",
          "V(vdd) - V(tail)",
          "V(vdd) | 1.9 V",
          "V(tail) | 487.9 mV",
        ],
        [
          "margin | of V(vdd) - V(tail) at VDD=hi | +6 %",
          "(limit - value)/limit",
          "value | V(vdd)−V(tail) | 1.412 V",
          "limit |  | 1.5 V",
        ],
      ]
    `);
  });
});

describe('the list of a hatched cell', () => {
  it('says in one sentence why there is no number', () => {
    expect(linesOf(waitingList('W', 'waits for gm/ID of M1'))).toEqual([
      'W |  | ',
      'This waits for gm/ID of M1.',
    ]);
    expect(linesOf(waitingList('W', 'not calculated'))).toEqual(['W |  | ', 'Not calculated.']);
  });
});

describe('the list of a length that the search found', () => {
  const read = (lhsValue: number, margin: number) =>
    ({ op: '<=', lhsValue, rhsValue: 10e-3, margin, marginPct: margin / 10e-3 }) as const;
  const by = { id: 'offset', at: { key: { corner: 'ss', temp: 27 } } } as NonNullable<
    LengthFound['by']
  >;
  const found: LengthFound = {
    ...{ name: 'M3.L', prefer: 'min', value: 1e-6, tried: [], count: 5, unmoved: [] },
    by,
    compared: [
      { length: 1e-6, by, read: read(9.211e-3, 0.789e-3) },
      { length: 7e-7, by, read: read(10.23e-3, -0.23e-3) },
    ],
  };
  const words = (over: Partial<FoundWords> = {}): FoundWords => ({
    nameHtml: 'L of M3',
    find: { doc: complete.counted.lines, keys: [{ corner: 'ss', temp: 27 }] },
    compared: (_check, { lhsValue }, error) => ({
      value: `${(lhsValue * 1e3).toPrecision(4)} mV`,
      ...(error ? { error: '± 0.5 mV' } : {}),
      limit: '≤ 10 mV',
    }),
    openCheck: () => () => {},
    ...over,
  });
  const lines = (over: Partial<LengthFound> = {}, w = words()) =>
    linesOf(foundList({ ...found, ...over }, w)!);

  it('compares the requirement at the found length and at the next one', () => {
    expect(lines()).toMatchInlineSnapshot(`
      [
        "L of M3 | the shortest that passes | 1 µm",
        "1 µm | [offset] 9.211 mV ≤ 10 mV | +8 %",
        "700 nm | [offset] 10.23 mV ≤ 10 mV | −2 %",
      ]
    `);
  });

  it('names the condition where several are checked', () => {
    const keys = [
      { corner: 'ss', temp: 27 },
      { corner: 'tt', temp: 27 },
    ];
    expect(lines({}, words({ find: { ...words().find, keys } }))).toMatchInlineSnapshot(`
      [
        "L of M3 | the shortest that passes | 1 µm",
        "1 µm | [offset] 9.211 mV ≤ 10 mV at ss · 27 °C | +8 %",
        "700 nm | [offset] 10.23 mV ≤ 10 mV at ss · 27 °C | −2 %",
      ]
    `);
  });

  it('has one row where no requirement limits the length', () => {
    const range = { stored: [5e-7, 1e-6], table: [1.5e-7, 2e-6] } as const;
    expect(lines({ by: undefined, compared: undefined })).toMatchInlineSnapshot(`
      [
        "L of M3 | the shortest that passes | 1 µm",
        "1 µm | the shortest in the table | ",
      ]
    `);
    expect(lines({ by: undefined, compared: undefined, prefer: 'max', range }))
      .toMatchInlineSnapshot(`
      [
        "L of M3 | the longest that passes | 1 µm",
        "1 µm | the end of your range | ",
      ]
    `);
  });

  it('has no numbers where the design has no answer at the next length', () => {
    const none = { at: by.at };
    const compared = [1e-6, 7e-7].map((length) => ({ length, by: none }));
    expect(lines({ by: none, compared })).toMatchInlineSnapshot(`
      [
        "L of M3 | the shortest that passes | 1 µm",
        "1 µm | passes | ",
        "700 nm | The design has no answer. | ",
      ]
    `);
  });

  it('says that no length passes where each one misses', () => {
    const misses = { by: undefined, misses: [by] };
    const range = { stored: [7e-7, 1e-6], table: [7e-7, 1e-6] } as const;
    const compared = [
      { length: 1e-6, by, read: read(10.02e-3, -0.02e-3), tableError: { error: 0.5e-3 } },
      { length: 7e-7, by, read: read(11.3e-3, -1.3e-3) },
    ];
    expect(lines({ ...misses, compared, range })).toMatchInlineSnapshot(`
      [
        "L of M3 | the smallest miss | 1 µm",
        "1 µm | [offset] 10.02 mV ± 0.5 mV ≤ 10 mV | ◐ −0.2 %",
        "700 nm | [offset] 11.30 mV ≤ 10 mV | −13 %",
        "No length in the table passes.",
      ]
    `);
  });

  it('is not there where the search found no length', () => {
    expect(foundList({ ...found, value: undefined }, words())).toBeUndefined();
  });
});
