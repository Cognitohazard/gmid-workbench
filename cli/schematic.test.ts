// The schematic of a netlist, and the report beside it.

import type { Style } from '@gmid/circuit-drawing';
import { describe, expect, it } from 'vitest';
import { schematicOf } from './schematic';

const OTA = `.subckt ota inp inn out vdd vss ib
M1 a inp t vss modn W=2u L=0.2u
M2 out inn t vss modn W=2u L=0.2u
M3 a a vdd vdd pch_lvt W=4u L=0.2u
M4 out a vdd vdd pch_lvt W=4u L=0.2u
M5 t ib vss vss modn W=2u L=0.4u
.ends`;

/** Whether the symbol of a part has an arrow, which only a transistor of a known type has. */
const hasArrow = (svg: string, name: string): boolean =>
  svg.split(`<g data-part="${name}">`)[1].split('</g>')[0].includes('fill="currentColor"');

describe('the schematic of a netlist', () => {
  it('has each part, and the report has the types that are open', () => {
    const { svg, report, problem } = schematicOf(OTA);
    expect(problem).toBeUndefined();
    for (const name of ['M1', 'M2', 'M3', 'M4', 'M5'])
      expect(svg).toContain(`<g data-part="${name}">`);
    expect(hasArrow(svg!, 'M1')).toBe(false);
    expect(hasArrow(svg!, 'M3')).toBe(true);
    expect(report.circuit).toBe('ota');
    expect(report.untyped).toEqual([
      { model: 'modn', parts: ['M1', 'M2', 'M5'] },
      { model: 'pch_lvt', guess: 'p', parts: ['M3', 'M4'] },
    ]);
    expect([report.notes, report.unread, report.faults]).toEqual([[], [], []]);
  });

  it('takes the type of a model from the caller, in any letter case', () => {
    const { svg, report } = schematicOf(OTA, { types: { MODN: 'n', pch_lvt: 'p' } });
    expect(hasArrow(svg!, 'M1')).toBe(true);
    expect(report.untyped).toEqual([]);
  });

  it('is that of the circuit that the caller names', () => {
    const text = `${OTA}\n.subckt buffer in out vdd vss ib\nX1 in out out vdd vss ib ota\n.ends`;
    expect(schematicOf(text).svg).toContain('<g data-part="X1.M1">');
    expect(schematicOf(text, { circuit: 'ota' }).svg).toContain('<g data-part="M1">');
  });

  it('is the same for each order of the lines', () => {
    const lines = `MB vbn vbn 0 0 nch
MBN vcn vcn 0 0 nch
MBP vcp vcp vdd vdd pch
MPN vbp vbn 0 0 nch
MPB vbp vbp vdd vdd pch
MT tail vbn 0 0 nch
M1 fold vinn tail 0 nch
M2 foldr vinp tail 0 nch
M3 fold vbp vdd vdd pch
M4 foldr vbp vdd vdd pch
M5 out vcp fold vdd pch
M6 x vcp foldr vdd pch
M7 out vcn c 0 nch
M8 x vcn cr 0 nch
M9 c x 0 0 nch
M10 cr x 0 0 nch
CL out 0 1p
IB vdd vbn 1u
IN vdd vcn 1u
IP vcp 0 1u`.split('\n');
    const drawn = (order: string[]): string | undefined =>
      schematicOf(['.subckt cascode vinp vinn vdd out', ...order, '.ends'].join('\n')).svg;
    expect(drawn(lines)).toContain('<g data-part="M10">');
    expect(drawn([...lines].reverse())).toBe(drawn(lines));
    expect(drawn([...lines.slice(9), ...lines.slice(0, 9)])).toBe(drawn(lines));
  });

  it('has the style that the caller asks for', () => {
    const mirrored = `current-mirror amplifier with two more outputs
M1 a inp t 0 nch
M2 b inn t 0 nch
M3 a a vdd vdd pch
M4 b b vdd vdd pch
M5 g a vdd vdd pch
M6 c b vdd vdd pch
M7 c c 0 0 nch
M8 g c 0 0 nch
M9 low c 0 0 nch
MT t ib 0 0 nch
M0 ib ib 0 0 nch
MP out g vdd vdd pch
R1 out 0 1k`;
    const drawn = (style: Style): string => schematicOf(mirrored, { style }).svg!;
    const all = drawn({ symmetry: true, gateLines: true, lineJumps: false });
    expect(schematicOf(mirrored).svg).toBe(all);
    expect(drawn({ symmetry: false })).not.toBe(all);
    expect(drawn({ gateLines: false })).not.toBe(all);
    // The lines keep their places, and only the arcs come.
    const jump = /H([\d.]+)a0\.5 0\.5 0 0 1 1 0/g;
    expect(all).not.toMatch(jump);
    const withJumps = drawn({ lineJumps: true });
    expect(withJumps).toMatch(jump);
    expect(withJumps.replace(jump, '')).toBe(all);
  });

  it('has the size of each part where the caller asks for it', () => {
    const text = `sizes
M1 out in 0 0 nch W=4u L=0.5u m=4
M2 out b vdd vdd pch W=wp L=1u
R1 out 0 100k
CC in out 1p`;
    const { svg, report } = schematicOf(text, { sizes: true });
    for (const size of ['4/0.5 ×4', 'wp/1', '100k', '1p']) expect(svg).toContain(`>${size}<`);
    expect(report.notes.map((n) => n.reason)).toEqual([
      'The file gives no value for wp. Paste the line that sets it.',
    ]);
    const bare = schematicOf(text);
    expect(bare.svg).not.toContain('100k');
    expect(bare.report.notes).toEqual([]);
  });

  it('is missing where the caller names a circuit or a model that the netlist does not have', () => {
    const circuit = schematicOf(OTA, { circuit: 'otx' });
    expect(circuit.svg).toBeUndefined();
    expect(circuit.problem).toContain('no circuit otx');
    expect(circuit.report.circuits.map((c) => c.name)).toEqual(['ota']);
    const model = schematicOf(OTA, { types: { modx: 'n' } });
    expect(model.svg).toBeUndefined();
    expect(model.problem).toContain('no transistor of the model modx');
  });

  it('is missing where nothing can be read, and the report has the reason', () => {
    const { svg, report, problem } = schematicOf('simulator lang=spectre\nM1 (a b c d) nch w=1u');
    expect(svg).toBeUndefined();
    expect(problem).toContain('no part to draw');
    expect(report.unread[0].reason).toContain('Spectre');
  });

  it('leaves out a line that cannot be read, and the report has the line', () => {
    const { svg, report } = schematicOf(OTA.replace('.ends', 'M6 out ib vss\n.ends'));
    expect(svg).not.toContain('<g data-part="M6">');
    expect(report.unread).toEqual([
      { line: 7, text: 'M6 out ib vss', reason: 'M6 needs four nodes and a model.' },
    ]);
  });

  it('reads the CDL of a schematic editor', () => {
    const { report, svg } = schematicOf(`*.BIPOLAR
*.SCALE METER
*.GLOBAL vdd!
+        gnd!
.SUBCKT stage in out
*.PININFO in:I out:O
MM0 net1 in gnd! gnd! nch W=4u L=500n M=2 $X=100 $Y=200
MM1 net1 net1 vdd! vdd! pch W=4u L=500n M=2
CC0 net1 out 1p $[mimcap] $SUB=gnd!
RR0 out gnd! 2K $[rnpoly] $W=1u $L=20u
QQ0 gnd! gnd! out pnp5 M=1 $EA=2.5e-11
.ENDS
.SUBCKT top IN OUT<0>
XI0 IN OUT<0> / stage
.ENDS`);
    for (const name of ['MM0', 'MM1', 'CC0', 'RR0', 'QQ0'])
      expect(svg).toContain(`<g data-part="XI0.${name}">`);
    expect(report.circuit).toBe('top');
    expect([report.notes, report.unread, report.faults]).toEqual([[], [], []]);
  });

  it('says that a type is for no model where its name is that of a circuit', () => {
    const { problem } = schematicOf(`${OTA}\nX1 a b c d e f ota`, { types: { ota: 'n' } });
    expect(problem).toBe('The circuit has no transistor of the model ota.');
  });

  it('shows eight equal bipolar transistors as one, and names each of them', () => {
    const large = Array.from({ length: 8 }, (_, i) => `XQ${i + 2} 0 0 b 0 pnp_05v5`).join('\n');
    const { svg, report } = schematicOf(`t\nXQ1 0 0 a 0 pnp_05v5\nR1 a b 1k\n${large}`);
    expect(svg!.match(/<g data-part=/g)).toHaveLength(3);
    const drawn = svg!.split('<g data-part="XQ2">')[1];
    expect(drawn).toMatch(/^<title>XQ2, XQ3, XQ4, XQ5, XQ6, XQ7, XQ8, XQ9<\/title>/);
    expect(drawn.split('</g><g')[0]).toContain('>×8</text>');
    expect(report.notes).toHaveLength(2);
    expect(report.faults).toEqual([]);
  });
});
