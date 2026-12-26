import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { equationHtml } from './mathml';
import { qLabel } from './labels';
import { withJoinedNames } from '../../src/sheet/file';

/** The drawing as one line of text: a fraction as [a / b], a root as √[a], a power as a^[b] and a
 *  subscript as a_b. Every tag must be closed. */
function read(html: string): string {
  const open: string[] = [];
  const parts: string[][] = [[]];
  const join: Record<string, (p: string[]) => string> = {
    mfrac: (p) => `[${p[0]} / ${p[1]}]`,
    msqrt: (p) => `√[${p.join('')}]`,
    msup: (p) => `${p[0]}^[${p[1]}]`,
    msub: (p) => `${p[0]}_${p[1]}`,
    mtable: (p) => `{${p.join('; ')}}`,
    mtr: (p) => p.join(' '),
  };
  for (const [tok, close, tag] of html
    .replaceAll('<wbr>', '')
    .matchAll(/<(\/?)([a-z]+)[^>]*>|[^<]+/g)) {
    if (tag === undefined) parts.at(-1)!.push(tok);
    else if (!close) {
      open.push(tag);
      parts.push([]);
    } else {
      expect(open.pop()).toBe(tag);
      const inner = parts.pop()!;
      parts.at(-1)!.push(join[tag]?.(inner) ?? inner.join(''));
    }
  }
  expect(open).toEqual([]);
  return parts[0]
    .join('')
    .replace(/&nbsp;/g, ' ')
    .replace(/&gt;/g, '>');
}
const drawn = (expr: string, stack = 0): string => read(equationHtml(expr, stack));

