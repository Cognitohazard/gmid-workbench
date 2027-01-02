// The simplified circuit of a sheet file. No current of it depends on a V_DS, so its wiring asks for other
// searches than the wiring of the full circuit does.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../../demo';
import { ekvTable, ekvTableP } from '../../demo/ekv.fixtures';
import type { DeviceTable } from '../../types';
import {
  describe as describeItem,
  lineText,
  simplifiedText,
  standardProblems,
  verdictReason,
} from '../describe';
import { solvedValuesIn } from '../index';
import { runVerdict } from '../items';
import { LIBRARY, table, wholeFile } from '../library.fixtures';
import type { Item } from '../states';
import { cutTable } from '../tables.fixtures';
import { runTrial as runSheet } from '../trial.fixtures';
import type { DeviceResolver } from '../circuit';
import type { SheetResult, SimplificationCost, SimplifiedReport } from '../types';
import { apart, ota, settings, wired } from './circuits.fixtures';
import type { FileSheet } from './form';
import { linesOfFile, sought } from './file.fixtures';
import { filled } from './pair';
import { split } from './split';

const NAME = 'no-channel-length-modulation';
const IGNORED = { simplifications: [NAME] };

/** The simple device, with a p-channel table that holds its voltages below zero. */
const tables: Record<string, DeviceTable> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** A sheet with drain effects ignored, and what it gives without that. */
function both(file: FileSheet, t: DeviceTable = table): { r: SheetResult; plain: SheetResult } {
  const run = (f: FileSheet): SheetResult => runSheet(linesOfFile(f), t);
  return { r: run({ ...file, ...IGNORED } as FileSheet), plain: run(file) };
}

const libraryFile = (name: string): FileSheet => {
  return wholeFile([...LIBRARY.keys()].find((path) => path.endsWith(`/${name}`))!);
};

/** What the report says, each sentence checked against the rules for text on the screen. */
function said(s: SimplifiedReport): readonly string[] {
  const { lines, segments } = simplifiedText(s);
  for (const l of segments) expect(standardProblems(l), lineText(l)).toEqual([]);
  return lines;
}

/** A five-transistor OTA with no feedback, with its two inputs `apart` volts from each other. */
const open = (apart = 0): FileSheet =>
  ota({ imposed: { vdd: 1.8, inp: 0.9 + apart / 2, inn: 0.9 - apart / 2, vb: 'find' } });

