// The picture of a drawing as SVG text.

import { describe, expect, it } from 'vitest';
import { drawCircuit, svgOf } from '.';
import { CIRCUITS, circuitOf } from './circuits.fixtures';

const count = (s: string, what: RegExp): number => [...s.matchAll(what)].length;

describe('the picture', () => {
  it.each(Object.entries(CIRCUITS))(
    'has each part, port, dot and jump of %s',
    (_, { parts, ports }) => {
      const d = drawCircuit(circuitOf(parts, ports));
      const svg = svgOf(d);
      for (const name of Object.keys(parts)) expect(svg).toContain(`<g data-part="${name}">`);
      expect(count(svg, /<circle/g)).toBe(d.dots.length + d.ports.length);
      expect(count(svg.split('<g')[0], /a\.5 \.5|a0\.5 0\.5/g)).toBe(d.crossings.length);
      expect(svg).not.toMatch(/NaN|undefined/);
    },
  );

  // `vitest run -u` writes the file again after a change of the drawing.
  it('is the one in the README', async () => {
    const { parts, ports } =
      CIRCUITS['a bandgap with an amplifier that is not known, and a switch of an unknown type'];
    const svg = svgOf(drawCircuit(circuitOf(parts, ports)));
    const onWhite = svg.replace('<svg ', '<svg style="background:#fff;color:#1b1f24" ');
    await expect(onWhite).toMatchFileSnapshot('../pictures/bandgap.svg');
  });

  it('turns a diode so that it points to its cathode', () => {
    const turned = (between: string): boolean => {
      const c = circuitOf({ D1: `D ${between}`, M1: 'p out in vdd vdd' }, ['vdd', 'in', 'out']);
      return svgOf(drawCircuit(c)).includes('rotate(180)');
    };
    expect(turned('out gnd')).toBe(false);
    expect(turned('gnd out')).toBe(true);
  });

  it('writes a name that has a character of the markup', () => {
    const c = circuitOf({ 'R<0>': 'R d<0> a&b' }, ['d<0>', 'a&b']);
    const svg = svgOf(drawCircuit(c));
    expect(svg).toContain('R&lt;0&gt;');
    expect(svg).toContain('a&amp;b');
    expect(svg).not.toContain('<0>');
  });
});
