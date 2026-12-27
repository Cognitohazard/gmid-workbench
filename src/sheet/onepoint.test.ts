// The check that a sized circuit has at most one operating point. The library circuits are held at the
// nodes that a testbench or the surrounding circuit drives. The answers are also compared with
// determinants worked out in numbers, from slopes and conductances drawn at random.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { makeGrid } from '../grid';
import type { DeviceTable } from '../types';
import { balanceChanges, type SlopeName } from './balances';
import { flatOf } from './circuit.fixtures';
import { flatCircuit, type FlatCircuit } from './flat';
import type { FileSheet } from './file';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { loadLibrary, sheet, table } from './library.fixtures';
import { atomPoly, factorsOf, normalizeSrc, type Poly } from './linear';
import type { LinedSheet } from './lines';
import { atMostOnePoint, type OnePoint, type SizedCircuit } from './onepoint';
import { treeOf } from './structure';

const VDD = 1.8;
const pTable = signedMirrorDemo(table);

/** A circuit held at `held`, on the demo tables at 1 µm. `lines` are written as expressions that are
 *  zero. A node reaches from ground to the supply where `reach` does not say otherwise. */
const sized = (
  flat: FlatCircuit,
  held: readonly string[],
  lines: readonly string[] = [],
  more: Partial<SizedCircuit> & { at?: Record<string, readonly [number, number]> } = {},
): SizedCircuit => ({
  flat,
  sizedOn: ({ line }) => ({ table: line.polarity === 'p' ? pTable : table, L: 1e-6 }),
  held: new Set(held),
  currentOf: () => 1e-5,
  ohmsOrVolts: () => 1e3,
  lines: lines.map((src) => normalizeSrc(src, atomPoly)),
  reach: (w) => more.at?.[w] ?? (w === 'gnd' ? [0, 0] : w === 'vdd' ? [VDD, VDD] : [0, VDD]),
  ...more,
});

const reasonOf = (r: OnePoint) => (r.shown ? 'shown' : r.reason);

const flatLines = (lines: LinedSheet): FlatCircuit => flatCircuit(treeOf(lines).levels.values());

/** For each library circuit, the nodes that a source holds, and what is stated about the voltages of
 *  other nodes, as expressions that are zero. A stage on its own needs a source on its gate. */
