// A sheet against a netlist: every library circuit finds itself in its own export, one change in the
// netlist gives one difference of the right kind, and nothing depends on names or on order.

import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../sheet/library.fixtures';
import { spiceText } from '../sheet/spice';
import {
  differencesIn,
  isSameCircuit,
  uncheckedDevices,
  uncheckedPorts,
  type Comparison,
} from './compare';
import {
  caseOf,
  circuitOf,
  compare,
  compareWith,
  edited,
  heads,
  load,
  subcircuit,
  twoStage,
  twoStageText,
} from './compare.fixtures';

const library = loadLibrary()
  .map(({ file, doc }) => ({ file, c: caseOf(doc) }))
  .filter(({ c }) => c.net.circuit);
const counts = (r: Comparison): Record<string, number> =>
  Object.fromEntries(
    Object.entries({
      misnamed: r.misnamed,
      nodes: r.nodeDifferences,
      onlyNetlist: r.onlyNetlist,
      onlySheet: r.onlySheet,
      extra: r.extra.filter((x) => x.difference),
      sizes: r.sizeDifferences,
      fingers: r.fingerDifferences,
      undecided: r.undecided,
    }).flatMap(([k, v]) => (v.length ? [[k, v.length]] : [])),
  );

/** A netlist text with every node renamed and its parts in the other order. */
function shuffled(text: string): string {
  const lines = text.split('\n');
  const parts = lines.filter((l) => /^[MRCIV]/.test(l));
  const nodeCount = (l: string): number => (l.startsWith('M') ? 4 : 2);
  return parts
    .reverse()
    .map((l, i) => {
      const words = l.split(/\s+/);
      const n = nodeCount(l);
      const nodes = words
        .slice(1, 1 + n)
        .map((w) => (w === '0' ? w : `n_${[...w].reverse().join('')}`));
      return [`${words[0][0]}${i}`, ...nodes, ...words.slice(1 + n)].join(' ');
    })
    .join('\n');
}

describe('the library circuits against their own netlists', () => {
  it('covers the wired sheets', () => {
    expect(library.length).toBeGreaterThanOrEqual(37);
  });

  it.each(library)('$file is the circuit that it exports', ({ c }) => {
    const r = compareWith(c, circuitOf(spiceText(c.net)));
    expect(r.state).toBe('compared');
    expect(r.pairs).toHaveLength(c.net.devices.length);
    // The export writes a narrow transistor as one finger, so a mirror can have two finger widths.
    expect(r.sizeDifferences.filter((d) => d.of !== 'fingers')).toEqual([]);
    expect({ ...counts(r), sizes: undefined }).toEqual({ sizes: undefined });
    expect(uncheckedPorts(r)).toEqual([]);
    // The sources and the loop that the export adds to run the circuit do not count.
    expect(r.extra.filter((x) => x.side === 'sheet')).toEqual([]);
    expect(r.componentPairs).toHaveLength(
      c.net.elements.filter((e) => e.value !== undefined).length,
    );
  });

  it.each(library)('$file is found with other names and in another order', ({ c }) => {
    const r = compareWith(c, circuitOf(shuffled(spiceText(c.net))));
    expect(r.state).toBe('compared');
    expect(differencesIn(r) - r.sizeDifferences.length).toBe(0);
    expect(r.undecidedDifference).toBe(false);
    // With no name in common, only the supplies are checked.
    expect(r.ports.filter((p) => p.signal).every((p) => p.by !== 'names')).toBe(true);
    if (r.ports.some((p) => p.signal)) expect(isSameCircuit(r)).toBe(false);
    // What can be exchanged without a change is not decided: the two sides of a differential pair.
    const known = new Map(
      compareWith(c, circuitOf(spiceText(c.net))).pairs.map((p) => [p.sheet, p]),
    );
    expect(r.pairs.length + r.undecided.reduce((n, g) => n + g.sheet.length, 0)).toBe(known.size);
  });
});