describe.each<[string, () => DeviceTable]>([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
])('a sheet file with drain effects ignored, on %s', (_, tableOf) => {
  it.each([
    'five-transistor-ota',
    'degenerated-differential-pair',
    'source-follower',
    ...(tableOf() === table
      ? ['telescopic-cascode-ota', 'folded-cascode-ota', 'gain-boosted-cascode-ota']
      : []),
  ])('finds the simplified circuit of %s, and changes nothing on the full one', (name) => {
    const { r, plain } = both(libraryFile(name), tableOf());
    expect(r.simplified!.outcome).toBe('found');
    expect(r.simplified!.undetermined).toBeUndefined();
    expect(r.verdict!.verdict).toBe(plain.verdict!.verdict);
    expect(solvedValuesIn(r)).toEqual(solvedValuesIn(plain));
    expect(r.values).toEqual(plain.values);
    said(r.simplified!);
  });

  it('has no value for the output of an OTA without feedback, and finds the rest', () => {
    const { r, plain } = both(open(), tableOf());
    const s = r.simplified!;
    expect(s).toMatchObject({ outcome: 'found', undetermined: ['V(out)'] });
    expect(Object.keys(s.values)).toEqual(['V(tail)']);
    expect(said(s)).toContain('With drain effects ignored, no current depends on V(out).');
    // The full circuit has a value for it, because its currents depend on every V_DS.
    expect(solvedValuesIn(r)).toHaveProperty(['V(out)']);
    expect(solvedValuesIn(r)).toEqual(solvedValuesIn(plain));
    // Feedback sets V(out), and it moves no current here. So it leaves the other voltages as they are.
    const closed = both(
      ota({
        imposed: { vdd: 1.8, inp: 0.9, vb: 'find' },
        transistors: ota().transistors!.map((t) => (t.name === 'M2' ? { ...t, g: 'out' } : t)),
      }),
      tableOf(),
    );
    expect(closed.r.simplified!.undetermined).toBeUndefined();
    expect(closed.r.simplified!.values['V(tail)']).toBeCloseTo(s.values['V(tail)'], 6);
  });

  it('says what the full circuit misses at the values found, in the terms of the circuit', () => {
    const of = (name: string): readonly string[] =>
      said(both(libraryFile(name), tableOf()).r.simplified!);
    const missed = 'The full circuit does not meet its equations at these values.';
    const lines = of('five-transistor-ota');
    expect(lines).toContain(missed);
    expect(lines.at(-1)).toMatch(
      /^The currents of in, inr, ld and ldr are a factor of 1\.\d+ from balance\.$/,
    );
    expect(of('degenerated-differential-pair').at(-1)).toMatch(
      /^in needs a V_GS of 0\.\d+\u00a0V and gets 0\.\d+\u00a0V\.$/,
    );
    expect(of('widlar-current-source').at(-1)).toMatch(
      /^1\.0\d times as much current enters node src as leaves it\.$/,
    );
    const small = of('sc-settling-to-ota-spec').at(-1);
    expect(small).toMatch(
      tableOf() === table
        ? /^beta is 0\.186, and Cf\/\(Cf \+ Cs \+ in\.cgg\) is 0\.188\.$/
        : /^beta and Cf\/\(Cf \+ Cs \+ in\.cgg\) differ by 0\.\d+ %\.$/,
    );
  });

  it('leaves out a small miss beside a larger one, and keeps it where it is the only one', () => {
    const s = both(libraryFile('degenerated-differential-pair'), tableOf()).r.simplified!;
    const [large] = s.cost!;
    const { law } = large.relation;
    const small = { ...large, lhs: large.rhs + 5.3e-5 };
    expect(law).toMatchObject({ kind: 'gate', part: 'in' });
    const linesOf = (...cost: SimplificationCost[]) => said({ ...s, cost }).slice(-2);
    const first = 'The full circuit does not meet its equations at these values.';
    expect(linesOf(large, small)).toEqual([first, expect.stringMatching(/^in needs a V_GS of /)]);
    expect(linesOf(small)).toEqual([
      first,
      expect.stringMatching(/^in (gets a V_GS 53|needs a V_GS of 0\.\d+)\u00a0/),
    ]);
  });

  it('names the block of a voltage that it cannot find', () => {
    const { formatVersion: _, imposed: __, ...inner } = ota();
    const inBlock = (apart: number): FileSheet =>
      ({
        ...open(apart),
        params: [],
        ports: undefined,
        transistors: [],
        blocks: [
          { name: 'amp', ref: 'ota', ports: { vdd: 'vdd', inp: 'inp', inn: 'inn', vb: 'vb' } },
        ],
        sheets: [{ name: 'ota', sheet: { formatVersion: 3, ...inner } }],
      }) as unknown as FileSheet;
    // The search is listed for a voltage that has a value here, and for no other.
    const searched = (s: SimplifiedReport) =>
      s.items.flatMap((i) => (i.kind === 'search' ? [[...i.path, i.name].join('.')] : []));
    const [equal, differ] = [0, 0.01].map((d) => both(inBlock(d), tableOf()).r.simplified!);
    expect(equal.undetermined).toEqual(['amp.V(out)']);
    expect(Object.keys(equal.values)).toEqual(['amp.V(tail)']);
    expect(searched(equal)).toEqual(['amp.V(tail)']);
    expect(said(equal)).toContain(
      'With drain effects ignored, no current depends on V(out) in block amp.',
    );
    expect(said(differ)).toContain(
      "With drain effects ignored, the currents at out in block amp can't balance.",
    );
  });

  it('reads zero for the current error of an ideal mirror, which follows without a search', () => {
    const s = both(libraryFile('five-transistor-ota'), tableOf()).r.simplified!;
    expect(s.values.mir_err).toBe(0);
  });

  it('has no value for an output voltage with a typed range either, and finds the rest', () => {
    const { r } = both(
      ota({
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
        params: [...ota().params!, sought('V_o', 0.5, 1.3, 'V')],
        required: { 'V(out)': 'V_o' },
      }),
      tableOf(),
    );
    expect(r.simplified).toMatchObject({ outcome: 'found', undetermined: ['V(out)', 'V_o'] });
    expect(Object.keys(r.simplified!.values)).toEqual(['V(tail)']);
  });

  it.each<[string, Partial<FileSheet>]>([
    ['is free', {}],
    [
      'has a typed range',
      {
        params: [...ota().params!, sought('V_o', 0.5, 1.3, 'V')],
        required: { 'V(out)': 'V_o' },
      },
    ],
  ])('names the output where a current leaves it that nothing gives and it %s', (_, over) => {
    const { r } = both(
      ota({
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
        elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1e-6 }],
        ...over,
      }),
      tableOf(),
    );
    expect(said(r.simplified!)).toContain(
      "With drain effects ignored, the currents at out can't balance.",
    );
  });

  it('names the node or the transistor at which the full circuit misses its equations', () => {
    const { simplified } = both(
      ota({
        imposed: { vdd: 1.8, inp: 0.905, inn: 0.895, vb: 'find' },
        elements: [{ name: 'RL', kind: 'R', between: ['out', 'gnd'], value: 1e6 }],
      }),
      tableOf(),
    ).r;
    expect(said(simplified!).at(-1)).toMatch(
      /^The currents at node out are a factor of 1\.\d+ from balance\.$/,
    );
    // Two widths that the sheet ties can miss each other too, where the circuit gives both currents.
    const law = { kind: 'line', left: 'M4.W', right: 'M3.W', path: '', isRatio: true } as const;
    const cost = simplified!.cost!.map((c) => ({ ...c, relation: { ...c.relation, law } }));
    expect(said({ ...simplified!, cost }).at(-1)).toMatch(/^M4\.W is [\d.]+ times M3\.W\.$/);
  });

  it('says that the currents at the output cannot balance where the inputs differ', () => {
    const s = both(open(0.01), tableOf()).r.simplified!;
    expect(s).toMatchObject({ outcome: 'not-found', undetermined: ['V(out)'], values: {} });
    expect(said(s)).toEqual([
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
      "With drain effects ignored, the currents at out can't balance.",
      'The full circuit is solved apart from this.',
    ]);
  });
});

