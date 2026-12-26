// The feedback loops of an exported netlist: which way each gate moves, the mean of two outputs, and the
// netlists of the library's circuits written as sheet files.

import { describe, expect, it } from 'vitest';
import { differencesIn } from '../../netlist/compare';
import { circuitOf, compareWith } from '../../netlist/compare.fixtures';
import { runTrial as runSheet } from '../trial.fixtures';
import { LIBRARY, table, wholeFile } from '../library.fixtures';
import {
  sizedNetlist,
  spiceText,
  type NetlistDevice,
  type NetlistElement,
  type SizedNetlist,
} from '../spice';
import { loopsOf } from '../spiceloops';
import type { DeviceNodes } from '../types';
import { amplifier } from './file.fixtures';
import type { FileSized } from './form';
import { readSheet } from './read';

/** The cards of a netlist with single spaces, and its comments as one line. */
const cardsOf = (text: string): string[] =>
  text.split('\n').flatMap((l) => (/^[A-Z.]/.test(l) ? [l.replace(/ +/g, ' ')] : []));
const said = (text: string): string => text.replace(/\n\*\s+/g, ' ');

const looped = [...LIBRARY.keys()].flatMap((path) => {
  const lines = readSheet(wholeFile(path)).lines!;
  return lines.feedback ? [{ path, lines }] : [];
});

/** The gates of the library whose rise raises the node that the loop holds. The others lower it. */
const RAISES: Readonly<Record<string, readonly string[]>> = {
  'multistage/fd-two-stage-ota': ['vbp'],
  'otas/gain-boosted-cascode-ota': ['vgn', 'vgp'],
};

describe('the library as sheet files', () => {
  it('has 15 circuits that a feedback loop holds', () => {
    expect(looped).toHaveLength(15);
  });

  it.each(looped)('$path has a loop for each gate, in the right direction', ({ path, lines }) => {
    const net = sizedNetlist(lines, runSheet(lines, table));
    const text = spiceText(net);
    const gates = [...new Set(Object.values(lines.feedback!))];
    const drives = cardsOf(text).filter((c) => c.startsWith('Eloop_'));
    expect(drives.map((c) => c.split(' ')[1])).toEqual(gates);
    for (const [i, gate] of gates.entries()) {
      const [node] = Object.entries(lines.feedback!).find(([, g]) => g === gate)!;
      const isRaised = RAISES[path]?.includes(gate) ?? false;
      const sensed = isRaised ? `${node}_ref ${node}_loop` : `${node}_loop ${node}_ref`;
      expect(drives[i]).toBe(`Eloop_${node} ${gate} ${gate}_dc ${sensed} 1k`);
    }
    // The gate of a loop has no source of its own, and the run starts at the voltages of the sheet.
    for (const gate of gates) expect(text).not.toMatch(new RegExp(`^V${gate} +${gate} `, 'm'));
    expect(cardsOf(text).filter((c) => c.startsWith('.nodeset')).length).toBeGreaterThan(1);
    expect(text.includes('every loop is open at AC')).toBe(gates.length > 1);

    // The parts of a loop stand outside the circuit, so the netlist is still the one of the sheet.
    const r = compareWith({ doc: lines, net } as never, circuitOf(text));
    expect(differencesIn(r) - r.sizeDifferences.length).toBe(0);
  });
});

describe('the mean of two outputs', () => {
  const { lines } = looped.find(({ path }) => path === 'multistage/fd-telescopic-ota')!;
  const net = sizedNetlist(lines, runSheet(lines, table));

  it('is held by one loop, which adds up a half of each', () => {
    const text = spiceText(net);
    const cards = cardsOf(text).filter((c) => /mean|loop/.test(c));
    expect(cards).toEqual([
      'Emean_outn outn_mean outp_part outn 0 500m',
      'Emean_outp outp_part 0 outp 0 500m',
      expect.stringMatching(/^Vloop_outn outn_ref 0 \S+$/),
      'Lloop_outn outn_mean outn_loop 1t',
      'Cloop_outn outn_loop 0 1t',
      'Eloop_outn vbp vbp_dc outn_loop outn_ref 1k',
    ]);
    expect(said(text)).toContain('the mean of outn and outp is held at');
  });
});

/** A transistor with 1 mS of gm and 10 uS of gds. */
const transistor = (path: string, [d, g, s]: readonly string[]): NetlistDevice => ({
  path,
  polarity: 'n',
  sized: true,
  W: 1e-6,
  L: 1e-6,
  on: { d, g, s, b: 'gnd' } as DeviceNodes,
  point: {},
  quantities: { gm: 1e-3, gds: 1e-5 },
});
const resistor = (name: string, between: [string, string]): NetlistElement => ({
  ...{ name, kind: 'R', between, value: 1e4, expr: 1e4, sheet: '' },
});
/** A gate `in` with a common-source stage to `inv` and a follower to `fol`, each with 10 kOhm. */
const STAGES = {
  devices: [transistor('M1', ['inv', 'in', 'gnd']), transistor('M2', ['vdd', 'in', 'fol'])],
  elements: [resistor('R1', ['vdd', 'inv']), resistor('R2', ['fol', 'gnd'])],
};
const held = (over: Partial<SizedNetlist>, ...nodes: string[]) =>
  loopsOf(
    {
      ...STAGES,
      unsupported: [],
      feedback: nodes.map((wire) => ({ wire, input: 'in' })),
      ...over,
    } as SizedNetlist,
    ['vdd'],
  );