const DRIVEN: Record<string, readonly [held: string, ...lines: string[]]> = {
  'applications/gm-c-filter-pole': ['vdd vinp vinn outp outn'],
  'applications/ldo-pass-device-error-amp': ['vin', 'out - 1.6'],
  'applications/preamp-latch-comparator': ['vdd vinp vinn'],
  'applications/sc-settling-to-ota-spec': ['x out'],
  'applications/strongarm-comparator': ['vinp vinn p q'],
  'applications/track-and-hold-budget': ['ck in'],
  'mirrors-bias/beta-multiplier-bias': ['vdd'],
  'mirrors-bias/cascode-current-mirror': ['out vdd'],
  'mirrors-bias/degenerated-current-mirror': ['out vsup'],
  'mirrors-bias/matched-mirror-bank': ['out vsup'],
  'mirrors-bias/nmos-bias-reference': ['vdd'],
  'mirrors-bias/nmos-cascode-bias': ['vdd'],
  'mirrors-bias/nmos-mirror-output': ['vb out'],
  'mirrors-bias/pmos-bias-diode': ['vdd vb'],
  'mirrors-bias/pmos-bias-reference': ['vdd'],
  'mirrors-bias/pmos-cascode-bias': ['vdd'],
  'mirrors-bias/simple-mirror': ['out vsup'],
  'mirrors-bias/wide-swing-cascode-mirror': ['out vdd'],
  'mirrors-bias/widlar-current-source': ['out vsup'],
  'multistage/class-ab-output-monticelli': ['vdd gn', 'out - 0.9'],
  'multistage/fd-telescopic-ota': ['vdd vinp vinn outp', 'outn - 0.9'],
  'multistage/fd-two-stage-ota': ['vdd vinp vinn outn', 'outp - 0.9'],
  'multistage/flipped-voltage-follower': ['vdd', 'out - 0.9'],
  'multistage/rail-to-rail-input-stage': ['vdd vinp vinn fn1 fn2 fp1 fp2'],
  'multistage/stage2-current-source-load': ['out vb'],
  'multistage/super-source-follower': ['vdd', 'out - 0.9'],
  'multistage/two-stage-cascode-comp-ota': ['vdd vinp', 'out - 0.9', 'mir - xd - 0.2'],
  'multistage/two-stage-miller-ota': ['vdd vinp', 'out - 0.9'],
  'otas/current-mirror-ota': ['vdd vinp', 'out - 0.9'],
  'otas/degenerated-differential-pair': ['vinp vinn outn outp vdd'],
  'otas/differential-pair-tail': ['vinp vinn outn outp vdd'],
  'otas/five-transistor-ota': ['vdd vinp', 'out - 0.9'],
  'otas/folded-cascode-ota': ['vdd vinp', 'out - 0.9'],
  'otas/gain-boosted-cascode-ota': ['vdd vinp bo bi', 'out - 0.9', 'a - 0.2', 'b - 1.6'],
  'otas/inverter-based-ota': ['vdd', 'out - 0.9'],
  'otas/telescopic-cascode-ota': ['vdd vinp', 'out - 0.9'],
  'stages/cascode-cs-amp': ['vdd vbp', 'out - 0.9'],
  'stages/cmos-inverter-amp': ['vdd', 'out - 0.9'],
  'stages/common-gate': ['vdd in vg'],
  'stages/cs-amp-current-source-load': ['vdd vbp', 'out - 0.9'],
  'stages/cs-amp-diode-load': ['vdd in'],
  'stages/cs-amp-resistive-load': ['vdd in'],
  'stages/sampling-switch': ['ck in'],
  'stages/source-degenerated-cs-amp': ['out in'],
  'stages/source-follower': ['vdd in'],
};

const libraryCircuit = (path: string, held = DRIVEN[path][0]): SizedCircuit =>
  sized(flatLines(sheet(`${path}.json`)), held.split(' '), DRIVEN[path].slice(1));

/** A repeatable stream of numbers from 0 to 1. */
function draws(seed: number): () => number {
  let x = seed;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}

/** The value of a form with a number for each symbol. */
const valueOf = (p: Poly | undefined, of: (symbol: string) => number): number =>
  [...(p ?? [])].reduce((sum, [m, c]) => sum + factorsOf(m).reduce((v, f) => v * of(f), c), 0);

/** The signs that the determinant of a circuit takes over `n` draws of its slopes and conductances,
 *  each between 1e-4 and 1e4: eliminated in numbers, without the expansion under test. */
function signsDrawn(circuit: SizedCircuit, n: number, seed: number): Set<number> {
  const all: ReadonlySet<SlopeName> = new Set(['gm', 'gds', 'gmb']);
  const { unknowns, rows } = balanceChanges(circuit, () => all);
  expect(rows.size).toBe(unknowns.length);
  const next = draws(seed);
  const signs = new Set<number>();
  for (let k = 0; k < n; k++) {
    const drawn = new Map<string, number>();
    const of = (s: string): number => {
      if (!drawn.has(s)) drawn.set(s, 10 ** (8 * next() - 4));
      return drawn.get(s)!;
    };
    const a = [...rows.values()].map((r) => unknowns.map((u) => valueOf(r.get(u), of)));
    let sign = 1;
    for (let c = 0; c < a.length; c++) {
      let p = c;
      for (let i = c + 1; i < a.length; i++) if (Math.abs(a[i][c]) > Math.abs(a[p][c])) p = i;
      if (p !== c) {
        [a[c], a[p]] = [a[p], a[c]];
        sign = -sign;
      }
      sign *= Math.sign(a[c][c]);
      if (!sign) break;
      for (let i = c + 1; i < a.length; i++) {
        const m = a[i][c] / a[c][c];
        for (let j = c; j < a.length; j++) a[i][j] -= m * a[c][j];
      }
    }
    signs.add(sign);
  }
  return signs;
}