describe('one change in the netlist of the two-stage OTA', () => {
  const c = twoStage();
  const text = twoStageText(c);
  const change = (...edits: readonly (readonly [string, string])[]): Comparison =>
    compare(c, edited(text, ...edits));
  const plus = (line: string): readonly [string, string] => ['.ends', `${line}\n.ends`];

  it('none: the same circuit, with every port checked', () => {
    const r = change();
    expect(counts(r)).toEqual({});
    expect(isSameCircuit(r)).toBe(true);
  });

  it('a transistor drawn as two in parallel, one of them with drain and source exchanged', () => {
    const r = change(
      ['Ms2 out o1 vdd vdd pmos W=4.95684u', 'Ms2 out o1 vdd vdd pmos W=2.47842u'],
      plus('Ms2b vdd o1 out vdd pmos W=2.47842u L=0.5u'),
    );
    // The table has one finger of 10 µm, and two of 2.5 µm are drawn.
    expect(counts(r)).toEqual({ fingers: 1 });
    expect(r.netlist.find((d) => d.id === 'Ms2')!.names).toEqual(['Ms2', 'Ms2b']);
  });

  it('a transistor with drain and source exchanged', () => {
    expect(isSameCircuit(change(['Mtail tail vbn 0 0', 'Mtail 0 vbn tail 0']))).toBe(true);
  });

  it('a current probe in series, which is a source of 0 V', () => {
    const r = change(['Mld2_load out vbn', 'Mld2_load out_i vbn'], plus('Vprobe out out_i 0'));
    expect(isSameCircuit(r)).toBe(true);
    // An input of 0 V at DC is a source and not a probe.
    const ac = change(
      ['Mld2_load out vbn', 'Mld2_load out_i vbn'],
      plus('Vprobe out out_i 0 AC 1'),
    );
    expect(counts(ac)).toEqual({ nodes: 1 });
    expect(ac.nodeDifferences[0].between).toEqual(['Vprobe']);
  });

  it('parts that do nothing, each with a note', () => {
    const idle = [
      'M90 out vinp vdd vdd pmos W=1u L=1u m=0',
      'R90 out vdd 1k m=0',
      'R91 o1 o1 1k',
      'V90 o1 probe 0',
      'R92 o1 probe 1k',
      'M91 out out out vdd pmos W=1u L=1u',
      'D90 out vdd dio m=0',
    ];
    const r = change(plus(idle.join('\n')));
    expect(counts(r)).toEqual({});
    expect(isSameCircuit(r)).toBe(true);
    expect(r.notes.map((n) => n.reason)).toEqual([
      'M90 has zero copies, so it is left out.',
      'R90 has zero copies, so it is left out.',
      'R91 has both ends on one node, so it is left out.',
      'R92 has both ends on one node, so it is left out.',
      'M91 has its drain, gate and source on one node, so it is left out.',
      'D90 has zero copies, so it is left out.',
    ]);
  });

  it('a transistor of the sheet with zero copies: it is only in the sheet, and a note says why', () => {
    const line = text.split('\n').find((l) => l.startsWith('M'))!;
    const r = change([line, `${line.replace(/ m=\S+/, '')} m=0`]);
    expect(counts(r)).toEqual({ onlySheet: 1 });
    expect(r.notes).toHaveLength(1);
  });

  it('a resistor with both ends on one node in the sheet too', () => {
    const idle = load('multistage/two-stage-miller-ota.json', (f) => ({
      ...f,
      elements: [{ name: 'R1', kind: 'R', between: ['o1', 'o1'], value: 1e3 }],
    }));
    const own = spiceText(idle.net);
    expect(own).toMatch(/^RR1 +o1 +o1 /m);
    expect(counts(compare(idle, own))).toEqual({});
    expect(counts(compare(idle, own.replace(/^RR1.*$/m, '')))).toEqual({});
  });

  it('every width twice as large, which changes no ratio', () => {
    expect(
      isSameCircuit(
        compare(
          c,
          text.replace(/m=(\d)/g, (_, m) => `m=${2 * m}`),
        ),
      ),
    ).toBe(true);
  });

  it('the inputs exchanged', () => {
    const r = change(
      ['o1 vinp tail', 'o1 X tail'],
      ['mir vinn tail', 'mir vinp tail'],
      ['X', 'vinn'],
    );
    expect(counts(r)).toEqual({ misnamed: 1 });
    expect(r.misnamed).toEqual([['vinp', 'vinn']]);
    expect(heads(c, r)).toEqual(['vinp and vinn are exchanged.']);
  });

  it('a resistor in series with the compensation capacitor', () => {
    const r = change(['CCc o1 out 3p', 'CCc z out 3p\nRz o1 z 1k']);
    expect(counts(r)).toEqual({ nodes: 1 });
    expect(r.nodeDifferences[0]).toMatchObject({ shared: 'sheet', node: 'o1', between: ['Rz'] });
    expect(heads(c, r)).toEqual([
      'Cc and the rest of o1 share a node in the sheet, not in the netlist.',
    ]);
  });

  it('a transistor more, on the bias node', () => {
    const r = change(plus('Msw vbn en 0 0 nmos W=1u L=0.15u'));
    expect(counts(r)).toEqual({ onlyNetlist: 1 });
    expect(r.onlyNetlist).toEqual(['Msw']);
  });

  it('a gate on another node', () => {
    const r = change(['Ms2 out o1', 'Ms2 out mir']);
    expect(counts(r)).toEqual({ nodes: 1 });
    expect(r.nodeDifferences[0].groups.map((g) => g.node).sort()).toEqual(['mir', 'o1']);
  });

  it('two nodes of the sheet as one', () => {
    const r = compare(c, text.replace(/\bmir\b/g, 'o1'));
    expect(counts(r)).toEqual({ nodes: 1 });
    expect(r.nodeDifferences[0]).toMatchObject({ shared: 'netlist', node: 'o1' });
  });

  it('a transistor less', () => {
    const r = change(['Mld2_load out vbn 0 0 nmos W=1.03142u L=0.5u m=3\n', '']);
    expect(counts(r)).toEqual({ onlySheet: 1 });
    expect(r.onlySheet).toEqual(['ld2.load']);
  });

  it('a mirror of 2 in place of 3', () => {
    const r = change(['m=3', 'm=2']);
    expect(counts(r)).toEqual({ sizes: 1 });
    expect(r.sizeDifferences[0]).toMatchObject({
      relation: 'mirror',
      of: 'W',
      part: 'ld2.load',
      reference: 'bias.ref',
    });
    expect(r.sizeDifferences[0].ratio.sheet).toBeCloseTo(3, 5);
    expect(r.sizeDifferences[0].ratio.netlist).toBeCloseTo(2, 5);
  });

  it('a mirror of the right ratio with one wide finger', () => {
    const r = change(['W=1.03142u L=0.5u m=3', 'W=3.09426u L=0.5u m=1']);
    expect(counts(r)).toEqual({ sizes: 1 });
    expect(r.sizeDifferences[0]).toMatchObject({
      of: 'fingers',
      part: 'ld2.load',
      reference: 'bias.ref',
    });
    expect(isSameCircuit(change(['W=1.03142u L=0.5u m=3', 'W=3.09426u L=0.5u nf=3']))).toBe(true);
  });

  it('transistors with fingers of another width than those of their tables', () => {
    const mirror = change(
      [
        'Mbias_ref vbn vbn 0 0 nmos W=1.03142u L=0.5u',
        'Mbias_ref vbn vbn 0 0 nmos W=1.03142u L=0.5u nf=4',
      ],
      ['tail vbn 0 0 nmos W=1.03142u L=0.5u', 'tail vbn 0 0 nmos W=1.03142u L=0.5u nf=4'],
      ['W=1.03142u L=0.5u m=3', 'W=2.06284u L=0.5u nf=8 m=1.5'],
    );
    expect(counts(mirror)).toEqual({ fingers: 1 });
    expect(mirror.fingerDifferences[0]).toEqual({
      sheet: 1e-5,
      netlist: [expect.closeTo(1.03142e-6 / 4, 12)],
      parts: {
        sheet: ['bias.ref', 'ld2.load', 'tail'],
        netlist: ['Mbias_ref', 'Mld2_load', 'Mtail'],
      },
    });
  });

  it('no finger width where W is another one, or where the fingers are nearly as wide', () => {
    const own = 'Ms2 out o1 vdd vdd pmos W=4.95684u L=0.5u m=1';
    for (const other of ['W=20u L=0.5u m=1', 'W=10u L=0.5u m=4', 'W=17u L=0.5u nf=2'])
      expect(counts(change([own, `Ms2 out o1 vdd vdd pmos ${other}`])), other).toEqual({});
    expect(counts(change([own, 'Ms2 out o1 vdd vdd pmos W=2u L=0.5u m=8']))).toEqual({
      fingers: 1,
    });
  });

  it('one length of a mirror and one width of a pair', () => {
    const length = change(['W=1.03142u L=0.5u m=3', 'W=1.03142u L=1u m=3']);
    expect(length.sizeDifferences.map((d) => [d.of, d.part])).toEqual([['L', 'ld2.load']]);
    const width = change(['tail 0 nmos W=0.68977u', 'tail 0 nmos W=0.9u']);
    expect(width.sizeDifferences.map((d) => [d.relation, d.of])).toEqual([['pair', 'W']]);
    expect(heads(c, width)).toEqual([
      'in and ino have the same W in the sheet, not in the netlist.',
    ]);
  });

  /** What the comparison finds where the netlist of a library sheet has one transistor twice as wide. */
  const doubled = (file: string, ...parts: readonly string[]) => {
    const own = load(file);
    const text = subcircuit(own, 'vinp vinn out vdd');
    expect(counts(compare(own, text))).toEqual({});
    return parts.map((part) => {
      const wide = text.replace(
        new RegExp(`(?<=^M${part} .* W=)[\\d.]+`, 'm'),
        (w) => `${2 * Number(w)}`,
      );
      return compare(own, wide).sizeDifferences.map((d) => [d.relation, d.of, d.part]);
    });
  };

  it('a cascode of twice the width of its partner, and none for one that has no partner', () => {
    const [n, p] = ['casc_nr', 'casc_pr'].map((part) => [['pair', 'W', part]]);
    const parts = ['casc_n', 'casc_nr', 'casc_p', 'casc_pr', 'cbn'];
    expect(doubled('otas/gain-boosted-cascode-ota.json', ...parts)).toEqual([n, n, p, p, []]);
  });

  it('a doubled transistor of a mirror, also where the file gives the other widths of it as a name', () => {
    const own = load('multistage/fd-two-stage-ota.json');
    const text = subcircuit(own, 'vinp vinn outp outn vdd')
      .replace(/(?<=^Mld2.* W=)\S+/gm, '{wload}')
      .replace(/(?<=^Mtail .* m=)1/m, '2');
    const found = compare(own, text).sizeDifferences.map((d) => [d.part, d.reference, d.ratio]);
    expect(found).toEqual([['tail', 'bias.ref', { sheet: 1, netlist: 2 }]]);
  });

  it('a mirror with a resistor at a source, whose two transistors only share a gate node', () => {
    const found = [['pair', 'W', 'out']];
    expect(doubled('mirrors-bias/degenerated-current-mirror.json', 'ref', 'out')).toEqual([
      found,
      found,
    ]);
    expect(doubled('mirrors-bias/widlar-current-source.json', 'out')).toEqual([found]);
  });

  it('a layout grid step, which is no difference', () => {
    expect(isSameCircuit(change(['tail 0 nmos W=0.68977u', 'tail 0 nmos W=0.69u']))).toBe(true);
  });

  it('a component of the sheet missing: a difference inside the circuit, and none at its ports', () => {
    const cc = change(['CCc o1 out 3p\n', '']);
    expect(cc.extra).toEqual([{ side: 'sheet', part: 'Cc', difference: true }]);
    const cl = change(['CCL out 0 5p\n', '']);
    expect(cl.extra).toEqual([{ side: 'sheet', part: 'CL', difference: false }]);
    expect(isSameCircuit(cl)).toBe(true);
  });

  it('a capacitor that only the netlist has: a difference where the sheet states such parts', () => {
    const line = plus('Cx mir 0 1p');
    expect(change(line).extra).toEqual([{ side: 'netlist', part: 'Cx', difference: true }]);
    const bare = load('multistage/two-stage-miller-ota.json', (f) => ({ ...f, elements: [] }));
    const r = compare(bare, edited(twoStageText(bare), line));
    expect(r.extra).toEqual([{ side: 'netlist', part: 'Cx', difference: false }]);
    expect(isSameCircuit(r)).toBe(true);
  });

  it('a component of a type that no sheet has', () => {
    const r = change(plus('D1 0 vinp dio'));
    expect(counts(r)).toEqual({ onlyNetlist: 1 });
  });

  it('a line that cannot be read', () => {
    const r = change(plus('M9 out en'));
    expect(counts(r)).toEqual({});
    expect(r.read).toBe(false);
    expect(isSameCircuit(r)).toBe(false);
  });

  it('a size that the file gives no value for', () => {
    const named = change(
      ['Mbias_ref vbn vbn 0 0 nmos W=1.03142u', 'Mbias_ref vbn vbn 0 0 nmos W=w0'],
      ['Mtail tail vbn 0 0 nmos W=1.03142u', 'Mtail tail vbn 0 0 nmos W=w0'],
      ['W=1.03142u L=0.5u m=3', 'W=w0 L=0.5u m=3'],
    );
    // One name three times is three times that size, so the mirror is right though no width is known.
    expect(isSameCircuit(named)).toBe(true);
    const two = change(['W=1.03142u L=0.5u m=3', 'W=w2 L=0.5u']);
    expect(counts(two)).toEqual({});
    expect(two.notCompared).toEqual(
      [
        ['bias.ref', 'ld2.load'],
        ['ld2.load', 'tail'],
      ].map(([part, reference]) => ({
        relation: 'mirror',
        part,
        reference,
        missing: [{ side: 'netlist', part: 'Mld2_load' }],
      })),
    );
    expect(isSameCircuit(two)).toBe(false);
  });
});