describe('drain effects ignored in some transistors', () => {
  /** The pair has a larger V_DS than this table, except where its drain effects are ignored and V_DS is V_GS. */
  const short = cutTable(table, 'vds', (v) => v < 1.01);
  const NAMES = ['M1', 'M2', 'M3', 'M4', 'M5'];
  const inSome = (some: readonly string[], as: object | string): FileSheet =>
    ota({
      transistors: ota().transistors!.map((t) =>
        some.includes(t.name) ? { ...t, simplifications: [as] } : t,
      ),
    });

  it('has no operating point where the full circuit stops at a search, or at a transistor outside its table', () => {
    const bias = libraryFile('beta-multiplier-bias');
    const params = bias.params!.map((p) => (p.name === 'VDD' ? { ...p, value: 0.7 } : p));
    const { r, plain } = both({ ...bias, params });
    const stopped = plain.items!.find(
      (i) => i.kind === 'search' && i.status === 'failed',
    ) as Extract<Item, { status: 'failed' }>;
    const { direction: _direction, ...unproved } = (stopped.cause as { data: object }).data as {
      direction: unknown;
    };
    const data = { device: 'm2', quantity: 'vds', asked: 2, held: [0, 1.8] } as const;
    const stops: Partial<Item>[] = [
      { cause: { kind: 'no-crossing', data: unproved as never } },
      { kind: 'transistor', name: 'm2', cause: { kind: 'outside-table', data } },
    ];
    for (const stop of stops) {
      const items = plain.items!.map((i) => (i === stopped ? ({ ...i, ...stop } as Item) : i));
      expect(runVerdict(items, {}).verdict).toMatchObject({ verdict: 'undetermined' });
      const { verdict } = runVerdict(items, { simplified: r.simplified!.items });
      expect(verdict).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
      expect(lineText(verdictReason(verdict!, items)[0]).replaceAll('\u00a0', ' ')).toBe(
        'With drain effects ignored, V(vdd) and V_GS of mpd take V(dm2) too low for the circuit.',
      );
    }
  });

  it('has no operating point where only this circuit is proved to have no operating point', () => {
    // The pair needs more than its input voltage.
    const file = ota({
      imposed: { vdd: 1.8, inp: 0.3, inn: 0.3, vb: 'find' },
      transistors: ota().transistors!.map((m) => ({ ...m, region: 'none' })),
    });
    const { r, plain } = both(file, short);
    expect(plain.verdict?.verdict).toBe('undetermined');
    expect(r.verdict).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
    const lines = verdictReason(r.verdict!, r.items);
    expect(lineText(lines[0]).replaceAll('\u00a0', ' ')).toBe(
      'With drain effects ignored, a higher V(tail) leaves less V_GS for M1, so no value fits.',
    );
    for (const l of lines) expect(standardProblems(l), lineText(l)).toEqual([]);
    // The verdict says what the tool found for the full circuit, so its section doesn't.
    const full = /full circuit/;
    expect(simplifiedText(r.simplified!).lines.filter((l) => full.test(l))).toHaveLength(2);
    expect(simplifiedText(r.simplified!, { decides: true }).lines.join(' ')).not.toMatch(full);
    const equations = [{ name: 'extra', expr: 'M9.id' }];
    expect(both({ ...file, equations } as FileSheet, short).r.verdict?.verdict).toBe(
      'undetermined',
    );
  });

  it('has no operating point where a node of this circuit alone is outside the range that it can take', () => {
    // With its body on its source, the pair gives V(tail) here without a search. The full circuit searches for
    // it, and finds nothing in the part of its range where V_DS is above 0 V.
    const on = (t: { name: string }) => (['M1', 'M2'].includes(t.name) ? { b: 'tail' } : {});
    const { r, plain } = both(
      ota({
        imposed: { vdd: 1.8, inp: 0.5, inn: 0.5, vb: 'find' },
        transistors: ota().transistors!.map((t) => ({ ...t, ...on(t), region: 'none' })),
      }),
      short,
    );
    expect(plain.verdict?.verdict).toBe('undetermined');
    expect(r.verdict).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
    const lines = verdictReason(r.verdict!, r.items);
    expect(lineText(lines[0]).replaceAll('\u00a0', ' ')).toBe(
      'With drain effects ignored, V(inp) and V_GS of M1 take V(tail) too low for the circuit.',
    );
    for (const l of lines) expect(standardProblems(l), lineText(l)).toEqual([]);
  });

  it('finds the voltage of a node wherever one current still depends on it', () => {
    for (let k = 1; k < 2 ** NAMES.length; k++) {
      const some = NAMES.filter((_, i) => k & (1 << i));
      const s = runSheet(linesOfFile(inSome(some, NAME)), table).simplified!;
      // M2 and M4 have their drains on the output, so with both of them no current depends on it.
      const isFree = some.includes('M2') && some.includes('M4');
      expect(s.undetermined, some.join()).toEqual(isFree ? ['V(out)'] : undefined);
      // The two then carry the same current only where M1 has its drain effects ignored as M2 has.
      const hasDesign = !isFree || some.includes('M1');
      expect(s.outcome, some.join()).toBe(hasDesign ? 'found' : 'not-found');
      if (hasDesign) expect(Object.keys(s.values)).toHaveLength(isFree ? 1 : 2);
      // Here only M2 reads the output, and it carries the current of M1 at the V_DS that M1 has: its V_GS.
      if (some.join() === 'M1,M4') expect(s.values['V(out)']).toBeCloseTo(0.9, 3);
    }
  });
});

