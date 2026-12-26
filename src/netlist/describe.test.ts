// The sentences of a comparison: each keeps the standard of the other texts of the app, and each
// names what differs, what both sides have there and what to look at again.

import { describe, expect, it } from 'vitest';
import { standardProblems } from '../sheet/describe';
import { loadLibrary } from '../sheet/library.fixtures';
import { spiceText } from '../sheet/spice';
import {
  caseOf,
  circuitOf,
  compare,
  compareWith,
  edited,
  load,
  plain,
  subcircuit,
  twoStage,
  twoStageText,
  type Case,
} from './compare.fixtures';
import type { Comparison } from './compare';
import {
  comparisonOutcome,
  deviceTypeText,
  differenceTexts,
  extraSummary,
  foundTexts,
  namesText,
  portsSummary,
  transistorsSummary,
  undecidedText,
  type DifferenceRow,
} from './describe';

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

  it('names a value as the sheet does on the screen', () => {
    const five = load('otas/five-transistor-ota.json');
    const [d] = differenceTexts(
      compare(
        five,
        edited(subcircuit(five, 'vinp vinn out vdd'), plus('M9 out en 0 0 nmos W=1u L=1u')),
      ),
      five.doc,
    );
    // The sheet requires a current that gives mir_err, and calls that value the mirror current error.
    expect(plain(d.look[1])).toMatch(/^Look at mirror current error, .*Rout.* again, because/);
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
    expect(only(['Mld2_load out vbn 0 0 nmos W=1.03142u L=0.5u m=3\n', ''])).toMatchObject({
      head: 'ld2.load is only in the sheet.',
      sheet: ['n-channel, drain at out, gate at vbn and source at gnd'],
      netlist: ['no such part'],
    });
    expect(
      only(['Mld2_load out vbn 0 0 nmos W=1.03142u L=0.5u m=3', 'Mld2_load out vbn 0']),
    ).toMatchObject({
      head: 'ld2.load is only in the sheet, or in a line that was not read.',
    });
  });

  it('names a node, what shares it and what stands between', () => {
    expect(only(['CCc o1 out 3p', 'CCc z out 3p\nRz o1 z 1k'])).toMatchObject({
      head: 'Cc and the rest of o1 share a node in the sheet, not in the netlist.',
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
    expect(plain(d.head)).toMatch(/share a node in the sheet, not in the netlist\.$/);
  });

  it('writes a ratio as the sheet does, and the sizes of the netlist', () => {
    expect(only(['m=3', 'm=2'])).toMatchObject({
      head: 'W of ld2.load is 3 × bias.ref in the sheet and 2 × bias.ref in the netlist.',
      sheet: ['ld2.load has 3.094 µm and bias.ref has 1.031 µm'],
      netlist: ['Mld2_load has 2.063 µm and Mbias_ref has 1.031 µm'],
    });
    expect(only(['W=1.03142u L=0.5u m=3', 'W=1.03142u L=1u m=3'])).toMatchObject({
      head: 'ld2.load and bias.ref have the same L in the sheet, not in the netlist.',
      netlist: ['Mld2_load has 1 µm and Mbias_ref has 500 nm'],
    });
  });

  it('writes the fingers of a mirror, and what to do', () => {
    expect(only(['W=1.03142u L=0.5u m=3', 'W=3.09426u L=0.5u'])).toEqual({
      head: "ld2.load has fingers of 3.094 µm and bias.ref of 1.031 µm, so their currents don't follow W.",
      sheet: ['W of ld2.load is 3 × bias.ref'],
      netlist: ['Mld2_load is 1 × 3.094 µm', 'Mbias_ref is 1 × 1.031 µm'],
      look: ['Draw both with the same finger width.'],
    });
  });

  it('writes fingers of another width than those of the tables, with how each side draws them', () => {
    expect(only(['pmos W=4.95684u L=0.5u m=1', 'pmos W=2.5u L=0.5u m=2'])).toEqual({
      head: 's2 has fingers of 10 µm in the sheet and of 2.5 µm in the netlist.',
      sheet: ['s2 is 1 × 4.957 µm'],
      netlist: ['Ms2 is 2 × 2.5 µm'],
      look: ['Draw fingers of about 10 µm in the schematic, or load tables for fingers of 2.5 µm.'],
    });
    const both = only(
      ['pmos W=0.281729u L=0.5u m=1', 'pmos W=0.281729u L=0.5u m=1 nf=2'],
      ['pmos W=0.281729u L=0.5u m=1\n', 'pmos W=0.281729u L=0.5u m=1 nf=2\n'],
    );
    expect(both.head).toBe(
      'ld1 and ld1o have fingers of 10 µm in the sheet and of 140.9 nm in the netlist.',
    );
  });

  it('names two devices, short where they are of one library', () => {
    const table = (d: { polarity: string }) => `sky130_fd_pr__${d.polarity}fet_01v8`;
    const five = load('otas/five-transistor-ota.json');
    const lvt = subcircuit(five, 'vinp vinn out vdd')
      .replace(/^(Minr? .*) nmos /gm, '$1 sky130_fd_pr__nfet_01v8_lvt ')
      .replace(/ nmos /g, ' sky130_fd_pr__nfet_01v8 ')
      .replace(/ pmos /g, ' sky130_fd_pr__pfet_01v8 ');
    const circuit = circuitOf(lvt, (m) => ({
      kind: 'mos',
      polarity: m.includes('pfet') ? 'p' : 'n',
      unit: 1,
      width: 'all-fingers',
    }));
    const r = compareWith(five, circuit, { table });
    const [d, ...more] = differenceTexts(r, five.doc);
    expect(more).toEqual([]);
    expect(plain(d.head)).toBe(
      'in and inr are nfet_01v8 in the sheet and nfet_01v8_lvt in the netlist.',
    );
    expect(d.sheet.map(plain)).toEqual(['sized on the table of sky130_fd_pr__nfet_01v8']);
    expect(d.netlist.map(plain)).toEqual(['Min and Minr are sky130_fd_pr__nfet_01v8_lvt']);
    expect(d.look.map(plain)).toEqual([
      'Size them on a table of nfet_01v8_lvt, or change the device in the schematic.',
    ]);
    for (const l of [d.head, ...d.look]) expect(standardProblems(plain(l))).toEqual([]);
  });

  it('asks about two devices that nothing tells apart', () => {
    const r = compare(c, text, { table: (d) => (d.polarity === 'p' ? 'pmos' : 'nch_lvt') });
    const [open] = r.deviceTypes.filter((d) => d.same === undefined);
    expect(plain(deviceTypeText(open))).toBe('Is nch_lvt the same device as nmos?');
    expect(comparisonOutcome(r, 'ota.spice').text).toBe(
      'same circuit as ota.spice, 1 device type not checked',
    );
  });

  it('names a component by its block', () => {
    const r = compare(c, edited(text, ['Iiref vdd vbn 20u\n', '']));
    expect(r.extra.map((x) => x.part)).toEqual(['bias__iref']);
  });
});