describe('equationHtml', () => {
  it.each([
    ['a/(2*pi*CL)', '[a / 2πCL]'],
    ['a*b', 'a·b'],
    ['a*(b + c)*d', 'a(b+c)d'],
    ['2*sqrt(a)*b', '2√[a]·b'],
    ['a*2', 'a·2'],
    ['2*3^x', '2·3^[x]'],
    ['pi*2', 'π·2'],
    ['a/b*c', '[a / b]·c'],
    ['a/b/c', '[[a / b] / c]'],
    ['par(a, b)', 'a∥b'],
    ['a || b || c', 'a∥b∥c'],
    ['gm*(a || b)', 'g_m(a∥b)'],
    ['par(a + b, c*d)', '(a+b)∥c·d'],
    ['x + par(a, b)', 'x+(a∥b)'],
    ['x*par(a, b)', 'x(a∥b)'],
    ['1/par(a, b)', '[1 / a∥b]'],
    ['abs(a - b)', '|a−b|'],
    ['min(a, b + c)', 'min(a,b+c)'],
    ['log10(a)', 'log_10(a)'],
    ['ln(a)', 'ln(a)'],
    ['dB(a)', 'dB(a)'],
    ['deg(a)', 'deg(a)'],
    ['atan(a)', 'arctan(a)'],
    ['exp(a/b)', 'e^[[a / b]]'],
    ['a > 0 ? b : c', '{{b if a>0; c otherwise}'],
    ['x*(a > 0 ? b : c)', 'x({{b if a>0; c otherwise})'],
    ['not (a or b) ? 1 : 0', '{{1 if not (a or b); 0 otherwise}'],
    ['a > 0 and not b or c == d ? 1 : 0', '{{1 if a>0 and not b or c=d; 0 otherwise}'],
  ])('draws %s', (expr, want) => expect(drawn(expr)).toBe(want));

  it('puts brackets where the engine calculates a part first', () => {
    expect(drawn('a - (b - c)')).toBe('a−(b−c)');
    expect(drawn('a - (b + c)*d')).toBe('a−(b+c)d');
    expect(drawn('(a*b)^2')).toBe('(a·b)^[2]');
    expect(drawn('(a/b)^2')).toBe('([a / b])^[2]');
    expect(drawn('(a^2)^3')).toBe('(a^[2])^[3]');
    expect(drawn('a^2^3')).toBe('a^[2^[3]]');
    expect(drawn('exp(a)^2')).toBe('(e^[a])^[2]');
    expect(drawn('gm_id^2')).toBe('(g_m/I_D)^[2]');
    expect(drawn('gm_id*(a + b)')).toBe('g_m/I_D·(a+b)');
    // The engine squares −a here, and it negates the square there.
    expect(drawn('(-a)^2')).toBe('(−a)^[2]');
    expect(drawn('-a^2')).toBe('−a^[2]');
    expect(drawn('a^-b^2')).toBe('a^[−b^[2]]');
    expect(drawn('a*-b')).toBe('a(−b)');
    expect(drawn('a + -b*c')).toBe('a+(−b·c)');
    expect(drawn('-a + b')).toBe('−a+b');
  });

  it('draws a name as the labels do, with its block in the subscript', () => {
    expect(drawn('casc_n__gm')).toBe('g_m,casc_n');
    expect(drawn('CL + C_L')).toBe('CL+C_L');
    for (const name of ['gm_id_casc', 'vstar_in', 'in__ft_eff', 'cgg', 'Av_target', 'id_w'])
      expect(drawn(name)).toBe(
        read(
          qLabel(name)
            .replace(/<(\/?)sub>/g, '<$1i>_')
            .replace(/<\/i>_/g, '</i>'),
        ),
      );
  });

  it('draws the voltage and the capacitance of a node as typed', () => {
    expect(drawn('V(net_1) + 2*C(net_1)')).toBe('V(net_1)+2C(net_1)');
  });

  it('makes a button of each name that opens a list', () => {
    const html = equationHtml('C(out)*C(x_1) + CL', 0, (name) => name.startsWith('C('));
    expect(
      [...html.matchAll(/<button [^>]*data-list-of="([^"]*)"[^>]*>([^<]*)</g)].map((m) =>
        m.slice(1),
      ),
    ).toEqual([
      ['C(out)', 'C(out)'],
      ['C(x_1)', 'C(x_1)'],
    ]);
    expect(read(html)).toBe(drawn('C(out)*C(x_1) + CL'));
  });

  it('writes a number as the app writes a pure number', () => {
    expect(drawn('100m')).toBe('0.1');
    expect(drawn('3k')).toBe('3000');
    expect(drawn('20u')).toBe('2e-5');
    expect(drawn('W/1e-6')).toBe('[W / 1e-6]');
  });

  it('starts a formula of its own at each sign and comparison, where a line can break', () => {
    const count = (expr: string) => equationHtml(expr).match(/<math/g)?.length;
    expect(count('a + b*(c + d) - e')).toBe(3);
    expect(count('a - b >= c + d')).toBe(4);
    expect(drawn('a - b >= c + d')).toBe('a−b≥c+d');
  });

  it('stacks the terms of a root and the arguments of a function, the outer level first', () => {
    expect(drawn('sqrt(a + b - c)', 1)).toBe('√[{a; +b; −c}]');
    expect(drawn('2*min(a, max(b, c))', 1)).toBe('2min({a,; max(b,c)})');
    expect(drawn('2*min(a, max(b, c))', 2)).toBe('2min({a,; max({b,; c})})');
    expect(equationHtml('sqrt(a*b)', 1)).toBe(equationHtml('sqrt(a*b)'));
  });

  it('shows every argument of a call with the wrong number of them', () => {
    expect(drawn('sqrt(a, b)')).toBe('sqrt(a,b)');
    expect(drawn('par(a)')).toBe('par(a)');
  });

  it('shows text that is no expression as typed, and escapes all of it', () => {
    for (const text of ['a +', 'a b', 'x.y', '"text"', '', 'a % b', 'a ? <img src=x> : 1'])
      expect(equationHtml(text)).toContain(
        `<code>${text.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</code>`,
      );
    expect(equationHtml('a<b>c')).not.toMatch(/<b>/);
    expect(equationHtml('a > "x" onclick="y"')).not.toMatch(/" onclick="/);
  });

  it('draws every equation, check and bias of the library', () => {
    const dir = fileURLToPath(new URL('../../sheets/', import.meta.url));
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' });
    let equations = 0;
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === 'object')
        for (const [key, v] of Object.entries(node)) {
          if (['expr', 'lhs', 'rhs'].includes(key) && typeof v === 'string') {
            const expr = withJoinedNames(v);
            expect(equationHtml(expr), v).not.toContain('<code>');
            read(equationHtml(expr, 3));
            if (key === 'expr') equations++;
          } else walk(v);
        }
    };
    for (const f of files.filter((f) => f.endsWith('.json')))
      walk(JSON.parse(readFileSync(dir + f, 'utf8')));
    expect(equations).toBeGreaterThan(300);
  });
});