describe('a typed V_DS that ignores drain effects', () => {
  const folded = libraryFile('folded-cascode-ota');
  const at = (vds: number | string, on?: DeviceResolver, file = folded): SheetResult =>
    runSheet(
      linesOfFile({ ...file, simplifications: [{ name: NAME, vds }] } as FileSheet),
      table,
      on,
    );

  it('is a size, which holds for the transistors of both types in a whole sheet', () => {
    const plain = at(0.3);
    expect(plain.simplified!.outcome).toBe('found');
    expect(plain.simplified!.declared).toEqual([{ name: NAME, vds: 0.3, at: [] }]);
    expect(plain.warnings.filter((w) => w.rule === 'sheet-simplification')).toEqual([]);
    // The table of a p-channel transistor can have its voltages below zero, and a sign changes nothing.
    for (const vds of [0.3, -0.3, '-0.6/2']) {
      const { simplified } = at(vds, devices);
      expect(simplified!.declared).toEqual(plain.simplified!.declared);
      for (const [name, v] of Object.entries(plain.simplified!.values))
        expect(simplified!.values[name], name).toBeCloseTo(v, 6);
    }
  });

  it('is a size for one p-channel transistor too', () => {
    const one = (vds: number) => ({
      ...folded,
      transistors: folded.transistors!.map((t) =>
        t.name === 'pcs' ? { ...t, simplifications: [{ name: NAME, vds }] } : t,
      ),
    });
    const [plus, minus] = [0.3, -0.3].map(
      (v) => runSheet(linesOfFile(one(v) as FileSheet), table, devices).simplified!,
    );
    expect(plus.outcome).toBe('found');
    expect(minus.values).toEqual(plus.values);
    // Its equal on the other side keeps its own V_DS, so the two halves no longer share the current equally.
    expect(Math.abs(plus.values.out_share - 0.5)).toBeGreaterThan(0.01);
  });
});

