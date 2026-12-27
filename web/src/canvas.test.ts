// What the canvas shows at each part and each node of a sheet file, and the row that each leads to.

import type { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { example } from '../../src/sheet/file/file.fixtures';
import { canvasCircuit, canvasLooks, type CanvasLook, type Show } from './canvas';
import { NO_VALUES, type FileValues } from './filevalues';
import {
  opened,
  ota,
  shown,
  switches,
  triodeTable,
  wired,
  withSpaces,
  words,
} from './filevalues.fixtures';

type FileSheet = sheetFile.FileSheet;

/** The OTA with the components that stand around it. */
const withBench = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ota({
    elements: [
      { name: 'Ib', kind: 'I', between: ['vdd', 'vb'], value: 5e-6, testbench: true },
      { name: 'Cl', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
      { name: 'Rz', kind: 'R', between: ['out', 'y'], value: 2e5 },
      { name: 'Cz', kind: 'C', between: ['y', 'x'], value: 3e-13 },
    ],
    imposed: { vdd: 'VDD', inp: 1.1, inn: 1.1 },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M6', 'n', 'vb vb gnd gnd'), L: 1e-6, gm_id: 12 },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, W: '4*M6.W' },
    ],
    ...over,
  });

function canvasOf(
  { counted, rows, values = NO_VALUES }: ReturnType<typeof opened> & { values?: FileValues },
  show: Show = 'headroom',
) {
  const circuit = canvasCircuit(counted.lines, rows);
  return { circuit, ...canvasLooks(circuit, rows, values, show) };
}
const canvas = (file: FileSheet, show?: Show) => canvasOf(shown(file), show);
/** A look in one line: its value, its colour and its row. */
const line = (look: CanvasLook | undefined): string =>
  look
    ? [
        look.value ? words(look.value) : 'no value',
        ...(look.isLeft ? ['blue'] : []),
        ...(look.isOutside ? ['grey'] : []),
        ...(look.isShort ? ['red number'] : []),
        ...(look.isWrong ? ['red'] : []),
        look.row ?? 'no row',
      ].join(', ')
    : 'nothing';
const lines = (looks: ReadonlyMap<string, CanvasLook>): Record<string, string> =>
  Object.fromEntries([...looks].map(([name, look]) => [name, line(look)]));

describe('the canvas of a sheet file', () => {
  const { circuit, parts, nodes } = canvas(withBench());

  it('has one value at each part and each node, and the row of each', () => {
    expect(lines(parts)).toMatchInlineSnapshot(`
      {
        "Cl": "1 pF, grey, elements.1",
        "Cz": "300 fF, elements.3",
        "M1": "551 mV, transistors.0",
        "M2": "551 mV, transistors.1",
        "M3": "no value, transistors.2",
        "M4": "386 mV, transistors.3",
        "M5": "294 mV, transistors.5",
        "M6": "no value, transistors.4",
        "Rz": "200 kΩ, elements.2",
      }
    `);
    expect(lines(nodes)).toMatchInlineSnapshot(`
      {
        "inn": "1.1 V, imposed.inn",
        "inp": "1.1 V, imposed.inp",
        "out": "1.179 V, node.out",
        "tail": "486.3 mV, node.tail",
        "vb": "5 µA, elements.0",
        "vdd": "1.8 V, imposed.vdd",
        "x": "1.179 V, node.x",
        "y": "1.179 V, node.y",
      }
    `);
  });

  it('shows the bias current as the value of its port, and calls a load by its word', () => {
    expect([...circuit.fed]).toEqual([['vb', 'Ib']]);
    expect(circuit.parts.map((p) => [p.name, 'label' in p ? p.label : undefined]))
      .toMatchInlineSnapshot(`
      [
        [
          "M1",
          undefined,
        ],
        [
          "M2",
          undefined,
        ],
        [
          "M3",
          undefined,
        ],
        [
          "M4",
          undefined,
        ],
        [
          "M6",
          undefined,
        ],
        [
          "M5",
          undefined,
        ],
        [
          "Cl",
          "capacitor",
        ],
        [
          "Rz",
          undefined,
        ],
        [
          "Cz",
          undefined,
        ],
      ]
    `);
    expect(nodes.get('vb')!.notes).toMatchInlineSnapshot(`
      [
        "bias current Ib",
      ]
    `);
    expect(parts.get('Cl')!.notes).toMatchInlineSnapshot(`
      [
        "Cl in the netlist",
      ]
    `);
  });

  it('shows the number that the designer picks', () => {
    const at = (show: Show) => line(canvas(withBench(), show).parts.get('M5'));
    expect((['gm_id', 'id', 'W', 'off'] as const).map(at)).toMatchInlineSnapshot(`
      [
        "12, transistors.5",
        "19.67 µA, transistors.5",
        "3.685 µm, transistors.5",
        "no value, transistors.5",
      ]
    `);
  });

  it('has the same drawing whatever is shown and calculated', () => {
    const typed = canvasOf(opened(withBench({ headroom: undefined })), 'W').circuit;
    expect(typed).toEqual(circuit);
  });

  it('marks what is left to set, and says what a number waits for', () => {
    const file = withBench();
    const { gm_id: _, ...first } = file.transistors![0] as sheetFile.FileSized;
    const open = canvas({ ...file, transistors: [first, ...file.transistors!.slice(1)] });
    expect(line(open.parts.get('M1'))).toMatchInlineSnapshot(
      `"waits for gm/ID of M1, blue, transistors.0"`,
    );
    expect(open.parts.get('M1')!.notes).toMatchInlineSnapshot(`
      [
        "left to set: gm/ID of M1",
      ]
    `);
  });

  it('shows the number of a transistor without enough headroom in red, also where no number is picked', () => {
    const at = (show: Show) =>
      canvas(withBench({ headroom: { min: 0.4, kind: 'advisory' } }), show).parts.get('M5');
    expect((['headroom', 'id', 'off'] as const).map((s) => line(at(s)))).toMatchInlineSnapshot(`
      [
        "294 mV, red number, transistors.5",
        "19.67 µA, red number, transistors.5",
        "294 mV, red number, transistors.5",
      ]
    `);
    expect(at('id')!.notes.map(withSpaces)).toMatchInlineSnapshot(`
      [
        "headroom 294 mV, and it needs 400 mV",
      ]
    `);
  });

  it('shows a part with a value to correct in red, with the message of its row', () => {
    const { transistors } = withBench();
    const { parts, nodes } = canvasOf(
      opened(
        withBench({
          imposed: { vdd: 'VDD', inp: 1.1, inn: '2*' },
          transistors: transistors!.map((t) => (t.name === 'M5' ? { ...t, gm_id: 14 } : t)),
        }),
      ),
    );
    const looks = { ...Object.fromEntries(parts), ...Object.fromEntries(nodes) };
    expect(
      Object.entries(looks)
        .filter(([, look]) => look.isWrong)
        .map(([name, look]) => [name, line(look), ...look.notes.map(withSpaces)]),
    ).toMatchInlineSnapshot(`
      [
        [
          "M5",
          "not calculated, red, transistors.5",
          "gm/ID of M6, L of M6 and L of M5 already give gm/ID of M5.",
          "not calculated",
        ],
        [
          "inn",
          "not calculated, red, imposed.inn",
          "Expected expression after *.",
          "not calculated",
          "input",
        ],
      ]
    `);
  });

  it('has the numbers of a second placement, also of the parts inside a block', () => {
    const drain = { L: 5e-7, id: 3e-5 };
    const stage = {
      ...{ formatVersion: 3, title: 'stage', ports: ['i', 'o', 'vdd'], equations: [], checks: [] },
      transistors: [{ ...wired('M1', 'n', 'o i gnd gnd'), ...drain }],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'o'], value: 2e4 }],
    };
    const ports = { i: 'in', o: 'x', vdd: 'vdd' };
    const file = ota({
      ports: ['vdd', 'in', 'in2', 'x', 'y', 'z'],
      imposed: { vdd: 'VDD', in: 0.62, in2: 0.7, z: 1 },
      transistors: [
        { ...wired('M1', 'n', 'z in gnd gnd'), ...drain },
        { ...wired('M2', 'n', 'z in2 gnd gnd'), placed: 'M1' },
      ],
      blocks: [
        { name: 'a', ref: 'stage', ports },
        { name: 'b', placed: 'a', ports: { ...ports, i: 'in2', o: 'y' } },
      ],
      sheets: [{ name: 'stage', sheet: stage }],
      ...{ equations: [], checks: [], headroom: { min: 0.5, kind: 'critical' } },
    });
    const at = (show: Show) => lines(canvas(file, show).parts);
    expect(at('headroom')).toMatchInlineSnapshot(`
      {
        "M1": "755 mV, transistors.0",
        "M2": "675 mV, transistors.1",
        "a.M1": "955 mV, blocks.0",
        "a.R1": "20 kΩ, blocks.0",
        "b.M1": "446 mV, red number, blocks.1",
        "b.R1": "20 kΩ, blocks.1",
      }
    `);
    expect((['gm_id', 'id', 'W'] as const).map((show) => at(show)['b.M1'])).toMatchInlineSnapshot(`
      [
        "7.162, red number, blocks.1",
        "51.46 µA, red number, blocks.1",
        "1.18 µm, red number, blocks.1",
      ]
    `);
  });

  it('has the typed values before the calculation, and a hatch for the others', () => {
    const { parts, nodes } = canvasOf(opened(withBench()));
    expect([line(parts.get('M5')), line(parts.get('Rz')), line(nodes.get('vdd'))])
      .toMatchInlineSnapshot(`
      [
        "not calculated, transistors.5",
        "200 kΩ, elements.2",
        "1.8 V, imposed.vdd",
      ]
    `);
  });
});