describe('the library circuits', () => {
  it('are each driven here, and a sheet that is not a circuit has no netlist', () => {
    const paths = loadLibrary().map(({ file }) => file.replace(/\.json$/, ''));
    expect(paths.filter((p) => !DRIVEN[p])).toEqual([]);
    const alone = linesOfFile(oneTransistor({ L: 5e-7, id: 1e-5, gm_id: 12, vds: 0.6 }));
    expect(reasonOf(atMostOnePoint(sized(flatLines(alone), ['vdd'])))).toEqual({
      kind: 'no-netlist',
      devices: [],
    });
  });

  it('have at most one operating point, except two', () => {
    const refused = Object.keys(DRIVEN).flatMap((path) => {
      const r = atMostOnePoint(libraryCircuit(path));
      return r.shown ? [] : [[path, r.reason]];
    });
    expect(refused).toEqual([
      [
        'mirrors-bias/beta-multiplier-bias',
        { kind: 'no-current', at: { ngate: 'gnd', dm2: 'vdd', src: 'gnd' } },
      ],
      [
        'multistage/two-stage-cascode-comp-ota',
        { kind: 'both-signs', nodes: expect.arrayContaining(['tail', 'mir', 'xo', 'xd', 'vinn']) },
      ],
    ]);
  });

  it('have a determinant of one sign in numbers where they are shown, and of both where not', () => {
    for (const path of Object.keys(DRIVEN)) {
      const circuit = libraryCircuit(path);
      const signs = signsDrawn(circuit, 60, 7);
      expect([path, signs.size]).toEqual([path, atMostOnePoint(circuit).shown ? 1 : 2]);
    }
  });

  it('name the node that nothing sets where a stage has no source on it', () => {
    for (const [path, held, nodes] of [
      ['stages/cs-amp-resistive-load', 'vdd', ['in', 'out']],
      ['stages/source-degenerated-cs-amp', 'out', ['in', 'src']],
      ['multistage/class-ab-output-monticelli', 'vdd', ['gn', 'gp']],
    ] as const) {
      const r = atMostOnePoint(libraryCircuit(path, held));
      expect(reasonOf(r)).toEqual({ kind: 'open', nodes: expect.arrayContaining([...nodes]) });
    }
  });

  it('name the port whose current comes from outside, where the sheet does not hold its voltage', () => {
    const open = sheet('mirrors-bias/nmos-mirror-output.json', (f) => ({
      ...f,
      imposed: { vb: 'vgs_ref' },
    }));
    const r = atMostOnePoint(sized(flatLines(open), ['vb']));
    expect(reasonOf(r)).toEqual({ kind: 'open', nodes: ['out'] });
  });
});