describe('a declaration with a mistake', () => {
  const failing = (over: object) => {
    const r = runSheet(linesOfFile(ota(over)), table);
    const own = r.items!.find((i) => i.kind === 'sheet' && i.status === 'failed')!;
    expect(own).toMatchObject({ cause: { kind: 'not-read', data: { entry: 'simplification' } } });
    const { segments, lines } = describeItem(own);
    for (const l of segments) expect(standardProblems(l), lineText(l)).toEqual([]);
    return { verdict: r.verdict!.verdict, lines };
  };

  it.each<[string, string | object, string[]]>([
    [
      'has a name that the tool does not know',
      'no-such',
      [
        'The simplification no-such, declared on the sheet, is not one that the tool knows.',
        'Declare no-channel-length-modulation.',
      ],
    ],
    [
      'has a drain voltage that reads an equation',
      { name: NAME, vds: 'x1' },
      [
        'The drain voltage of the simplification declared on the sheet reads x1, which is not typed.',
        'Type it from numbers, constants and typed inputs.',
      ],
    ],
    [
      'has a drain voltage with a syntax error',
      { name: NAME, vds: '2*(3' },
      ['The drain voltage of the simplification declared on the sheet has a syntax error.'],
    ],
  ])('leaves the sheet undetermined where it %s', (_, declared, lines) => {
    const equations = [{ name: 'x1', expr: '1e5*I_tail' }];
    expect(failing({ equations, simplifications: [declared] })).toEqual({
      verdict: 'undetermined',
      lines,
    });
  });

  it('is one that puts the drain of a transistor in triode at its gate voltage', () => {
    const transistors = ota().transistors!.map((t) =>
      t.name === 'M5' ? { ...t, region: 'triode' } : t,
    );
    // The full circuit is calculated, and there M5 is in saturation.
    expect(failing({ transistors, ...IGNORED })).toEqual({
      verdict: 'non-compliant',
      lines: [
        'The simplification declared on the sheet puts the drain of transistor M5 at its gate voltage.',
        'That device is declared in triode.',
        'Type the drain voltage in the simplification.',
      ],
    });
  });
});

/** A sheet file with other numbers for some of its values. */
const withValue = (file: FileSheet, values: Record<string, number>): FileSheet => {
  const { sheet, design } = split(file);
  return filled({ sheet, design: { ...design, values: { ...design.values, ...values } } });
};

/** A number that moves with the voltage of a node, and that no range of voltages has a range of. */
const MOVING = 'noise_rms(1e-30, 1e4, 1, 1e6, 1 + V(tail))';