describe('the canvas of switches', () => {
  it('has room for a current with a sign at those that conduct both ways, and at no other part', () => {
    const rooms = (over: Partial<sheetFile.FileTransistor>) =>
      canvas(switches(0.6, over)).circuit.parts.map((p) => ('room' in p ? p.room : undefined));
    expect(rooms({})).toEqual([7, 7, 7]);
    expect(rooms({ bidirectional: true })).toEqual([9, 9, 7]);
  });

  it('says between which nodes a current flows that is against the drawing', () => {
    const notes = (input: number) =>
      canvasOf(shown(switches(input, { bidirectional: true }), triodeTable), 'id').parts.get('M1')!;
    expect(notes(0.6).notes.join()).not.toContain('flows from');
    const against = notes(0.4);
    expect(against.notes).toContain('flows from out to in');
    expect(words(against.value)).toMatch(/^−\d/);
    expect(against.isNoted).toBe(false);
  });

  it('marks a transistor with the note of its row', () => {
    const { parts } = canvasOf(shown(switches(0.45, { second: 'ref ck out gnd' }), triodeTable));
    const { isNoted, notes } = parts.get('M1')!;
    expect(isNoted).toBe(true);
    expect(notes).toContain('Its current may also flow from out to in, and that was not tried.');
    expect(parts.get('C1')!.isNoted).toBe(false);
  });
});