describe('the row of a difference', () => {
  /** The rows of a comparison as plain text: what differs, the sheet, the netlist, what to look at. */
  const rows = (x: Case, r: Comparison): string[][] =>
    differenceTexts(r, x.doc).map(({ row }) =>
      [row.what, row.sheet, row.netlist, ...(row.look ? [row.look] : [])].map(plain),
    );
  const row = (...edits: readonly Edit[]): string[][] =>
    rows(c, compare(c, edited(text, ...edits)));
  const five = load('otas/five-transistor-ota.json');
  const fiveText = subcircuit(five, 'vinp vinn out vdd');
  const looks = (names: string): unknown =>
    expect.stringMatching(new RegExp(`^look at ${names} and \\d+ more results?$`));

  it('has the ratio of a width or a length', () => {
    expect(row(['m=3', 'm=2'])).toEqual([['W of ld2.load', '3 × bias.ref', '2 × bias.ref']]);
    expect(row(['W=1.03142u L=0.5u m=3', 'W=1.03142u L=1u m=3'])).toEqual([
      ['L of ld2.load', '1 × bias.ref', '2 × bias.ref'],
    ]);
  });

  it('has the width of a finger, and keeps the sentence with the consequence', () => {
    const r = compare(c, edited(text, ['W=1.03142u L=0.5u m=3', 'W=3.09426u L=0.5u']));
    expect(rows(c, r)).toEqual([
      ['finger width of ld2.load', '1.031 µm', '3.094 µm, and 1.031 µm in bias.ref'],
    ]);
    expect(differenceTexts(r, c.doc)[0].row.headSaysMore).toBe(true);
  });

  it('has the devices without the name of their library', () => {
    const table = (d: { polarity: string }) => `sky130_fd_pr__${d.polarity}fet_01v8`;
    const lvt = fiveText
      .replace(/ nmos /g, ' sky130_fd_pr__nfet_01v8_lvt ')
      .replace(/^(Mldr? .*) pmos /gm, '$1 sky130_fd_pr__pfet_01v8_lvt ');
    const circuit = circuitOf(lvt, (m) => ({
      kind: 'mos',
      polarity: m.includes('pfet') ? 'p' : 'n',
      unit: 1,
      width: 'all-fingers',
    }));
    expect(rows(five, compareWith(five, circuit, { table }))).toEqual([
      [expect.stringMatching(/^device of [\w.]+ and 3 more$/), 'nfet_01v8', 'nfet_01v8_lvt'],
      ['device of ldr and ld', 'pfet_01v8', 'pfet_01v8_lvt'],
    ]);
  });

  it('says where a terminal is on each side', () => {
    const gate = /^(Mld \S+ )\S+/m;
    expect(rows(five, compare(five, fiveText.replace(gate, '$1vbn')))).toEqual([
      ['gate of ld', 'node mir', 'node vbn', looks('.*, .*')],
    ]);
    // One node of the netlist that is two in the sheet gives the same kind of row.
    expect(row(['CCc o1 out 3p', 'CCc z out 3p\nRz o1 z 1k'])).toEqual([
      ['Cc', 'node o1', 'node z', looks('.*, .*')],
    ]);
  });

  it('says that one node is two where as many terminals are on both', () => {
    const gates = /^(Mldr? \S+ )\S+/gm;
    expect(rows(five, compare(five, fiveText.replace(gates, '$1vx')))).toEqual([
      ['node mir', 'one node', 'nodes vx and mir', looks('.*, .*')],
    ]);
  });

  it('never has the same node on both sides', () => {
    // The nodes `mir` and `vbn` of the sheet are one node in the netlist, by the name of the smaller.
    const [kept, gone] = ['vbn', 'mir'];
    const merged = fiveText.replace(new RegExp(`\\b${gone}\\b`, 'g'), kept);
    expect(rows(five, compare(five, merged))).toEqual([
      ['node vbn', 'nodes mir and vbn', 'one node', looks('.*, .*')],
    ]);
  });

  it('names what each of the exchanged ports has on both sides, in the order of the ports', () => {
    const swapped = fiveText
      .replace(/\bvinp\b/g, 'X')
      .replace(/\bvinn\b/g, 'vinp')
      .replace(/\bX\b/g, 'vinn');
    expect(rows(five, compare(five, swapped))).toEqual([
      ['vinp and vinn', 'gates of inr and in', 'gates of in and inr'],
    ]);
    // An input that is exchanged with the output has more parts there.
    const out = fiveText
      .replace(/\bvinp\b/g, 'X')
      .replace(/\bout\b/g, 'vinp')
      .replace(/\bX\b/g, 'out');
    const [r] = rows(five, compare(five, out));
    expect(r[1]).not.toBe(r[2]);
  });

  it('has a part that only one side has', () => {
    expect(row(plus('M9 out en 0 0 nmos W=1u L=0.5u'))).toEqual([
      ['M9', 'no such part', 'n-channel transistor', looks('.*')],
    ]);
    expect(row(plus('Rx out vbn 1k'))).toEqual([
      ['Rx', 'no such part', '1 kΩ from out to vbn', looks('.*')],
    ]);
    // Without a value, the line of the file says what the part is.
    expect(row(plus('XZ1 out vbn missing_cell'))).toEqual([
      ['XZ1', 'no such part', 'XZ1 out vbn missing_cell', looks('.*')],
    ]);
    expect(row(['Mld2_load out vbn 0 0 nmos W=1.03142u L=0.5u m=3\n', ''])).toEqual([
      ['ld2.load', 'n-channel transistor', 'no such part'],
    ]);
    expect(row(['CCc o1 out 3p\n', ''])).toEqual([['Cc', '3 pF from o1 to out', 'no such part']]);
  });

  it('does not say that a part is missing where a line was not read', () => {
    const r = compare(
      c,
      edited(text, ['Mld2_load out vbn 0 0 nmos W=1.03142u L=0.5u m=3', 'Mld2_load out']),
    );
    expect(rows(c, r)).toEqual([['ld2.load', 'n-channel transistor', 'not found']]);
    const [d] = differenceTexts(r, c.doc);
    expect(d.row.headSaysMore).toBe(true);
    expect(d.netlist.map(plain)).toEqual(['not found']);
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
      'Mld2_load has no number for W or L, so its ratios are not compared.',
    );
  });
  it('names the parts that fit in more than one way', () => {
    const pair = load('otas/differential-pair-tail.json');
    const r = compare(
      pair,
      subcircuit(pair, 'a b c d vdd').replace(/\b(vin|out)([pn])\b/g, 'x$1$2'),
    );
    expect(r.undecided.map((g) => plain(undecidedText(g)))).toEqual([
      'in and in_b can each be Min or Min_b.',
    ]);
  });
});