describe('voltages that depend on one another, with drain effects ignored', () => {
  /** An amplifier of the library with a resistor at one of its inner nodes, in place of its load capacitor. */
  const loaded = (name: string, node: string): FileSheet => ({
    ...libraryFile(name),
    elements: [{ name: 'R_node', kind: 'R', between: [node, 'gnd'], value: 1e7 }],
  });
  const alone = loaded('telescopic-cascode-ota', 'br');
  /** The same with a bias that the common search can't follow. */
  const telescopic: FileSheet = {
    ...alone,
    blocks: alone.blocks!.map((b) =>
      b.name === 'cbn'
        ? { ...b, params: { ...b.params, 'base.gm_id': `gm_id_cbn + ${MOVING}` } }
        : b,
    ),
  };
  const GROUP = ['V(tail)', 'V(br)', 'V(a)', 'V(ar)'];
  /** What the tool did not find, which the simplified circuit does not change. */
  const failed = (r: SheetResult) =>
    r.items!.filter((i) => i.status === 'failed').map((i) => [i.kind, i.name]);

  it('are found together, without a start', () => {
    const { r, plain } = both(alone);
    expect(r.simplified).toMatchObject({
      outcome: 'found',
      start: { middle: [], grouped: [], settled: true },
    });
    expect(solvedValuesIn(r)).toEqual(solvedValuesIn(plain));
    expect(said(r.simplified!).join(' ')).not.toMatch(/were then searched for|was kept/);
  });

  it('start at the values of the simplified circuit where the common search gives no answer', () => {
    const { r } = both(telescopic);
    const s = r.simplified!;
    expect(s.outcome).toBe('found');
    expect(s.start).toEqual({
      from: expect.arrayContaining([...GROUP, 'V(b)']) as string[],
      middle: [],
      grouped: GROUP,
      settled: true,
      repetitions: 4,
    });
    expect(failed(r)).toEqual([['requirement', 'offset-spec']]);
    const [there, without] = [{ ...telescopic, ...IGNORED } as FileSheet, alone].map((f) =>
      solvedValuesIn(runSheet(linesOfFile(f), table, undefined, { settings })),
    );
    expect(Object.keys(without)).toEqual(expect.arrayContaining(GROUP));
    for (const [name, v] of Object.entries(there))
      expect(apart(v, without[name]), name).toBeLessThan(1e-9);
    expect(said(s)).toContain(
      'Until each was found, V(tail), V(br), V(a) and V(ar) were kept at the simplified values.',
    );
  });

  it('are not found without that start, and the reason names what separates them', () => {
    const { plain } = both(telescopic);
    expect(plain.verdict?.verdict).toBe('undetermined');
    const missed = plain.items!.find((i) => i.status === 'failed' && i.kind === 'search')!;
    expect(describeItem(missed).lines.map((l) => l.replaceAll('\u00a0', ' '))).toEqual([
      "The tool can't search for V(tail), V(br), V(a) and V(ar) together.",
      `It can't calculate ${MOVING} over a range of values.`,
      'With drain effects ignored, they no longer depend on each other.',
    ]);
  });

  it('start at the middle of a range where the simplified circuit puts a node past its neighbour', () => {
    const { r } = both(withValue(telescopic, { CM_dc: 1.2, 'in.gm_id': 14, L_in: 5e-7 }));
    const start = r.simplified!.start!;
    expect(start).toMatchObject({
      from: ['V(br)', 'V(b)'],
      middle: ['V(tail)', 'V(a)', 'V(ar)'],
      grouped: GROUP,
    });
    expect(start.refused!.map((f) => [f.name, f.side, f.wire])).toEqual([
      ['V(tail)', 'above', 'a'],
      ['V(a)', 'below', 'tail'],
      ['V(ar)', 'below', 'tail'],
    ]);
    // V(b) is searched alone on the full circuit, so no sentence says that it was kept.
    const lines = said(r.simplified!).map((l) => l.replaceAll('\u00a0', ' '));
    const from = lines.indexOf('So they were searched for in turn.');
    expect(lines.slice(from - 1, from + 5)).toEqual([
      'On the full circuit, the search for V(tail), V(br), V(a) and V(ar) together gave no answer.',
      'So they were searched for in turn.',
      'Until it was found, V(br) was kept at its simplified value.',
      'Until each was found, V(tail), V(a) and V(ar) were kept at the middle of their ranges.',
      'On the simplified circuit, V(tail) is 0.557 V, above node a at 0.523 V.',
      "The full circuit's wiring puts it below that node, so it was kept at the middle of its range.",
    ]);
  });

  it('start at the middle where the full circuit cannot size a transistor at the simplified values', () => {
    const from200mV = generateDemoDevice({
      vds: { min: 0.2, max: 1.5, step: 0.05 },
      vsb: { min: 0, max: 1.2, step: 0.1 },
    });
    const { r } = both(telescopic, from200mV);
    const s = r.simplified!;
    expect(s.start).toMatchObject({ from: [], grouped: [] });
    expect(s.start!.unsized!.map((u) => [u.device, u.outside?.quantity])).toEqual([
      ['in', 'vds'],
      ['inr', 'vds'],
    ]);
    const lines = said(s).map((l) => l.replaceAll('\u00a0', ' '));
    for (const l of [
      'The full circuit cannot size in and inr at these values, so its search did not start from them.',
      'At these values the full circuit cannot size transistor in.',
      'V_DS of in 142 mV / 200 mV, the start of its table.',
    ])
      expect(lines).toContain(l);
    expect(lines).not.toContain('The full circuit meets its equations at these values too.');
  });

  it('are not searched where the declarations leave them together, and the report names what separates them', () => {
    const folded = loaded('folded-cascode-ota', 'cr');
    const [first, ...others] = folded.transistors!;
    const on = { ...folded, transistors: [{ ...first, ...IGNORED }, ...others] } as FileSheet;
    const s = runSheet(linesOfFile(on), table).simplified!;
    expect(s).toMatchObject({
      declared: [{ name: NAME, vds: 'own-gate', at: ['tail'] }],
      outcome: 'not-separated',
      values: {},
      together: [['V(cr)', 'V(foldr)']],
      separatedBy: [NAME],
      start: { from: [] },
    });
    expect(said(s)).toEqual([
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
      'With the declared simplifications, V(cr) and V(foldr) still read each other.',
      'Declaring drain effects ignored and V_DS held at V_GS on the sheet separates them.',
      'The engine did not search the simplified circuit.',
      'The full circuit is solved apart from this.',
    ]);
  });
});