describe('the canvas of a sheet that is not complete', () => {
  it('has a box where the sheet of a block is missing', () => {
    const blocks = [{ name: 'bias', ref: 'user/mirror', ports: { in: 'vdd', out: 'vb' } }];
    const { circuit, parts } = canvasOf(opened(withBench({ blocks })));
    expect(circuit.parts.at(-1)).toMatchInlineSnapshot(`
      {
        "kind": "box",
        "name": "bias",
        "terminals": [
          {
            "name": "in",
            "node": "vdd",
          },
          {
            "name": "out",
            "node": "vb",
          },
        ],
        "text": "user/mirror",
      }
    `);
    expect(line(parts.get('bias'))).toMatchInlineSnapshot(`"no value, blocks.0"`);
  });

  it('has the parts that are not supported, and says so', () => {
    const elements = [
      { name: 'Q1', kind: 'unsupported', nodes: { c: 'gnd', b: 'gnd', e: 'x' }, model: 'pnp5' },
      { name: 'D1', kind: 'unsupported', nodes: { anode: 'gnd', cathode: 'inp' } },
      { name: 'XA', kind: 'unsupported', nodes: { 1: 'x', 2: 'vb', 3: 'vdd' }, model: 'opamp1' },
    ];
    const { circuit, parts } = canvasOf(opened(ota({ elements })));
    expect(
      circuit.parts.slice(-3).map((p) => {
        const look = parts.get(p.name)!;
        return [p.name, p.kind, 'text' in p ? p.text : '', line(look), ...look.notes].join(', ');
      }),
    ).toMatchInlineSnapshot(`
      [
        "Q1, pnp, , no value, elements.0, not supported",
        "D1, D, , no value, elements.1, not supported",
        "XA, box, opamp1, no value, elements.2, not supported",
      ]
    `);
  });

  it('shows a part whose entry has a mistake in red, and does not call it unsupported', () => {
    const elements = [{ name: 'R1', kind: 'R', between: ['out', 'gnd'], value: true }];
    const { rows, counted } = opened(ota({ elements }));
    expect(rows.unsupported).toEqual([]);
    const look = canvasOf({ rows, counted }).parts.get('R1')!;
    expect([line(look), ...look.notes]).toMatchInlineSnapshot(`
      [
        "no value, red, elements.0",
        "value of component R1 is true. It takes a number or an expression.",
      ]
    `);
  });

  it('names a part that has too few nodes to be drawn, with its row', () => {
    const transistors = [{ name: 'M1', type: 'n', d: 'x', g: 'inp' }];
    expect(canvasOf(opened(ota({ transistors }))).circuit.undrawn).toMatchInlineSnapshot(`
      [
        {
          "nameHtml": "M1",
          "to": "transistors.0",
        },
      ]
    `);
  });

  it('leads from a part inside a block to the row of the block', () => {
    const { circuit, parts } = canvasOf(opened(example('two-stage-ota')));
    expect(circuit.parts.map((p) => `${p.name}: ${parts.get(p.name)!.row}`)).toMatchInlineSnapshot(`
      [
        "first.tail: blocks.1",
        "first.in: blocks.1",
        "first.inr: blocks.1",
        "first.ldr: blocks.1",
        "first.ld: blocks.1",
        "ld2: transistors.0",
        "s2: transistors.1",
        "CL: elements.0",
        "Cc: elements.1",
        "Rz: elements.2",
        "bias: blocks.0",
      ]
    `);
  });
});