describe('ports', () => {
  const c = twoStage();
  const other = twoStageText(c)
    .replace(/\bvinp\b/g, 'PLUS')
    .replace(/\bvinn\b/g, 'MINUS');
  const swapped = other
    .replace('o1 PLUS', 'o1 X')
    .replace('mir MINUS', 'mir PLUS')
    .replace(' X ', ' MINUS ');

  it('are not checked where only the circuit pairs them', () => {
    for (const text of [other, swapped]) {
      const r = compare(c, text);
      expect(counts(r)).toEqual({});
      expect(uncheckedPorts(r).map((p) => p.port)).toEqual(['vinp', 'vinn']);
      expect(isSameCircuit(r)).toBe(false);
    }
  });

  it('are checked by the choice of the designer', () => {
    const ports = [
      ['vinp', 'plus'],
      ['vinn', 'minus'],
    ] as const;
    expect(isSameCircuit(compare(c, other, { ports }))).toBe(true);
    const r = compare(c, swapped, { ports });
    expect(r.misnamed).toEqual([['vinp', 'vinn']]);
  });

  it('are both settled by one choice where they are exchanged', () => {
    const r = compare(c, swapped, { ports: [['vinp', 'plus']] });
    expect(r.misnamed).toEqual([['vinp', 'vinn']]);
    expect(r.ports.filter((p) => p.port.startsWith('vin'))).toEqual([
      { port: 'vinp', node: 'minus', by: 'choice', named: 'plus', signal: true },
      { port: 'vinn', node: 'plus', by: 'exchange', named: 'minus', signal: true },
    ]);
    expect(uncheckedPorts(r)).toEqual([]);
    // Two ports that the designer puts on one node are not exchanged.
    const both = compare(c, swapped, {
      ports: [
        ['vinp', 'plus'],
        ['vinn', 'plus'],
      ],
    });
    expect(both.misnamed).toEqual([['vinp']]);
    expect(both.ports.find((p) => p.port === 'vinn')).toMatchObject({ node: 'plus', by: 'choice' });
  });

  it('take a supply from its transistors, whatever its name', () => {
    const r = compare(c, other.replace(/\bvdd\b/g, 'avcc'), {
      ports: [
        ['vinp', 'plus'],
        ['vinn', 'minus'],
      ],
    });
    expect(r.ports.find((p) => p.port === 'vdd')).toMatchObject({
      node: 'avcc',
      by: 'circuit',
      signal: false,
    });
    expect(isSameCircuit(r)).toBe(true);
  });

  it('take a supply that has a MOS capacitor on it', () => {
    const mirror = c.net.devices.find((d) => d.polarity === 'p')!;
    const cap = {
      ...mirror,
      name: 'mcap',
      placements: [{ d: 'vdd', g: 'out', s: 'vdd', b: 'vdd' }],
    };
    const more = { ...c, net: { ...c.net, devices: [...c.net.devices, cap] } };
    const renamed = subcircuit(more, 'vinp vinn out vdd').replace(/\bvdd\b/g, 'avcc');
    const vdd = compare(more, renamed).ports.find((p) => p.port === 'vdd');
    expect(vdd).toEqual({ port: 'vdd', node: 'avcc', by: 'circuit', signal: false });
  });
});

