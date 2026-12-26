// The structural analysis, on synthetic graphs with known parts and on the sheets that
// motivate it. The library census at the end pins what the whole library looks like through it:
// which sheets solve, which solved params read each other, and in what order they settle.

import { describe, expect, it } from 'vitest';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { loadLibrary, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { sizedDesign } from './sized';
import { circuitGraph } from './structure';
import type { StructureAssumption } from './types';
import { decomposeGraph, type CircuitGraph } from './graph';
import { widthInvariant } from './meaning';
import { runTrial as runSheet } from './trial.fixtures';

/** Each sheet of the library, read once. */
const LOADED = loadLibrary();
const sheet = (path: string): LinedSheet => LOADED.find(({ file }) => file === path)!.doc;

describe('decomposeGraph', () => {
  it('a square chain: every unknown matched, no parts, one component per unknown in order', () => {
    const d = decomposeGraph({
      unknowns: ['a', 'b', 'c'],
      relations: [
        { id: 'r1', reads: ['a'] },
        { id: 'r2', reads: ['b', 'a'] },
        { id: 'r3', reads: ['c', 'b'] },
      ],
    });
    expect(d.over).toEqual([]);
    expect(d.under).toEqual([]);
    expect(d.components).toEqual([['a'], ['b'], ['c']]);
    expect([...d.matching]).toEqual([
      ['a', 'r1'],
      ['b', 'r2'],
      ['c', 'r3'],
    ]);
  });

  it('over-determined by one: both relations of the one unknown are in the over part', () => {
    const d = decomposeGraph({
      unknowns: ['a'],
      relations: [
        { id: 'r1', reads: ['a'] },
        { id: 'r2', reads: ['a'] },
      ],
    });
    expect(d.over).toEqual(['r1', 'r2']);
    expect(d.under).toEqual([]);
    expect(d.components).toEqual([]);
  });

  it('over-determined by two, beside a well-determined unknown the conflict does not reach', () => {
    const d = decomposeGraph({
      unknowns: ['a', 'b'],
      relations: [
        { id: 'r1', reads: ['a'] },
        { id: 'r2', reads: ['a'] },
        { id: 'r3', reads: ['a'] },
        { id: 'r4', reads: ['b'] },
      ],
    });
    expect(d.over).toEqual(['r1', 'r2', 'r3']);
    expect(d.left).toEqual(['r2', 'r3']);
    expect(d.components).toEqual([['b']]);
  });

  it('leaves out the last relation in the list that can go, also where an earlier one moves', () => {
    // r2 can only set a, so r1 moves to b, and nothing is left for r3.
    const relations = [
      { id: 'r1', reads: ['a', 'b'] },
      { id: 'r2', reads: ['a'] },
      { id: 'r3', reads: ['b'] },
    ];
    const left = (...ids: string[]) =>
      decomposeGraph({
        unknowns: ['a', 'b'],
        relations: ids.map((id) => relations.find((r) => r.id === id)!),
      }).left;
    expect(left('r1', 'r2', 'r3')).toEqual(['r3']);
    expect(left('r3', 'r2', 'r1')).toEqual(['r1']);
  });

  it('under-determined: two unknowns sharing one relation are both free', () => {
    const d = decomposeGraph({
      unknowns: ['a', 'b', 'c'],
      relations: [
        { id: 'r1', reads: ['a'] },
        { id: 'r2', reads: ['b', 'c'] },
      ],
    });
    expect(d.over).toEqual([]);
    expect(d.under).toEqual(['b', 'c']);
    expect(d.components).toEqual([['a']]);
  });

  it('a loop of two, after the unknown it depends on', () => {
    const d = decomposeGraph({
      unknowns: ['a', 'b', 'c'],
      relations: [
        { id: 'r1', reads: ['a'] },
        { id: 'r2', reads: ['b', 'c', 'a'] },
        { id: 'r3', reads: ['c', 'b'] },
      ],
    });
    expect(d.components).toEqual([['a'], ['b', 'c']]);
  });

  it('a loop of three', () => {
    const d = decomposeGraph({
      unknowns: ['a', 'b', 'c'],
      relations: [
        { id: 'r1', reads: ['a', 'b'] },
        { id: 'r2', reads: ['b', 'c'] },
        { id: 'r3', reads: ['c', 'a'] },
      ],
    });
    expect(d.components).toEqual([['a', 'b', 'c']]);
  });

  it('the preferred pairs seed the matching where a maximum matching allows', () => {
    const g = {
      unknowns: ['a', 'b'],
      relations: [
        { id: 'r1', reads: ['a', 'b'] },
        { id: 'r2', reads: ['a', 'b'] },
      ],
    };
    const plain = decomposeGraph(g);
    expect(plain.matching.get('a')).toBe('r1');
    const seeded = decomposeGraph(
      g,
      new Map([
        ['r1', 'b'],
        ['r2', 'a'],
      ]),
    );
    expect(seeded.matching.get('a')).toBe('r2');
    expect(seeded.matching.get('b')).toBe('r1');
    expect(seeded.components).toEqual(plain.components);
  });
});

describe('widthInvariant', () => {
  it('reads the width law off the namespace', () => {
    expect(widthInvariant('vgs')).toBe(true);
    expect(widthInvariant('gm_id')).toBe(true);
    expect(widthInvariant('vstar')).toBe(true);
    expect(widthInvariant('av0')).toBe(true);
    expect(widthInvariant('ft')).toBe(true);
    expect(widthInvariant('W')).toBe(false);
    expect(widthInvariant('gm')).toBe(false);
    expect(widthInvariant('cgg')).toBe(false);
    expect(widthInvariant('vnth_m')).toBe(false);
  });

  it('reads a quantity the namespace does not know as width-dependent, the safe direction', () => {
    expect(widthInvariant('some_column')).toBe(false);
  });
});

/** The analysis of a sheet as its author writes it (`size`), or in the shape that a corner check of
 *  its sized design evaluates (`verify`). */
type Mode = 'size' | 'verify';
const analyse = (
  doc: LinedSheet,
  mode: Mode,
  assume: readonly StructureAssumption[] = [],
): CircuitGraph => circuitGraph(mode === 'size' ? doc : fixedAt(doc), { assume });
const held = new Map<LinedSheet, LinedSheet>();
/** The sheet with the sizes that its design has on the demo table. The ends of its operating range change
 *  no size, so they are not run. */
const fixedAt = (doc: LinedSheet): LinedSheet => {
  const known =
    held.get(doc) ?? sizedDesign(doc, runSheet({ ...doc, operatingAxes: [] }, table)).doc;
  held.set(doc, known);
  return known;
};
const relation = (r: CircuitGraph, id: string) => {
  const hit = r.relations.find((x) => x.id === id);
  if (!hit) throw new Error(`no relation ${id}`);
  return hit;
};

describe('circuitGraph', () => {
  /** One transistor at its bias, with the gain and the noise that its columns give. */
  const states = { L: 0.5e-6, gm: '2*pi*GBW*CL', gm_id: 15 };
  const nmos = (at: object = { vds: 0.6, vsb: 0 }): LinedSheet =>
    linesOfFile(
      oneTransistor(
        { ...states, ...at },
        {
          params: [
            { name: 'GBW', owner: 'spec', value: 10e6, unit: 'Hz' },
            { name: 'CL', owner: 'spec', value: 1e-12, unit: 'F' },
          ],
          equations: [
            { name: 'pole', expr: 'M1.gm/(2*pi*M1.cgg)' },
            { name: 'noise', expr: 'M1.vnth_m' },
          ],
        },
      ),
    );

  it('one transistor at its bias has nothing to solve, as authored and with its sizes fixed', () => {
    for (const mode of ['size', 'verify'] as const) {
      const r = analyse(nmos(), mode);
      expect(r.sets).toEqual([]);
      expect(r.cycles).toEqual([]);
      expect(r.unresolved).toEqual([]);
    }
  });

  it('a table relation reads the width only for a quantity that scales with it', () => {
    const r = circuitGraph(nmos());
    // The capacitance the pole reads scales with the width; the noise density too.
    expect(relation(r, 't:M1.cgg').reads).toContain('d:M1.W');
    expect(relation(r, 't:M1.vnth_m').reads).toContain('d:M1.W');
    // The gate voltage of a device bound by its selector reads the selector and the bias.
    const at = ['d:M1.L', 'd:M1.vds', 'd:M1.vsb'];
    expect(relation(r, 't:M1.vgs').reads).toEqual(['d:M1.vgs', ...at, 'd:M1.gm_id']);
    // The width reads the gate voltage, the bias and the extensive given.
    expect(relation(r, 't:M1.W').reads).toEqual(['d:M1.W', 'd:M1.vgs', ...at, 'd:M1.gm']);
  });

  it('one node voltage to find is one inversion, paired with the balance of its node', () => {
    const r = circuitGraph(sheet('otas/differential-pair-tail.json'));
    expect(r.sets).toEqual([{ params: ['p:V(tail)'], relations: ['c:V(tail)'] }]);
    expect(r.pairing).toEqual({ 'c:V(tail)': 'p:V(tail)' });
    expect(r.depends['c:V(tail)']).toEqual(['p:V(tail)']);
  });

  describe('the five-transistor OTA', () => {
    const doc = sheet('otas/five-transistor-ota.json');

    it('its two node voltages read each other where its sizes are fixed: one loop of two', () => {
      const r = analyse(doc, 'verify');
      expect(r.sets).toEqual([
        { params: ['p:V(tail)', 'p:V(mir)'], relations: ['c:V(tail)', 'c:V(mir)'] },
      ]);
      expect(r.depends).toEqual({
        'c:V(mir)': ['p:V(tail)', 'p:V(mir)'],
        'c:V(tail)': ['p:V(tail)', 'p:V(mir)'],
      });
      expect(r.pairing).toEqual({
        'c:V(mir)': 'p:V(tail)+p:V(mir)',
        'c:V(tail)': 'p:V(tail)+p:V(mir)',
      });
    });

    it('while it is sized, its widths give the split of the tail current, and only the tail is searched', () => {
      const r = circuitGraph(doc);
      expect(r.sets).toEqual([{ params: ['p:V(tail)'], relations: ['c:V(tail)'] }]);
      // The two sides have one width, so each carries its share of the tail current by its current density.
      expect(relation(r, 'g:in.id').reads).toEqual([
        'd:in.id',
        'd:in.id_w',
        'd:inr.id_w',
        'd:tail.id',
      ]);
      // The two sides of the mirror have one width too, so the four current densities have one ratio.
      expect(relation(r, 'c:V(tail)').reads).toEqual([
        'd:in.id_w',
        'd:inr.id_w',
        'd:ld.id_w',
        'd:ldr.id_w',
      ]);
    });

    it('the gate voltage of the side with a stated gm/ID reads no current; the matched side reads its nodes', () => {
      const r = circuitGraph(doc);
      const vgs = relation(r, 't:in.vgs').reads;
      expect(vgs).toContain('d:in.gm_id');
      expect(vgs).not.toContain('d:in.id');
      expect(vgs).not.toContain('d:in.W');
      expect(relation(r, 'g:inr.vgs').reads).toEqual(['d:inr.vgs', 'n:vinp', 'n:tail']);
      expect(relation(r, 'g:inr.W').reads).toEqual(['d:inr.W', 'd:in.W']);
    });

    it('at fixed sizes, the pair keeps its width, so its gate voltage reads its current per width', () => {
      const r = analyse(doc, 'verify');
      expect(relation(r, 'g:in.W').kind).toBe('given');
      const vgs = relation(r, 't:in.vgs').reads;
      expect(vgs).toContain('d:in.id_w');
      // The currents at the tail node give it, from the widths of the pair and of the tail transistor.
      const density = r.relations.find((x) => x.determines === 'd:in.id_w')!.reads;
      expect(density).toEqual(expect.arrayContaining(['p:$in__W', 'p:$tail__W', 'd:tail.id_w']));
      expect(r.relations.find((x) => x.id === 't:in.W')).toBeUndefined();
    });
  });

  it('the output of the flipped voltage follower is searched only where its sizes are fixed', () => {
    const doc = sheet('multistage/flipped-voltage-follower.json');
    expect(circuitGraph(doc).sets).toEqual([]);
    expect(analyse(doc, 'verify').sets).toEqual([
      { params: ['p:V(out)'], relations: ['c:V(out)'] },
    ]);
  });

  it('two node voltages read each other only at fixed sizes: the differential telescopic stage', () => {
    const doc = sheet('multistage/fd-telescopic-ota.json');
    const sized = circuitGraph(doc);
    expect(sized.sets.map((s) => s.params)).toEqual([['p:V(bn)'], ['p:V(an)'], ['p:V(tail)']]);
    const fixed = analyse(doc, 'verify');
    expect(fixed.sets.map((s) => s.params)).toEqual([['p:V(tail)', 'p:V(an)'], ['p:V(bn)']]);
    expect(fixed.sets.map((s) => s.relations)).toEqual([['c:V(tail)', 'c:V(an)'], ['c:V(bn)']]);
  });

  it('the node voltages of the OTAs with a cascode are one loop at fixed sizes, and none while they are sized', () => {
    const sizes = (r: CircuitGraph): number[] =>
      r.sets.filter((s) => s.params.length > 1).map((s) => s.params.length);
    for (const [file, fixed] of [
      ['otas/telescopic-cascode-ota.json', [6]],
      ['otas/folded-cascode-ota.json', [6]],
      ['multistage/two-stage-cascode-comp-ota.json', [4]],
      ['otas/current-mirror-ota.json', [4]],
    ] as const) {
      const doc = sheet(file);
      expect(sizes(analyse(doc, 'size')), file).toEqual([]);
      expect(sizes(analyse(doc, 'verify')), file).toEqual(fixed);
    }
  });
});

describe('under an assumption', () => {
  const five = sheet('otas/five-transistor-ota.json');
  const sets = (doc: LinedSheet, mode: Mode, assume: StructureAssumption[]): string[][] =>
    analyse(doc, mode, assume).sets.map((s) => s.params);

  it('without channel-length modulation the five-transistor pair is a chain, split first', () => {
    const r = analyse(five, 'verify', ['no-channel-length-modulation']);
    expect(r.sets.map((s) => s.params)).toEqual([['p:mir_err'], ['p:V(tail)']]);
    // The pair's gate voltage no longer reads its drain voltage; the body bias it still reads.
    const vgs = relation(r, 't:in.vgs').reads;
    expect(vgs).not.toContain('d:in.vds');
    expect(vgs).toContain('d:in.vsb');
  });

  it('without body effect nothing changes: the loop runs through the drain voltages', () => {
    expect(sets(five, 'verify', ['no-body-effect'])).toEqual([['p:V(tail)', 'p:V(mir)']]);
  });

  it('at fixed sizes, every loop in the library runs through a drain voltage: without channel-length modulation each is a chain', () => {
    const looped = new Set<string>();
    for (const { file, doc } of LOADED)
      for (const mode of ['size', 'verify'] as const) {
        if (sets(doc, mode, []).some((s) => s.length > 1)) looped.add(`${file} ${mode}`);
        const chain = sets(doc, mode, ['no-channel-length-modulation']);
        expect([file, mode, chain.filter((s) => s.length > 1)]).toEqual([file, mode, []]);
      }
    // While they are sized, their matched widths give each split of a current.
    expect([...looped]).toEqual([
      'mirrors-bias/beta-multiplier-bias.json verify',
      'multistage/fd-telescopic-ota.json verify',
      'multistage/two-stage-cascode-comp-ota.json verify',
      'multistage/two-stage-miller-ota.json verify',
      'otas/current-mirror-ota.json verify',
      'otas/degenerated-differential-pair.json verify',
      'otas/five-transistor-ota.json verify',
      'otas/folded-cascode-ota.json verify',
      'otas/gain-boosted-cascode-ota.json verify',
      'otas/telescopic-cascode-ota.json verify',
    ]);
  });
});

/** One line per sheet, as authored and held: what the engine searches for, the parts, the loops, and the order. */
const line = (file: string, mode: Mode, r: CircuitGraph): string => {
  const solved = r.sets.reduce((n, s) => n + s.params.length, 0);
  const loops = r.sets.filter((s) => s.params.length > 1).map((s) => s.params.length);
  const order = r.sets.map((s) => s.params.map((p) => p.slice(2)).join('+')).join(' ');
  return (
    `${file.replace('.json', '')} [${mode}] solved ${solved}; ` +
    `loops [${loops.join(' ')}]; cycles ${r.cycles.length}; ` +
    `unresolved ${r.unresolved.length}; order ${order}`
  ).trimEnd();
};

const CENSUS: readonly string[] = [
  'applications/gm-c-filter-pole [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/gm-c-filter-pole [verify] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/ldo-pass-device-error-amp [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'applications/ldo-pass-device-error-amp [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'applications/preamp-latch-comparator [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/preamp-latch-comparator [verify] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/sc-settling-to-ota-spec [size] solved 1; loops []; cycles 0; unresolved 0; order beta',
  'applications/sc-settling-to-ota-spec [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'applications/strongarm-comparator [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/strongarm-comparator [verify] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'applications/track-and-hold-budget [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'applications/track-and-hold-budget [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/beta-multiplier-bias [size] solved 1; loops []; cycles 0; unresolved 0; order V(src)',
  'mirrors-bias/beta-multiplier-bias [verify] solved 3; loops [3]; cycles 0; unresolved 0; order V(src)+V(ngate)+V(dm2)',
  'mirrors-bias/cascode-current-mirror [size] solved 1; loops []; cycles 0; unresolved 0; order V(x)',
  'mirrors-bias/cascode-current-mirror [verify] solved 1; loops []; cycles 0; unresolved 0; order V(x)',
  'mirrors-bias/degenerated-current-mirror [size] solved 1; loops []; cycles 0; unresolved 0; order V(sout)',
  'mirrors-bias/degenerated-current-mirror [verify] solved 1; loops []; cycles 0; unresolved 0; order V(sout)',
  'mirrors-bias/matched-mirror-bank [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/matched-mirror-bank [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-bias-reference [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-bias-reference [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-cascode-bias [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-cascode-bias [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-mirror-output [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/nmos-mirror-output [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-bias-diode [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-bias-diode [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-bias-reference [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-bias-reference [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-cascode-bias [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/pmos-cascode-bias [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/simple-mirror [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/simple-mirror [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'mirrors-bias/wide-swing-cascode-mirror [size] solved 2; loops []; cycles 0; unresolved 0; order V(nref) V(x)',
  'mirrors-bias/wide-swing-cascode-mirror [verify] solved 2; loops []; cycles 0; unresolved 0; order V(nref) V(x)',
  'mirrors-bias/widlar-current-source [size] solved 1; loops []; cycles 0; unresolved 0; order V(src)',
  'mirrors-bias/widlar-current-source [verify] solved 1; loops []; cycles 0; unresolved 0; order V(src)',
  'multistage/class-ab-output-monticelli [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/class-ab-output-monticelli [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/fd-telescopic-ota [size] solved 3; loops []; cycles 0; unresolved 0; order V(bn) V(an) V(tail)',
  'multistage/fd-telescopic-ota [verify] solved 3; loops [2]; cycles 0; unresolved 0; order V(tail)+V(an) V(bn)',
  'multistage/fd-two-stage-ota [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'multistage/fd-two-stage-ota [verify] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'multistage/flipped-voltage-follower [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/flipped-voltage-follower [verify] solved 1; loops []; cycles 0; unresolved 0; order V(out)',
  'multistage/rail-to-rail-input-stage [size] solved 2; loops []; cycles 0; unresolved 0; order V(tail_n) V(tail_p)',
  'multistage/rail-to-rail-input-stage [verify] solved 2; loops []; cycles 0; unresolved 0; order V(tail_n) V(tail_p)',
  'multistage/stage2-current-source-load [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/stage2-current-source-load [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/super-source-follower [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'multistage/super-source-follower [verify] solved 1; loops []; cycles 0; unresolved 0; order V(out)',
  'multistage/two-stage-cascode-comp-ota [size] solved 2; loops []; cycles 0; unresolved 0; order V(xo) V(tail)',
  'multistage/two-stage-cascode-comp-ota [verify] solved 4; loops [4]; cycles 0; unresolved 0; order V(xo)+V(tail)+V(xd)+V(mir)',
  'multistage/two-stage-miller-ota [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'multistage/two-stage-miller-ota [verify] solved 2; loops [2]; cycles 0; unresolved 0; order V(tail)+V(mir)',
  'otas/current-mirror-ota [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'otas/current-mirror-ota [verify] solved 4; loops [4]; cycles 0; unresolved 0; order V(nmir)+V(tail)+V(mirp)+V(mirn)',
  'otas/degenerated-differential-pair [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'otas/degenerated-differential-pair [verify] solved 2; loops [2]; cycles 0; unresolved 0; order V(sp)+V(tail)',
  'otas/differential-pair-tail [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'otas/differential-pair-tail [verify] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'otas/five-transistor-ota [size] solved 1; loops []; cycles 0; unresolved 0; order V(tail)',
  'otas/five-transistor-ota [verify] solved 2; loops [2]; cycles 0; unresolved 0; order V(tail)+V(mir)',
  'otas/folded-cascode-ota [size] solved 5; loops []; cycles 0; unresolved 0; order V(fold) V(c) V(cr) V(foldr) V(tail)',
  'otas/folded-cascode-ota [verify] solved 7; loops [6]; cycles 0; unresolved 0; order V(vbp) V(x)+V(tail)+V(c)+V(cr)+V(fold)+V(foldr)',
  'otas/gain-boosted-cascode-ota [size] solved 3; loops []; cycles 0; unresolved 0; order V(br) V(ar) V(tail)',
  'otas/gain-boosted-cascode-ota [verify] solved 4; loops [4]; cycles 0; unresolved 0; order V(tail)+V(ar)+V(x)+V(br)',
  'otas/inverter-based-ota [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'otas/inverter-based-ota [verify] solved 1; loops []; cycles 0; unresolved 0; order V(in)',
  'otas/telescopic-cascode-ota [size] solved 5; loops []; cycles 0; unresolved 0; order V(b) V(br) V(a) V(ar) V(tail)',
  'otas/telescopic-cascode-ota [verify] solved 6; loops [6]; cycles 0; unresolved 0; order V(tail)+V(a)+V(ar)+V(x)+V(b)+V(br)',
  'stages/cascode-cs-amp [size] solved 1; loops []; cycles 0; unresolved 0; order V(x)',
  'stages/cascode-cs-amp [verify] solved 1; loops []; cycles 0; unresolved 0; order V(x)',
  'stages/cmos-inverter-amp [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cmos-inverter-amp [verify] solved 1; loops []; cycles 0; unresolved 0; order V(in)',
  'stages/common-gate [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/common-gate [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cs-amp-current-source-load [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cs-amp-current-source-load [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cs-amp-diode-load [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cs-amp-diode-load [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/cs-amp-resistive-load [size] solved 1; loops []; cycles 0; unresolved 0; order V(out)',
  'stages/cs-amp-resistive-load [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/sampling-switch [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/sampling-switch [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/source-degenerated-cs-amp [size] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/source-degenerated-cs-amp [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  'stages/source-follower [size] solved 1; loops []; cycles 0; unresolved 0; order V(out)',
  'stages/source-follower [verify] solved 1; loops []; cycles 0; unresolved 0; order V(out)',
];

/** The census lines each simplification changes, every other line being the census's own. */
const CENSUS_UNDER: Readonly<
  Record<'no-channel-length-modulation' | 'no-body-effect', readonly string[]>
> = {
  'no-channel-length-modulation': [
    'mirrors-bias/beta-multiplier-bias [verify] solved 1; loops []; cycles 0; unresolved 0; order V(src)',
    'multistage/fd-telescopic-ota [size] solved 3; loops []; cycles 0; unresolved 0; order V(an) V(bn) V(tail)',
    'multistage/fd-telescopic-ota [verify] solved 3; loops []; cycles 0; unresolved 0; order V(an) V(bn) V(tail)',
    'multistage/two-stage-cascode-comp-ota [verify] solved 4; loops []; cycles 0; unresolved 0; order out_share V(xd) V(xo) V(tail)',
    'multistage/two-stage-miller-ota [verify] solved 2; loops []; cycles 0; unresolved 0; order out_share V(tail)',
    'otas/current-mirror-ota [verify] solved 2; loops []; cycles 0; unresolved 0; order out_share V(tail)',
    'otas/degenerated-differential-pair [size] solved 1; loops []; cycles 0; unresolved 0; order V(sp)',
    'otas/degenerated-differential-pair [verify] solved 1; loops []; cycles 0; unresolved 0; order V(sp)',
    'otas/five-transistor-ota [verify] solved 2; loops []; cycles 0; unresolved 0; order mir_err V(tail)',
    'otas/folded-cascode-ota [size] solved 5; loops []; cycles 0; unresolved 0; order V(fold) V(foldr) V(c) V(cr) V(tail)',
    'otas/folded-cascode-ota [verify] solved 6; loops []; cycles 0; unresolved 0; order out_share V(cr) V(foldr) V(fold) V(c) V(tail)',
    'otas/gain-boosted-cascode-ota [size] solved 3; loops []; cycles 0; unresolved 0; order V(ar) V(br) V(tail)',
    'otas/gain-boosted-cascode-ota [verify] solved 4; loops []; cycles 0; unresolved 0; order out_share V(ar) V(br) V(tail)',
    'otas/telescopic-cascode-ota [size] solved 5; loops []; cycles 0; unresolved 0; order V(a) V(ar) V(b) V(br) V(tail)',
    'otas/telescopic-cascode-ota [verify] solved 6; loops []; cycles 0; unresolved 0; order out_share V(ar) V(br) V(a) V(b) V(tail)',
    'stages/cs-amp-resistive-load [size] solved 0; loops []; cycles 0; unresolved 0; order',
    'stages/source-follower [size] solved 0; loops []; cycles 0; unresolved 0; order',
    'stages/source-follower [verify] solved 0; loops []; cycles 0; unresolved 0; order',
  ],
  'no-body-effect': [],
};

describe('the library census', () => {
  it('no sheet has a circular definition or an unresolved name', () => {
    for (const { doc } of LOADED)
      for (const mode of ['size', 'verify'] as const) {
        const r = analyse(doc, mode);
        expect(r.cycles).toEqual([]);
        expect(r.unresolved).toEqual([]);
      }
  });

  it('is pinned, sheet by sheet', () => {
    const lines: string[] = [];
    for (const { file, doc } of LOADED)
      for (const mode of ['size', 'verify'] as const)
        lines.push(line(file, mode, analyse(doc, mode)));
    expect(lines).toEqual(CENSUS);
  });

  it('is pinned under each simplification, as the lines it changes', () => {
    for (const assume of Object.keys(CENSUS_UNDER) as (keyof typeof CENSUS_UNDER)[]) {
      const changed: string[] = [];
      let i = 0;
      for (const { file, doc } of LOADED)
        for (const mode of ['size', 'verify'] as const) {
          const l = line(file, mode, analyse(doc, mode, [assume]));
          if (l !== CENSUS[i++]) changed.push(l);
        }
      expect(changed, assume).toEqual(CENSUS_UNDER[assume]);
    }
  });

  it('fixed drain-voltage lookups read the library as no channel-length modulation does', () => {
    for (const { doc } of LOADED)
      for (const mode of ['size', 'verify'] as const)
        expect(analyse(doc, mode, ['fixed-vds-lookups']).sets).toEqual(
          analyse(doc, mode, ['no-channel-length-modulation']).sets,
        );
  });
});