describe('the short line of what needs nothing', () => {
  const said = (t: string): string => transistorsSummary(compare(c, t));
  it('counts the transistors, and those that are not compared', () => {
    expect(said(text)).toBe('all 8 found, W and L equal in all 8');
    expect(said(edited(text, ['m=3', 'm=2']))).toBe('all 8 found, W or L differs in 1 of 8');
    expect(said(edited(text, ['W=1.03142u L=0.5u m=3', 'W=w2 L=0.5u']))).toBe(
      'all 8 found, W and L equal in all 7, sizes of 1 not compared',
    );
    expect(
      transistorsSummary(
        compare(c, text, { table: (d) => (d.polarity === 'p' ? 'pmos' : undefined) }),
      ),
    ).toMatch(/, device of \d not compared$/);
  });
  it('counts the ports that are not checked', () => {
    expect(portsSummary(compare(c, text))).toMatch(/^all \d found$/);
    const other = text.replace(/\bvinp\b/g, 'PLUS').replace(/\bvinn\b/g, 'MINUS');
    expect(portsSummary(compare(c, other))).toMatch(/^all \d found, 2 not checked$/);
  });
  it('names the sources and loads of each side', () => {
    expect(plain(extraSummary(compare(c, text)))).toBe('');
    expect(plain(extraSummary(compare(c, edited(text, ['CCL', '* CCL']))))).toBe(
      'CL only in the sheet',
    );
  });
  it('counts the names that a short list leaves out', () => {
    const names = (n: number) =>
      plain(namesText(['a', 'b', 'c', 'd'].slice(0, n).map((x) => [{ kind: 'name', text: x }])));
    expect([1, 2, 3, 4].map(names)).toEqual(['a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  });
});

/** What is wrong with the cells of a row: one is empty, one breaks the standard, or both sides read
 *  the same. */
const rowProblems = ({ what, sheet, netlist, look }: DifferenceRow): string[] => {
  const cells = [what, sheet, netlist, ...(look ? [look] : [])];
  const row = cells.map(plain).join(' | ');
  return [
    ...(cells.every(plain) ? [] : [`a cell is empty: ${row}`]),
    ...cells.flatMap(standardProblems).map((p) => `${p}: ${row}`),
    ...(plain(sheet) === plain(netlist) ? [`both sides read the same: ${row}`] : []),
  ];
};

it('no row reads the same on both sides, for each library circuit and each two nodes joined', () => {
  const broken: string[] = [];
  let rows = 0;
  for (const { doc } of loadLibrary()) {
    const x = caseOf(doc);
    if (!x.net.circuit) continue;
    const lines = spiceText(x.net).split('\n');
    const isPart = (l: string): boolean => /^[MRC]/.test(l);
    const nodes = [...new Set(lines.filter(isPart).flatMap((l) => l.split(/ +/).slice(1, 3)))];
    nodes.forEach((node, i) => {
      const next = nodes[(i + 1) % nodes.length];
      const joined = lines.map((l) =>
        isPart(l) ? l.replace(new RegExp(`(?<= )${node}(?= )`, 'g'), next) : l,
      );
      const r = compareWith(x, circuitOf(joined.join('\n')));
      if (r.state !== 'compared') return;
      for (const d of differenceTexts(r, x.doc)) {
        rows++;
        broken.push(...rowProblems(d.row));
      }
    });
  }
  expect([...new Set(broken)]).toEqual([]);
  expect(rows).toBeGreaterThan(100);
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
        const r = compareWith(x, circuitOf(t.join('\n')));
        if (r.state !== 'compared') continue;
        const texts = differenceTexts(r, x.doc);
        for (const s of [...texts.flatMap((d) => [d.head, ...d.look]), ...foundTexts(r)])
          for (const p of standardProblems(s)) broken.push(`${p}: ${plain(s)}`);
        for (const d of texts) {
          if (!d.sheet.length || !d.netlist.length)
            broken.push(`one side is empty: ${plain(d.head)}`);
          broken.push(...rowProblems(d.row));
        }
      }
    });
  }
  expect([...new Set(broken)]).toEqual([]);
});