describe('a circuit that fits in more than one way', () => {
  const pair = load('otas/differential-pair-tail.json');
  const text = subcircuit(pair, 'vinp vinn outp outn vdd')
    .replace(/\bvin([pn])\b/g, 'i$1')
    .replace(/\bout([pn])\b/g, 'o$1');

  it('leaves the two halves of a differential pair undecided', () => {
    const r = compare(pair, text);
    expect(r.undecided).toEqual([{ sheet: ['in', 'in_b'], netlist: ['Min', 'Min_b'] }]);
    expect(r.ports.find((p) => p.port === 'vinp')!.by).toBe('undecided');
  });

  it('is decided by one pair of parts or by one port', () => {
    const byPart = compare(pair, text, { parts: [['in', 'Min_b']] });
    const byPort = compare(pair, text, { ports: [['vinp', 'in']] });
    for (const r of [byPart, byPort]) {
      expect(r.undecided).toEqual([]);
      expect(r.pairs.find((p) => p.sheet === 'in')!.netlist).toBe('Min_b');
    }
    expect(byPart.pairs.find((p) => p.sheet === 'in')!.by).toBe('choice');
  });
});

describe('another circuit', () => {
  const five = load('otas/five-transistor-ota.json');
  const pmos = `.subckt amp vinp vinn out vdd vss
Mb vbp vbp vdd vdd pmos W=4u L=0.5u
Mt tail vbp vdd vdd pmos W=4u L=0.5u
M1 a vinn tail vdd pmos W=4u L=0.5u
M2 out vinp tail vdd pmos W=4u L=0.5u
M3 a a vss vss nmos W=1u L=0.5u
M4 out a vss vss nmos W=1u L=0.5u
.ends`;

  it('is said to be one, with no list of differences', () => {
    const r = compare(five, pmos);
    expect(r.state).toBe('another-circuit');
    expect(r.nodeDifferences).toEqual([]);
    expect(r.onlySheet).toHaveLength(6);
    expect(r.onlyNetlist).toHaveLength(6);
  });

  // Two stages with PMOS inputs. Five of its transistors have the types and the mirrors of the 5T OTA.
  const twoStages = `.subckt amp inp inn out ib vdd vss
M1 a inp t t pmos W=4u L=0.5u
M2 o1 inn t t pmos W=4u L=0.5u
M3 a a vss vss nmos W=1u L=0.5u
M4 o1 a vss vss nmos W=1u L=0.5u
M5 ib ib vdd vdd pmos W=4u L=0.5u
M6 t ib vdd vdd pmos W=8u L=0.5u
M7 out o1 vss vss nmos W=8u L=0.5u
M8 out ib vdd vdd pmos W=16u L=0.5u
.ends`;

  it('is one where parts of both sides are left over', () => {
    const r = compare(five, twoStages);
    expect(r.state).toBe('another-circuit');
    // A pair that the designer makes says that it is the circuit after all.
    expect(compare(five, twoStages, { parts: [['bias.ref', 'M3']] }).state).toBe('compared');
  });

  it('is none where the netlist only has more parts', () => {
    const more = ['Ma out en 0 0', 'Mb mir en 0 0', 'Mc vbn en 0 0', 'Md tail en 0 0']
      .map((l) => `${l} nmos W=1u L=0.5u\n`)
      .join('');
    const own = subcircuit(five, 'vinp vinn out vdd');
    const r = compare(five, own.replace('.ends', `${more}.ends`));
    expect(r.state).toBe('compared');
    expect(r.onlyNetlist).toEqual(['Ma', 'Mb', 'Mc', 'Md']);
    // One of its own is missing too: a mistake in the schematic, and still the circuit.
    const less = own.replace(/^Mld .*\n/m, '').replace('.ends', `${more.split('\n')[0]}\n.ends`);
    expect(compare(five, less)).toMatchObject({ state: 'compared', onlySheet: ['ld'] });
  });

  it('keeps the pairs that the designer makes', () => {
    const r = compare(five, pmos, { parts: [['tail', 'M3']] });
    expect(r.state).toBe('another-circuit');
    expect(r.pairs).toEqual([{ sheet: 'tail', netlist: 'M3', by: 'choice' }]);
    expect(r.onlySheet).not.toContain('tail');
  });
});

