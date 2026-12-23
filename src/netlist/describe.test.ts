// The sentences of a comparison: each keeps the standard of the other texts of the app, and each
// names what differs, what both sides have there and what to look at again.

import { describe, expect, it } from 'vitest';
import { standardProblems } from '../sheet/describe';
import { loadLibrary } from '../sheet/library.fixtures';
import { spiceText } from '../sheet/spice';
import { compareNetlist } from './compare';
import {
  caseOf,
  circuitOf,
  compare,
  edited,
  load,
  plain,
  subcircuit,
  twoStage,
  twoStageText,
} from './compare.fixtures';
import { comparisonOutcome, differenceTexts, foundTexts, undecidedText } from './describe';

const c = twoStage();
const text = twoStageText(c);
type Edit = readonly [string, string];
const plus = (line: string): Edit => ['.ends', `${line}\n.ends`];
/** The one difference of an edited netlist, as plain text. */
const only = (
  ...edits: readonly Edit[]
): Record<'head' | 'sheet' | 'netlist' | 'look', unknown> => {
  const all = differenceTexts(compare(c, edited(text, ...edits)), c.doc);
  expect(all).toHaveLength(1);
  const [d] = all;
  return {
    head: plain(d.head),
    sheet: d.sheet.map(plain),
    netlist: d.netlist.map(plain),
    look: d.look.map(plain),
  };
};
const outcome = (t: string, options = {}): string =>
  comparisonOutcome(compare(c, t, options), 'ota.spice').text;

describe('the sentence of a difference', () => {
  it('names a transistor that only the netlist has, and what reads its node', () => {
    expect(only(plus('M9 out en 0 0 nmos W=1u L=0.5u'))).toEqual({
      head: 'M9 is only in the netlist.',
      sheet: ['no such part'],
      netlist: ['M9 out en 0 0 nmos'],
      look: [
        'It adds a drain at out.',
        expect.stringMatching(/^Look at .*Rout.* again, because they read a part there\.$/),
        expect.stringMatching(/^\d+ more results? reads? them\.$/),
      ],
    });
  });

  it('says so where nothing reads the node', () => {
    const bias = load('mirrors-bias/nmos-bias-reference.json');
    const [d] = differenceTexts(
      compare(bias, edited(subcircuit(bias, 'vdd vb'), plus('M9 vb en 0 0 nmos W=1u L=1u'))),
      bias.doc,
    );
    expect(d.look.map(plain)).toEqual([
      'It adds a drain at vb.',
      'No equation reads a part there.',
    ]);
  });

  it('names a transistor that only the sheet has', () => {
    expect(only(['Mld2 out vbn 0 0 nmos W=1.03142u L=0.5u m=3\n', ''])).toMatchObject({
      head: 'ld2 is only in the sheet.',
      sheet: ['n-channel, drain at out, gate at vbn and source at gnd'],
      netlist: ['no such part'],
    });
    expect(only(['Mld2 out vbn 0 0 nmos W=1.03142u L=0.5u m=3', 'Mld2 out vbn 0'])).toMatchObject({
      head: 'ld2 is only in the sheet, or in a line that was not read.',
    });
  });

  it('names a node, what shares it and what stands between', () => {
    expect(only(['CCc o1 out 3p', 'CCc z out 3p\nRz o1 z 1k'])).toMatchObject({
      head: 'Cc and the rest of o1 share a node in the sheet, and not in the netlist.',
      sheet: ['node o1 has the gate of s2, the drains of ld1o and ino, and Cc'],
      netlist: [
        'node z has Cc',
        'node o1 has the gate of s2, and the drains of ld1o and ino',
        'Rz o1 z 1k connects the two',
      ],
    });
    // Two parts at a node are both named.
    const five = load('stages/cs-amp-resistive-load.json');
    const [d] = differenceTexts(
      compare(five, spiceText(five.net).replace(/^(M\S+ +)out/m, '$1other')),
      five.doc,
    );
    expect(plain(d.head)).toMatch(/share a node in the sheet, and not in the netlist\.$/);
  });

  it('writes a ratio as the sheet does, and the sizes of the netlist', () => {
    expect(only(['m=3', 'm=2'])).toMatchObject({
      head: 'W of ld2 is 3 × bias in the sheet and 2 × bias in the netlist.',
      sheet: ['W = K2*bias__W'],
      netlist: ['Mld2 has 2.063 µm and Mbias has 1.031 µm'],
    });
    expect(only(['W=1.03142u L=0.5u m=3', 'W=1.03142u L=1u m=3'])).toMatchObject({
      head: 'ld2 and bias have the same L in the sheet, and not in the netlist.',
      netlist: ['Mld2 has 1 µm and Mbias has 500 nm'],
    });
  });

  it('writes the fingers of a mirror, and what to do', () => {
    expect(only(['W=1.03142u L=0.5u m=3', 'W=3.09426u L=0.5u'])).toEqual({
      head: "ld2 has fingers of 3.094 µm and bias of 1.031 µm, so their currents don't follow W.",
      sheet: ['W of ld2 is 3 × bias'],
      netlist: ['Mld2 is 1 × 3.094 µm', 'Mbias is 1 × 1.031 µm'],
      look: ['Draw both with the same finger width.'],
    });
  });

  it('names a component by its block', () => {
    const r = compare(c, edited(text, ['Iiref vdd vbn 20u\n', '']));
    expect(r.extra.map((x) => x.part)).toEqual(['bias__iref']);
  });
});