describe('the direction of a loop', () => {
  // gm*R/(1 + gds*R) is 10/1.1 at the drain, and gm*R/(1 + (gm + gds)*R) is 10/11.1 at the source.
  const [drain, source] = [-10 / 1.1, 10 / 11.1];

  it('is the one that the sized circuit gives', () => {
    expect(held({}, 'inv')[0].move).toBeCloseTo(drain, 9);
    expect(held({}, 'fol')[0].move).toBeCloseTo(source, 9);
  });

  it('is the same with a resistor of 0 Ohm at a source', () => {
    const devices = [transistor('M1', ['inv', 'in', 's']), STAGES.devices[1]];
    const elements = [...STAGES.elements, { ...resistor('Rs', ['s', 'gnd']), value: 0 }];
    expect(held({ devices, elements }, 'inv')[0].move).toBeCloseTo(drain, 9);
  });

  it('comes from the mean of the nodes, and not from the first one', () => {
    const [loop, ...others] = held({}, 'fol', 'inv');
    expect(others).toEqual([]);
    expect(loop.wires).toEqual(['fol', 'inv']);
    expect(loop.move).toBeCloseTo((drain + source) / 2, 9);
  });

  it('is found with the gates of the other loops still', () => {
    // `load` is the gate of a transistor on `inv`, and its loop holds `fol`, which it can't move.
    const devices = [...STAGES.devices, transistor('M3', ['inv', 'load', 'gnd'])];
    const feedback = [
      { wire: 'inv', input: 'in' },
      { wire: 'fol', input: 'load' },
    ];
    const [first, second] = held({ devices, feedback });
    expect(first.move).toBeCloseTo(-10 / 1.2, 9);
    expect(second.move).toBe(0);
  });

  it('is not known where the result lacks gm or gds, and the reason names the transistor', () => {
    const [first, second] = STAGES.devices;
    const devices = [first, { ...second, quantities: { gm: 1e-3 } }];
    expect(held({ devices }, 'inv')[0].move).toEqual({ unknown: 'the result has no gds of M2' });
  });

  it('is not known where the circuit has a part that is not supported', () => {
    const nodes = ['fol', 'inv', 'gnd'];
    const unsupported = [
      { name: 'Q1', nodes, currentAt: nodes, voltageAt: [], leftOut: undefined },
    ];
    expect(held({ unsupported }, 'inv')[0].move).toEqual({ unknown: 'Q1 is not supported' });
  });
});

describe('the netlist of a common-source stage', () => {
  // The load states no current, because no current leaves at `out`.
  const [input, second] = amplifier().transistors!;
  const { id: _, ...load } = second as FileSized;
  const over = {
    imposed: { vdd: 'VDD', in: 'find', vb: 'find' },
    required: { 'V(out)': 'V_out' },
    feedback: { out: 'in' },
    transistors: [input, load],
  };
  const { lines } = readSheet(amplifier(over));
  const net = sizedNetlist(lines!, runSheet(lines!, table));

  it('says which way the gate moves', () => {
    expect(net.feedback).toEqual([{ wire: 'out', input: 'in' }]);
    expect(said(spiceText(net))).toContain(
      'In the sized circuit, a rise of in lowers out, so the loop raises in when out is too high.',
    );
  });

  it('starts the run from the voltages of the sheet', () => {
    const start = cardsOf(spiceText(net)).filter((c) => c.startsWith('.nodeset'));
    expect(start).toHaveLength(4);
    expect(start).toContain('.nodeset v(out)=900m');
    expect(start).toContain('.nodeset v(vdd)=1.8');
  });

  it('says that the direction is assumed where the result does not give it', () => {
    const devices = net.devices.map((d) => ({ ...d, quantities: {} }));
    const text = spiceText({ ...net, devices });
    expect(said(text)).toContain('This direction is assumed, because the result has no gm of M1:');
    expect(cardsOf(text)).toContain('Eloop_out in in_dc out_loop out_ref 1k');
  });

  it('has no loop where the gate hardly moves the node, and the gate keeps its source', () => {
    const devices = net.devices.map((d) =>
      d.path === 'M1' ? { ...d, quantities: { ...d.quantities, gm: 1e-12 } } : d,
    );
    const text = spiceText({ ...net, devices });
    expect(said(text)).toContain(
      'the sheet says feedback through in holds out, but in hardly moves it, so no loop is written',
    );
    expect(cardsOf(text).some((c) => c.includes('loop'))).toBe(false);
    expect(text).toMatch(/^Vin +in +0 /m);
    expect(text).not.toContain('.nodeset');
  });
});