describe('the devices of the two sides', () => {
  const c = load('otas/five-transistor-ota.json');
  const N = 'sky130_fd_pr__nfet_01v8';
  const P = 'sky130_fd_pr__pfet_01v8';
  const table = (d: { polarity: 'n' | 'p' }): string => (d.polarity === 'p' ? P : N);
  /** The export of the sheet with these models in place of nmos and pmos, and other ones by name. */
  const drawn = (n: string, p: string, others: Record<string, string> = {}): string =>
    subcircuit(c, 'vinp vinn out vdd')
      .split('\n')
      .map((l) => {
        const model = others[l.split(' ')[0]] ?? (l.includes(' pmos ') ? p : n);
        return l.replace(/ [np]mos /, ` ${model} `);
      })
      .join('\n');
  const facts = (m: string) =>
    ({
      kind: 'mos',
      polarity: /pfet|pch/i.test(m) ? 'p' : 'n',
      unit: 1,
      width: 'all-fingers',
    }) as const;
  const against = (text: string, options = {}): Comparison =>
    compareWith(c, circuitOf(text, facts), { table, ...options });

  it('are the same by an equal name, whatever its letter case', () => {
    const r = against(drawn(N, P.toUpperCase()));
    expect(r.deviceTypes.map((d) => [d.sheet, d.same, d.by])).toEqual([
      [N, true, 'names'],
      [P, true, 'names'],
    ]);
    expect(isSameCircuit(r)).toBe(true);
  });

  it('are a difference where the process has both, once for each pair of devices', () => {
    const lvt = `${N}_lvt`;
    const r = against(drawn(N, `${P}_lvt`, { Min: lvt, Minr: lvt }));
    expect(r.deviceTypes.filter((d) => !d.same)).toEqual([
      {
        sheet: N,
        netlist: lvt,
        parts: { sheet: ['in', 'inr'], netlist: ['Min', 'Minr'] },
        same: false,
        by: 'process',
      },
      {
        sheet: P,
        netlist: `${P}_lvt`,
        parts: { sheet: ['ldr', 'ld'], netlist: ['Mldr', 'Mld'] },
        same: false,
        by: 'process',
      },
    ]);
    expect(differencesIn(r)).toBe(2);
    expect(isSameCircuit(r)).toBe(false);
    // The match rests on types and connections only.
    expect(r.pairs).toHaveLength(6);
  });

  it('are open where nothing says it, until the designer does', () => {
    const foundry = { table: (d: { polarity: string }) => `${d.polarity}ch_lvt` };
    const text = drawn('nch_lvt_mac', 'pch_lvt');
    const r = against(text, foundry);
    expect(uncheckedDevices(r)).toMatchObject([{ sheet: 'nch_lvt', netlist: 'nch_lvt_mac' }]);
    expect(differencesIn(r)).toBe(0);
    expect(isSameCircuit(r)).toBe(false);
    const said = (same: boolean): Comparison =>
      against(text, { ...foundry, devices: [['nch_lvt', 'NCH_LVT_MAC', same]] });
    expect(isSameCircuit(said(true))).toBe(true);
    expect(differencesIn(said(false))).toBe(1);
    // An answer does not change what the process says.
    const other = against(drawn(`${N}_lvt`, P), { devices: [[N, `${N}_lvt`, true]] });
    expect(differencesIn(other)).toBe(1);
  });

  it('are open where no table is named', () => {
    const r = against(drawn(N, P), { table: () => undefined });
    expect(uncheckedDevices(r).map((d) => [d.sheet, d.netlist])).toEqual([
      [undefined, N],
      [undefined, P],
    ]);
    expect(isSameCircuit(r)).toBe(false);
  });

  it('are known for two transistors that can be exchanged', () => {
    const pair = load('otas/differential-pair-tail.json');
    const text = subcircuit(pair, 'vinp vinn outp outn vdd')
      .replace(/\bvin([pn])\b/g, 'i$1')
      .replace(/\bout([pn])\b/g, 'o$1');
    const r = compare(pair, text);
    expect(r.undecided).toHaveLength(1);
    expect(r.deviceTypes).toMatchObject([{ sheet: 'nmos', same: true }]);
    expect(r.deviceTypes[0].parts.sheet).toEqual(expect.arrayContaining(r.undecided[0].sheet));
  });
});