describe('the wiring', () => {
  const LATCH = {
    a: 'n x y gnd gnd',
    b: 'n y x gnd gnd',
    ra: 'R vdd x',
    rb: 'R vdd y',
  };

  it('refuses a latch, which has two stable states', () => {
    const r = atMostOnePoint(sized(flatOf(LATCH), ['vdd']));
    expect(reasonOf(r)).toEqual({ kind: 'both-signs', nodes: expect.arrayContaining(['x', 'y']) });
  });

  it('refuses a loop of two inverting stages and shows a loop of three', () => {
    const loop = (n: number): FlatCircuit =>
      flatOf(
        Object.fromEntries(
          Array.from({ length: n }, (_, i) => [
            [`m${i}`, `n o${i} o${(i + n - 1) % n} gnd gnd`],
            [`l${i}`, `p o${i} o${i} vdd vdd`],
          ]).flat(),
        ),
      );
    expect(reasonOf(atMostOnePoint(sized(loop(2), ['vdd'])))).toMatchObject({ kind: 'both-signs' });
    expect(reasonOf(atMostOnePoint(sized(loop(3), ['vdd'])))).toBe('shown');
  });

  it('is shown with a switch that conducts both ways only where its gate has a known voltage', () => {
    const flat = flatCircuit(
      treeOf(
        linesOfFile({
          formatVersion: 3,
          title: 'a switch between two resistors',
          imposed: { vdd: VDD },
          transistors: [
            {
              ...{ name: 'm1', type: 'n', d: 'x', g: 'g', s: 'y', b: 'gnd' },
              L: 1e-6,
              W: 1e-6,
              region: 'triode',
              bidirectional: true,
            },
          ],
          elements: (
            [
              ['r1', 'vdd', 'x'],
              ['r2', 'y', 'gnd'],
              ['r3', 'vdd', 'g'],
              ['r4', 'g', 'y'],
            ] as const
          ).map(([name, a, b]) => ({ name, kind: 'R', between: [a, b], value: 1e4 })),
        } as FileSheet),
      ).levels.values(),
    );
    expect(reasonOf(atMostOnePoint(sized(flat, ['vdd', 'g'])))).toBe('shown');
    expect(reasonOf(atMostOnePoint(sized(flat, ['vdd'])))).toEqual({
      kind: 'gate-moves',
      device: 'm1',
    });
  });

  it('gives the state with no current only where the circuit can be in it', () => {
    const self = (more: Record<string, string> = {}): FlatCircuit =>
      flatOf({
        m1: 'n a a gnd gnd',
        m2: 'n b a s gnd',
        m3: 'p b b vdd vdd',
        m4: 'p a b vdd vdd',
        r: 'R s gnd',
        ...more,
      });
    expect(reasonOf(atMostOnePoint(sized(self(), ['vdd'])))).toEqual({
      kind: 'no-current',
      at: { a: 'gnd', b: 'vdd', s: 'gnd' },
    });
    // A start-up current into the gate line removes the state. The wiring still doesn't decide.
    const started = atMostOnePoint(sized(self({ start: 'I vdd a' }), ['vdd']));
    expect(reasonOf(started)).toEqual({
      kind: 'both-signs',
      nodes: expect.arrayContaining(['a', 'b', 's']),
    });
  });

  it('reads a voltage source, a stated voltage and the mean of two inputs', () => {
    // The two gates differ by the source `vos`, and their mean is stated.
    const pair = flatOf({
      m1: 'n vdd inp t gnd',
      m2: 'n vdd inn t gnd',
      it: 'I t gnd',
      vos: 'V inp inn',
    });
    expect(reasonOf(atMostOnePoint(sized(pair, ['vdd'], ['(inp + inn)/2 - 0.9'])))).toBe('shown');
    expect(reasonOf(atMostOnePoint(sized(pair, ['vdd'], ['inp - 0.9'])))).toBe('shown');
    expect(reasonOf(atMostOnePoint(sized(pair, ['vdd'])))).toMatchObject({ kind: 'open' });
  });

  it('names the nodes that float together, with no path to a source', () => {
    for (const between of ['n x x y gnd', 'R x y']) {
      const flat = flatOf({ d: 'n a a gnd gnd', bias: 'R vdd a', between });
      const r = atMostOnePoint(sized(flat, ['vdd']));
      expect(reasonOf(r)).toEqual({ kind: 'open', nodes: expect.arrayContaining(['x', 'y']) });
    }
  });

  it('needs one balance for each unknown and lets one more be there', () => {
    const diode = flatOf({ m: 'n a a gnd gnd', r: 'R vdd a' });
    expect(reasonOf(atMostOnePoint(sized(diode, ['vdd'])))).toBe('shown');
    expect(reasonOf(atMostOnePoint(sized(diode, ['vdd'], ['a - 0.6'])))).toBe('shown');
  });

  it('names the transistors with no nodes, and the nodes with too many products', () => {
    const diode = flatOf({ m: 'n a a gnd gnd', r: 'R vdd a' });
    const partly = sized({ ...diode, unwired: ['amp.in'] }, ['vdd']);
    expect(reasonOf(atMostOnePoint(partly))).toEqual({ kind: 'no-netlist', devices: ['amp.in'] });

    // Eight nodes with a resistor between each two, and from each to ground.
    const nodes = Array.from({ length: 8 }, (_, i) => `n${i}`);
    const mesh = nodes.flatMap((a, i) =>
      ['gnd', ...nodes.slice(i + 1)].map((b) => [`r_${a}_${b}`, `R ${a} ${b}`]),
    );
    const r = atMostOnePoint(
      sized(flatOf({ m: 'n n0 n0 gnd gnd', ...Object.fromEntries(mesh) }), []),
    );
    expect(reasonOf(r)).toEqual({ kind: 'too-many', nodes: expect.arrayContaining(nodes) });
  });

  it('agrees with determinants in numbers on circuits drawn at random', () => {
    const next = draws(20);
    const one = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)];
    const seen = { shown: 0, both: 0 };
    for (let k = 0; k < 400; k++) {
      const inner = ['x', 'y', 'z'].slice(0, 1 + Math.floor(next() * 3));
      const any = [...inner, ...inner, 'vdd', 'gnd', 'vb'];
      const parts: Record<string, string> = {};
      for (let i = 0; i < inner.length + 2; i++) {
        const d = one(any);
        const p = next() < 0.4;
        parts[`m${i}`] = p
          ? `p ${d} ${one([...any, d])} ${one([...inner, 'vdd'])} vdd`
          : `n ${d} ${one([...any, d])} ${one([...inner, 'gnd'])} gnd`;
      }
      if (next() < 0.5) parts.r = `R ${one(inner)} ${one(['vdd', 'gnd'])}`;
      const circuit = sized(flatOf(parts), ['vdd', 'vb']);
      const r = atMostOnePoint(circuit);
      if (!r.shown && r.reason.kind === 'open') continue;
      const signs = signsDrawn(circuit, 60, k + 1);
      if (r.shown) {
        seen.shown++;
        expect([parts, [...signs]]).toEqual([parts, [expect.any(Number)]]);
        expect([...signs][0]).not.toBe(0);
      } else if (signs.size > 1) seen.both++;
    }
    expect(seen.shown).toBeGreaterThan(100);
    expect(seen.both).toBeGreaterThan(20);
  });
});

