// The circuit of a sheet file as the list that a drawing is made from: an OTA in two stages that has one of
// its two blocks with it.

import { drawCircuit } from '@gmid/circuit-drawing';
import { faultsOf } from '@gmid/circuit-drawing/readback';
import { describe, expect, it } from 'vitest';
import { circuitOf } from './circuit';
import { example } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';

const circuit = (file: FileSheet) => circuitOf(readSheet(file).lines!);

describe('the circuit of a sheet file', () => {
  const file = example('two-stage-ota');

  it('has the parts inside a block, and a box for a block whose sheet is not there', () => {
    const { parts, ports, undrawn } = circuit(file);
    expect(
      parts.map((p) => {
        if ('terminals' in p)
          return `${p.name}: box ${p.text} ${p.terminals.map((t) => `${t.name}=${t.node}`).join(' ')}`;
        const nodes = 'between' in p ? p.between : 'g' in p ? [p.d, p.g, p.s, p.b] : [];
        return `${p.name}: ${p.kind} ${nodes.join(' ')}`;
      }),
    ).toMatchInlineSnapshot(`
      [
        "first.tail: n first.tail vbn gnd gnd",
        "first.in: n o1 vinp first.tail gnd",
        "first.inr: n first.mir vinn first.tail gnd",
        "first.ldr: p first.mir first.mir vdd vdd",
        "first.ld: p o1 first.mir vdd vdd",
        "ld2: n out vbn gnd gnd",
        "s2: p out o1 vdd vdd",
        "CL: C out gnd",
        "Cc: C z out",
        "Rz: R o1 z",
        "bias: box mirrors-bias/nmos-bias-reference vdd=vdd vb=vbn",
      ]
    `);
    expect(ports).toMatchInlineSnapshot(`
      [
        "vdd",
        "vinp",
        "vinn",
        "out",
        "vdd",
        "vinp",
      ]
    `);
    expect(undrawn).toEqual([]);
  });

  it('can be drawn, and the drawing has the same connections', () => {
    const all = circuit(file);
    expect(faultsOf(drawCircuit(all), all)).toEqual([]);
  });

  it('has the parts that are not supported, by the names of their terminals', () => {
    const nodes = { c: 'gnd', b: 'gnd', e: 'x' };
    const elements = [
      { name: 'Q1', kind: 'unsupported', nodes, model: 'pnp5' },
      { name: 'Q2', kind: 'unsupported', nodes: { ...nodes, s: 'sub' }, model: 'q5' },
      { name: 'D1', kind: 'unsupported', nodes: { cathode: 'vdd', anode: 'out' } },
      { name: 'J1', kind: 'unsupported', nodes: { d: 'out', g: 'x', s: 'gnd' }, model: 'jn' },
    ];
    expect(circuit({ ...file, elements } as FileSheet).parts.filter((p) => /^[QDJ]/.test(p.name)))
      .toMatchInlineSnapshot(`
      [
        {
          "b": "gnd",
          "c": "gnd",
          "e": "x",
          "kind": "pnp",
          "name": "Q1",
        },
        {
          "b": "gnd",
          "c": "gnd",
          "e": "x",
          "kind": "bipolar",
          "name": "Q2",
          "s": "sub",
        },
        {
          "between": [
            "out",
            "vdd",
          ],
          "kind": "D",
          "name": "D1",
        },
        {
          "kind": "box",
          "name": "J1",
          "terminals": [
            {
              "name": "d",
              "node": "out",
            },
            {
              "name": "g",
              "node": "x",
            },
            {
              "name": "s",
              "node": "gnd",
            },
          ],
          "text": "jn",
        },
      ]
    `);
  });

  it('names a block that has neither a sheet nor a port, and draws nothing for it', () => {
    const blocks = [{ name: 'bias', ref: 'user/bias' }, file.blocks![1]];
    const { parts, undrawn } = circuit({ ...file, blocks } as FileSheet);
    expect(undrawn).toEqual(['bias']);
    expect(parts.map((p) => p.name)).not.toContain('bias');
  });
});