describe('a sheet that is not finished', () => {
  it('is compared without the sizes that it does not have', () => {
    const c = load('multistage/two-stage-miller-ota.json', (f) => ({
      ...f,
      transistors: f.transistors!.map((t) => (t.name === 's2' ? { ...t, gm_id: undefined } : t)),
    }));
    const r = compare(c, twoStageText(load('multistage/two-stage-miller-ota.json')));
    expect(counts(r)).toEqual({});
    const open = r.sheet.filter((d) => !d.W).map((d) => d.id);
    expect(open.length).toBeGreaterThan(0);
    for (const x of r.notCompared)
      expect(x.missing.every((m) => m.side === 'sheet' && open.includes(m.part))).toBe(true);
    expect(isSameCircuit(r)).toBe(false);
  });

  it('names a transistor that has no nodes', () => {
    const c = load('otas/five-transistor-ota.json', (f) => ({
      ...f,
      transistors: f.transistors!.map((t) =>
        t.name === 'tail' ? { ...t, d: undefined, g: undefined, s: undefined, b: undefined } : t,
      ),
    }));
    const r = compare(c, subcircuit(load('otas/five-transistor-ota.json'), 'vinp vinn out vdd'));
    expect(r.unwired).toEqual(['tail']);
    expect(r.onlyNetlist).toEqual(['Mtail']);
    expect(isSameCircuit(r)).toBe(false);
  });
});

it('a comparison changes neither side', () => {
  const c = twoStage();
  const circuit = circuitOf(twoStageText(c));
  const before = JSON.stringify([c, circuit]);
  compareWith(c, circuit);
  expect(JSON.stringify([c, circuit])).toBe(before);
});
