// The picture of a drawing as SVG text.

import { describe, expect, it } from 'vitest';
import { drawCircuit, svgOf, type Part } from '.';
import { CIRCUITS, circuitOf } from './circuits.fixtures';
import type { Transistor } from './parts';
import { touching } from './readback';

const count = (s: string, what: RegExp): number => [...s.matchAll(what)].length;

describe('the picture', () => {
  it.each(Object.entries(CIRCUITS))(
    'has each part, port, dot and jump of %s',
    (_, { parts, ports }) => {
      const d = drawCircuit(circuitOf(parts, ports), {}, { lineJumps: true });
      const svg = svgOf(d);
      for (const name of Object.keys(parts)) expect(svg).toContain(`<g data-part="${name}">`);
      expect(count(svg, /<circle/g)).toBe(d.dots.length + d.ports.length);
      const lines = svg.split('<g data-part')[0];
      expect(count(lines, /a0\.5 0\.5/g)).toBe(d.crossings.length);
      expect(svg).not.toMatch(/NaN|undefined/);
    },
  );

  // `vitest run -u` writes the file again after a change of the drawing.
  it('is the one in the README', async () => {
    const { parts, ports } =
      CIRCUITS['a bandgap with an amplifier that is not known, and a switch of an unknown type'];
    const svg = svgOf(drawCircuit(circuitOf(parts, ports)), { page: true });
    await expect(svg).toMatchFileSnapshot('../pictures/bandgap.svg');
  });

  it('turns a diode so that it points to its cathode', () => {
    const turned = (between: string): boolean => {
      const c = circuitOf({ D1: `D ${between}`, M1: 'p out in vdd vdd' }, ['vdd', 'in', 'out']);
      return svgOf(drawCircuit(c)).includes('rotate(180)');
    };
    expect(turned('out gnd')).toBe(false);
    expect(turned('gnd out')).toBe(true);
  });

  it('has the body and the size of a transistor that lies down on the line of its name', () => {
    const { parts, ports } = CIRCUITS['a latch with a reset switch'];
    const latch = circuitOf(parts, ports);
    const sized = latch.parts.map((p): Part =>
      p.name === 'M6' ? { ...(p as Transistor), b: 'well', value: '2/0.18', room: 5 } : p,
    );
    const svg = svgOf(drawCircuit({ ...latch, parts: sized }));
    const [, own] = svg.split('<g data-part="M6">');
    expect(own.split('</text>')[0]).toMatch(
      />M6<tspan [^>]*>b: well<\/tspan><tspan [^>]*data-value=""[^>]*>2\/0\.18<\/tspan>$/,
    );
  });

  it('has all words of a name on one line over a part that lies down', () => {
    const { parts, ports } = CIRCUITS['a latch with a reset switch'];
    const latch = circuitOf(parts, ports);
    const named = latch.parts.map((p) => (p.name === 'M6' ? { ...p, label: 'reset switch' } : p));
    const svg = svgOf(drawCircuit({ ...latch, parts: named }));
    expect(svg).toContain('>reset switch</text>');
  });

  it('names the group of each node, and leaves a place for each value', () => {
    const { parts, ports } = circuitOf({ M1: 'n out in gnd gnd', I1: 'I vdd out' }, [
      'vdd',
      'in',
      'out',
    ]);
    const [m1, i1] = parts;
    const svg = svgOf(
      drawCircuit({
        parts: [m1, { ...i1, label: 'bias current', room: 8 } as Part],
        ports,
        rooms: { vdd: 6 },
      }),
    );
    const groupOf = (of: string): string => svg.split(`<g data-${of}">`)[1].split('</text>')[0];
    for (const node of ['vdd', 'in', 'out', 'gnd']) expect(groupOf(`line="${node}`)).toContain('M');
    expect(groupOf('node="vdd')).toMatch(/>vdd<tspan .*data-value=""><\/tspan>$/);
    expect(groupOf('node="in')).not.toContain('data-value');
    expect(groupOf('part="M1')).not.toContain('data-value');
    // A name of two words stands on two lines.
    expect(groupOf('part="I1')).toMatch(/>bias$/);
    expect(svg).toMatch(
      />bias<\/text><text [^>]*>current<\/text><text [^>]*data-value=""><\/text><\/g>/,
    );
  });

  it('writes the value of a part under its name, or after it where the part lies down', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const circuit = circuitOf(parts, ports);
    const values: Record<string, string> = { MP: '50/0.18 ×40', CC: '1p', R1: '<r>' };
    const valued = circuit.parts.map((p) =>
      p.name in values ? { ...p, value: values[p.name] } : p,
    ) as Part[];
    const d = drawCircuit({ ...circuit, parts: valued });
    const svg = svgOf(d);
    const textsAt = (name: string): string[] =>
      [
        ...svg
          .split(`<g data-part="${name}">`)[1]
          .split('</g><g')[0]
          .matchAll(/>([^<>]+)</g),
      ].map((m) => m[1]);
    expect(textsAt('MP')).toEqual(['MP', '50/0.18 ×40']);
    expect(textsAt('CC')).toEqual(['CC', '1p']);
    expect(textsAt('R1')).toEqual(['R1', '&lt;r&gt;']);
    expect(textsAt('M1')).toEqual(['M1']);
    expect(touching(d)).toEqual([]);
  });

  it('gives each part and each name of a node an area to click on, as wide as its text', () => {
    const [parts, ports] = [{ M1: 'n out in gnd gnd' }, ['in', 'out']];
    const areas = (label: string): number[] => {
      const circuit = circuitOf(parts, ports);
      const long = circuit.parts.map((p) => ({ ...p, label }));
      const svg = svgOf(drawCircuit({ ...circuit, parts: long }));
      const all = svg.matchAll(
        /<g data-(?:part|node)="\w+"><rect data-area="" [^>]*width="([^"]+)"/g,
      );
      return [...all].map(([, width]) => Number(width));
    };
    const [short, long] = [areas('M1'), areas('MINPUTPAIR')];
    expect(short.length).toBe(4);
    expect(long[0]).toBeGreaterThan(short[0]);
    expect(long.slice(1)).toEqual(short.slice(1));
  });

  it('gives each text the width that the places have room for, but not a value that a page fills', () => {
    const { parts, ports } = circuitOf({ MWIDE: 'n out in gnd gnd' }, ['in', 'out']);
    const svg = svgOf(drawCircuit({ parts: [{ ...parts[0], room: 8 } as Part], ports }));
    const long = (name: string): number =>
      Number(new RegExp(`textLength="([^"]+)"[^>]*>${name}</text>`).exec(svg)?.[1]);
    // The widths of the letters in thousandths of their height, which is 1.35 steps.
    expect(long('MWIDE')).toBeCloseTo(((833 + 944 + 278 + 722 + 667) * 1.35) / 1000, 2);
    expect(long('out')).toBeCloseTo(((556 + 556 + 278) * 1.35) / 1000, 2);
    expect(svg).toMatch(/<text ((?!textLength)[^>])*data-value=""><\/text>/);
  });

  it('writes a name that has a character of the markup', () => {
    const c = circuitOf({ 'R<0>': 'R d<0> a&b' }, ['d<0>', 'a&b']);
    const svg = svgOf(drawCircuit(c));
    expect(svg).toContain('R&lt;0&gt;');
    expect(svg).toContain('a&amp;b');
    expect(svg).not.toContain('<0>');
  });
});