describe('the outcome in a few words', () => {
  const other = text.replace(/\bvinp\b/g, 'PLUS').replace(/\bvinn\b/g, 'MINUS');
  it('is the same circuit only where everything was checked', () => {
    expect(comparisonOutcome(compare(c, text), 'ota.spice')).toEqual({
      same: true,
      text: 'same circuit as ota.spice',
    });
    expect(outcome(other)).toBe('same circuit as ota.spice, 2 ports not checked');
    expect(outcome(edited(text, plus('M9 out en')))).toBe(
      'same circuit as ota.spice, not all lines read',
    );
  });
  it('counts the differences', () => {
    expect(outcome(edited(text, ['m=3', 'm=2']))).toBe('differs from ota.spice in 1 place');
    expect(outcome(edited(text, ['m=3', 'm=2'], plus('M9 out en 0 0 nmos W=1u L=1u')))).toBe(
      'differs from ota.spice in 2 places',
    );
  });
  it('is another circuit where too much differs', () => {
    expect(outcome('.subckt x a b\nM1 a b 0 0 nmos W=1u L=1u\n.ends')).toBe(
      'too different from ota.spice to compare',
    );
  });
});

describe('what was found', () => {
  const found = (t: string): string[] => foundTexts(compare(c, t)).map(plain);
  it('counts the transistors and the sizes that differ', () => {
    expect(found(text)).toEqual([
      'All 8 transistors of the sheet are found.',
      'W and L are equal in all 8.',
    ]);
    expect(found(edited(text, ['m=3', 'm=2']))[1]).toBe('W or L differs in 1 of 8.');
    expect(found(text.replace(/L=0.5u/g, 'L=0.4u'))[1]).toBe('W or L differs in all 8.');
    expect(found(edited(text, ['W=1.03142u L=0.5u m=3', 'W=w2 L=0.5u']))[2]).toBe(
      'Mld2 has no number for W or L, so its ratios are not compared.',
    );
  });
  it('names the parts that fit in more than one way', () => {
    const pair = load('otas/differential-pair-tail.json');
    const r = compare(
      pair,
      subcircuit(pair, 'a b c d vdd').replace(/\b(vin|out)([pn])\b/g, 'x$1$2'),
    );
    expect(r.undecided.map((g) => plain(undecidedText(g)))).toEqual([
      'in (1) and in (2) can each be Min_0 or Min_1.',
    ]);
  });
});

it('every sentence keeps the standard, for each library circuit and each part changed', () => {
  const broken: string[] = [];
  for (const { doc } of loadLibrary()) {
    const x = caseOf(doc);
    if (!x.net.circuit) continue;
    const lines = spiceText(x.net).split('\n');
    lines.forEach((l, i) => {
      if (!/^[MRC]/.test(l)) return;
      const without = lines.filter((_, k) => k !== i);
      const moved = lines.map((m, k) => (k === i ? m.replace(/^(\S+ +)\S+/, '$1elsewhere') : m));
      const wide = lines.map((m, k) => (k === i ? m.replace(/W=\S+/, 'W=77u') : m));
      const more = [
        ...lines.slice(0, i),
        l.replace(/^(.)/, '$1x_').replace(/L=\S+/, 'L=9u'),
        ...lines.slice(i),
      ];
      for (const t of [without, moved, wide, more]) {
        const r = compareNetlist(x.doc, x.net, circuitOf(t.join('\n')));
        if (r.state !== 'compared') continue;
        const texts = differenceTexts(r, x.doc);
        for (const s of [...texts.flatMap((d) => [d.head, ...d.look]), ...foundTexts(r)])
          for (const p of standardProblems(s)) broken.push(`${p}: ${plain(s)}`);
        for (const d of texts)
          if (!d.sheet.length || !d.netlist.length)
            broken.push(`one side is empty: ${plain(d.head)}`);
      }
    });
  }
  expect([...new Set(broken)]).toEqual([]);
});