describe('a simplified circuit beside the full one', () => {
  const five = libraryFile('five-transistor-ota');

  it('says on each transistor how it is read', () => {
    const { r, plain } = both(ota());
    expect(plain.transistors!.some((t) => t.simplification)).toBe(false);
    const read = { name: NAME, vds: 'own-gate', at: [] };
    expect(r.transistors!.map((t) => [t.name, t.simplification])).toEqual(
      ['M1', 'M2', 'M3', 'M4', 'M5'].map((n) => [n, { read, diode: n === 'M3' }]),
    );
  });

  it('takes the same transistor where two fit and the circuit leaves its point with one of them', () => {
    // M5 has its f_T at two gate voltages. The sheet has the smaller area at the lower one, but the g_ds of M5 is then
    // too small to hold the nodes against the positive feedback of M3 and M4.
    const n = (name: string, nodes: string) => ({
      ...{ ...wired(name, 'n', `${nodes} gnd gnd`), L: 5e-7, region: 'none' as const },
    });
    const p = (name: string, nodes: string) => ({
      ...{ ...wired(name, 'p', `${nodes} vdd vdd`), L: 1.8e-7, region: 'none' as const },
    });
    const file = {
      ...{ formatVersion: 3, title: 'a load with positive feedback' },
      imposed: { vdd: 0.64, ga: 'find', gb: 'find' },
      transistors: [
        { ...n('M1', 'a a'), id: 5e-6, gm_id: 20, ...IGNORED },
        { ...n('M2', 'b b'), id: 5e-6, W: 'M1.W' },
        { ...n('M3', 'a b'), W: '1.42*M1.W' },
        { ...n('M4', 'b a'), W: '1.42*M1.W' },
        { ...p('M5', 'a ga'), ft: 6.2e10 },
        { ...p('M6', 'b gb'), W: 'M5.W' },
        { ...n('M7', 'c c'), W: '10p/M5.W' },
      ],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'c'], value: 2e4 }],
    } as FileSheet;
    const types = Object.assign((name: string) => (name === 'p' ? ekvTableP() : ekvTable()), {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    });
    const r = runSheet(linesOfFile(file), ekvTable(), types);
    const [other] = r.transistors!.find(({ name }) => name === 'M5')!.sizing!.others!.values;
    expect(other.breaks).toEqual({ kind: 'left' });
    expect(apart(r.simplified!.values['V(c)'], r.values['V(c)'])).toBeLessThan(1e-6);
  });

  it('is not calculated at a range end', () => {
    const { r, plain } = both(five);
    expect(r.rangeEnds!.length).toBeGreaterThan(0);
    for (const e of r.rangeEnds!) expect(e).not.toHaveProperty('simplified');
    expect(r.rangeEnds!.map((e) => e.checks)).toEqual(plain.rangeEnds!.map((e) => e.checks));
  });

  it('needs a typed drain voltage where the table holds only one', () => {
    const one = generateDemoDevice({
      vds: { min: 0.6, max: 0.6, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    const { r } = both(libraryFile('source-follower'), one);
    const own = r.simplified!.items.find((i) => i.kind === 'transistor')!;
    const { segments, fixText } = describeItem(own);
    for (const l of segments) expect(standardProblems(l), lineText(l)).toEqual([]);
    expect(segments.map(lineText).map((l) => l.replaceAll('\u00a0', ' '))).toEqual([
      'Transistor in cannot be sized.',
      'The table holds only one drain-source voltage, 0.6 V.',
      'The simplification reads it at a drain voltage equal to its gate voltage.',
    ]);
    expect(fixText).toBe('Type the drain voltage in the simplification.');
  });

  it('names the transistor whose gate voltage is outside the drain voltages of the table', () => {
    const narrow = generateDemoDevice({
      vds: { min: 0, max: 0.8, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    const pair = withValue(libraryFile('differential-pair-tail'), { 'in.gm_id': 5, CM_dc: 1.3 });
    const { r } = both(pair, narrow);
    expect(r.simplified!.outcome).toBe('not-found');
    expect(said(r.simplified!).map((l) => l.replaceAll('\u00a0', ' '))).toEqual([
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
      'No value was found for V(tail) on the simplified circuit.',
      'V_DS of in 831 mV / 800 mV, the end of its table at V(tail) = 0 V.',
      'The tool could not calculate the circuit at any V(tail) that it tried, from 0 V to 0.9 V.',
      'Type a V_DS in that range.',
      'The full circuit is solved apart from this.',
    ]);
  });

  it('takes the typed drain voltage of a block from the sheet above it', () => {
    const { params, imposed: _imposed, formatVersion: _, ...inner } = ota();
    const top = (value: number | string): FileSheet =>
      ({
        formatVersion: 3,
        title: 'top',
        params,
        imposed: { vdd: 1.8, inp: 0.9, vb: 'find' },
        equations: [{ name: 'V_seen', expr: 'V(vb)' }],
        blocks: [
          {
            name: 'amp',
            ref: 'ota',
            ports: { vdd: 'vdd', inp: 'inp', vb: 'vb' },
            params: { V_x: value },
          },
        ],
        sheets: [
          {
            name: 'ota',
            sheet: {
              formatVersion: 3,
              ...inner,
              ports: ['vdd', 'inp', 'vb'],
              transistors: inner.transistors!.map((t) =>
                t.name === 'M2' ? { ...t, g: 'out' } : t,
              ),
              params: [...params!, { name: 'V_x', owner: 'choice', value: 0.3, unit: 'V' }],
              simplifications: [{ name: NAME, vds: 'V_x' }],
            },
          },
        ],
      }) as unknown as FileSheet;
    const s = runSheet(linesOfFile(top(0.7)), table).simplified!;
    expect(s.declared).toEqual([{ name: NAME, vds: 0.7, at: ['amp'] }]);
    const lines = said(s).map((l) => l.replaceAll('\u00a0', ' '));
    expect(lines[0]).toBe(
      'The simplified circuit has drain effects ignored and V_DS held at 0.7 V.',
    );
    expect(lines).toContain(
      'On the simplified circuit, each transistor in block amp and below has its drain 0.7 V from its source.',
    );
    // A calculated value would move while the tool searches, so the sheet above can't give one.
    const moved = runSheet(linesOfFile(top('V_seen')), table);
    const own = moved.items!.find((i) => i.kind === 'sheet' && i.status === 'failed')!;
    expect(describeItem(own).lines).toEqual([
      'The drain voltage of the simplification declared on block amp reads V_x, which is not typed.',
      'Type it from numbers, constants and typed inputs.',
    ]);
  });
});