describe('the tables', () => {
  /** A small table at one length whose current is `id(vgs, vds, vsb)`, without the axes in `lacks`. */
  function made(
    id: (vgs: number, vds: number, vsb: number) => number,
    lacks: readonly string[] = [],
  ): DeviceTable {
    const from = (n: number, step: number): number[] =>
      Array.from({ length: n }, (_, i) => i * step);
    const values = { vds: from(10, 0.2), vsb: from(5, 0.2), vgs: from(37, 0.05) };
    const has = (['vds', 'vsb', 'vgs'] as const).filter((a) => !lacks.includes(a));
    const points = has.reduce<Record<string, number>[]>(
      (all, a) => all.flatMap((p) => values[a].map((v) => ({ ...p, [a]: v }))),
      [{}],
    );
    const ids = points.map((p) => id(p.vgs, p.vds ?? 0.9, p.vsb ?? 0));
    return {
      id: { device: 'made', corner: 'tt', temp: 27 },
      grid: makeGrid(
        [
          { name: 'l', values: Float64Array.from([1e-6]) },
          ...has.map((name) => ({ name, values: Float64Array.from(values[name]) })),
        ],
        new Map([
          ['id', Float64Array.from(ids)],
          ['gm', Float64Array.from(ids)],
        ]),
      ),
      meta: { W: 1e-5 },
    };
  }

  /** A current that moves as the rule needs, and is 0 at V_DS = 0. */
  const good = (vgs: number, vds: number, vsb: number): number =>
    1e-6 * Math.exp(2 * vgs - vsb) * (1 - Math.exp(-5 * vds)) * (1 + 0.1 * vds);
  /** The same with a dip along V_DS above 1.2 V. */
  const dips = (vgs: number, vds: number, vsb: number): number =>
    good(vgs, vds, vsb) * (vds > 1.3 ? 0.7 : 1);

  const MIRROR = flatOf({
    ref: 'n a a gnd gnd',
    out: 'n b a s gnd',
    r: 'R s gnd',
    bias: 'I vdd a',
  });
  const mirror = (t: DeviceTable, at: Record<string, readonly [number, number]> = {}): OnePoint =>
    atMostOnePoint(sized(MIRROR, ['vdd', 'b'], [], { sizedOn: () => ({ table: t, L: 1e-6 }), at }));

  it('are read at a V_SB of 0 where the body is on the source node', () => {
    // V_SB would make the current rise here, but it can't move.
    const own = flatOf({ m: 'n b a s s', r: 'R s gnd' });
    const rises = made((g, d, b) => good(g, d, 0.8 - b));
    const on = { sizedOn: () => ({ table: rises, L: 1e-6 }) };
    expect(reasonOf(atMostOnePoint(sized(own, ['a', 'b'], [], on)))).toBe('shown');
  });

  it('are read whole where nothing bounds a voltage', () => {
    const free = (t: DeviceTable) =>
      atMostOnePoint(
        sized(MIRROR, ['vdd', 'b'], [], {
          sizedOn: () => ({ table: t, L: 1e-6 }),
          reach: () => undefined,
        }),
      );
    expect(reasonOf(free(made(good)))).toBe('shown');
    expect(reasonOf(free(made(dips)))).toEqual({ kind: 'table', device: 'ref', L: 1e-6 });
  });

  it('can dip where the circuit does not reach', () => {
    const low = { a: [0, 1.2], b: [0.4, 0.4], s: [0, 0.4] } as const;
    expect(reasonOf(mirror(made(dips), low))).toBe('shown');
    // With the output at the supply, V_DS reaches the dip.
    const r = mirror(made(dips), { ...low, b: [1.8, 1.8] });
    expect(reasonOf(r)).toEqual({ kind: 'table', device: 'out', L: 1e-6 });
  });

  it('are refused where the current stays level or moves the other way', () => {
    const refusedAt = (id: Parameters<typeof made>[0]) => reasonOf(mirror(made(id)));
    const at = (device: string) => ({ kind: 'table', device, L: 1e-6 });
    expect(refusedAt((g, d, b) => good(g, d && 0.6, b))).toEqual(at('ref'));
    expect(refusedAt((g, d, b) => good(1.8 - g, d, b))).toEqual(at('ref'));
    // Only the output transistor has its source above ground.
    expect(refusedAt((g, d, b) => good(g, d, 0.8 - b))).toEqual(at('out'));
  });

  it('give no slope along an axis that they lack', () => {
    const bare = { sizedOn: () => ({ table: made(good, ['vds', 'vsb']), L: 1e-6 }) };
    expect(reasonOf(mirror(made(good, ['vds', 'vsb'])))).toBe('shown');
    // Two current sources in series fix the voltage of their common node only through V_DS.
    const series = flatOf({ m: 'n out vb gnd gnd', load: 'p out vp vdd vdd' });
    const held = ['vdd', 'vb', 'vp'];
    expect(reasonOf(atMostOnePoint(sized(series, held)))).toBe('shown');
    expect(reasonOf(atMostOnePoint(sized(series, held, [], bare)))).toEqual({
      kind: 'open',
      nodes: ['out'],
    });
  });

  it('give one answer for a p-channel table with signs and one with magnitudes', () => {
    const load = flatOf({ m: 'p out in vdd vdd', r: 'R out gnd' });
    for (const t of [pTable, table])
      expect(
        reasonOf(
          atMostOnePoint(
            sized(load, ['vdd', 'in'], [], { sizedOn: () => ({ table: t, L: 1e-6 }) }),
          ),
        ),
      ).toBe('shown');
  });
});
