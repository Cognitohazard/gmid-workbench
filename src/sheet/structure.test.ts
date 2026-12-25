// The structural analysis, on synthetic graphs with known parts and on the sheets that
// motivate it. The library census at the end pins what the whole library looks like through it:
// which sheets solve, which solved params read each other, and in what order they settle.

import { describe, expect, it } from 'vitest';
import { cornerCheckShape } from './coverage';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { REFS, loadLibrary, sheet, unwiredSheet } from './library.fixtures';
import type { LinedSheet } from './lines';
import { heldShape, olderForm } from './lines.fixtures';
import { resolvedSheet } from './resolve';
import {
  analyzeStructure,
  decomposeGraph,
  widthInvariant,
  type StructureAssumption,
  type StructureReport,
} from './structure';
import type { SheetDoc } from './types';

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
const analyse = (doc: SheetDoc, mode: Mode, assume?: StructureAssumption[]): StructureReport => {
  const read = resolvedSheet(doc, REFS).doc;
  return analyzeStructure(mode === 'size' ? read : heldShape(read), assume ? { assume } : {});
};

const relation = (r: StructureReport, id: string) => {
  const hit = r.relations.find((x) => x.id === id);
  if (!hit) throw new Error(`no relation ${id}`);
  return hit;
};

describe('analyzeStructure', () => {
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

  it('one transistor at its bias is square with nothing to solve, as authored and held', () => {
    for (const r of [analyzeStructure(nmos()), analyzeStructure(cornerCheckShape(nmos()))]) {
      expect(r.over).toEqual([]);
      expect(r.under).toEqual([]);
      expect(r.sets).toEqual([]);
      expect(r.cycles).toEqual([]);
      expect(r.unresolved).toEqual([]);
      expect(r.dof).toBe(0);
    }
  });

  it('a device coordinate nothing places is free: a drain voltage left unstated', () => {
    const r = analyzeStructure(nmos({ vsb: 0 }));
    expect(r.under).toEqual(['d:M1.vds']);
    expect(r.dof).toBe(1);
  });

  it('a table relation reads the width only for a quantity that scales with it', () => {
    const r = analyzeStructure(nmos());
    // The capacitance the pole reads scales with the width; the noise density too.
    expect(relation(r, 't:M1.cgg').reads).toContain('d:M1.W');
    expect(relation(r, 't:M1.vnth_m').reads).toContain('d:M1.W');
    // The gate voltage of a device bound by its selector reads the selector and the bias.
    const at = ['d:M1.L', 'd:M1.vds', 'd:M1.vsb'];
    expect(relation(r, 't:M1.vgs').reads).toEqual(['d:M1.vgs', ...at, 'd:M1.gm_id']);
    // The width reads the gate voltage, the bias and the extensive given.
    expect(relation(r, 't:M1.W').reads).toEqual(['d:M1.W', 'd:M1.vgs', ...at, 'd:M1.gm']);
  });

  it('one design constraint is one inversion, paired with the param that carries it', () => {
    const r = analyzeStructure(sheet('otas/differential-pair-tail.json'), { refs: REFS });
    expect(r.sets).toEqual([{ params: ['p:V_tail'], relations: ['c:V_tail'] }]);
    expect(r.pairing).toEqual({ 'c:V_tail': 'p:V_tail' });
    expect(r.depends['c:V_tail']).toEqual(['p:V_tail']);
    expect(r.suggestions).toEqual([]);
  });

  it("a solved param that states no range is still one inversion: the range is the search's, not the structure's", () => {
    const doc = sheet('otas/differential-pair-tail.json');
    const params = doc.params.map((p) => {
      if (p.name !== 'V_tail') return p;
      const { min: _min, max: _max, ...rest } = p;
      return rest;
    });
    const r = analyzeStructure({ ...doc, params }, { refs: REFS });
    expect(r.sets).toEqual([{ params: ['p:V_tail'], relations: ['c:V_tail'] }]);
    expect(r.under).toEqual([]);
  });

  it('a constraint that reads no solved param is a conflict, and its param is free', () => {
    const doc = olderForm({
      title: 'conflict',
      polarity: 'n',
      params: [
        { name: 'A', value: 1, unit: 'V', role: 'spec' },
        { name: 'B', value: 2, unit: 'V', role: 'spec' },
        {
          name: 'x',
          value: 0.5,
          min: 0,
          max: 1,
          unit: 'V',
          role: 'choice',
          designConstraint: { lhs: 'A', rhs: 'B' },
        },
      ],
      equations: [],
      checks: [],
    });
    const r = analyzeStructure(doc);
    expect(r.over).toEqual(['c:x']);
    expect(r.under).toEqual(['p:x']);
    expect(r.depends['c:x']).toEqual([]);
    expect(r.sets).toEqual([]);
    expect(r.dof).toBe(1);
  });

  describe('the five-transistor OTA', () => {
    const doc = sheet('otas/five-transistor-ota.json');

    it('its two solved params read each other where its sizes are fixed or it has no netlist: one loop of two', () => {
      for (const r of [analyse(doc, 'verify'), analyzeStructure(unwiredSheet(doc))]) {
        expect(r.over).toEqual([]);
        expect(r.under).toEqual([]);
        expect(r.sets).toEqual([
          { params: ['p:V_tail', 'p:mir_err'], relations: ['c:V_tail', 'c:mir_err'] },
        ]);
        expect(r.depends).toEqual({
          'c:V_tail': ['p:V_tail', 'p:mir_err'],
          'c:mir_err': ['p:V_tail', 'p:mir_err'],
        });
        expect(r.pairing).toEqual({
          'c:V_tail': 'p:V_tail+p:mir_err',
          'c:mir_err': 'p:V_tail+p:mir_err',
        });
      }
    });

    it('while it is sized, its widths give the error of the mirror, and only the tail is searched', () => {
      const r = analyzeStructure(doc, { refs: REFS });
      expect(r.sets).toEqual([{ params: ['p:V_tail'], relations: ['c:V_tail'] }]);
      // Each side carries its share of the tail current by the current densities of the mirror, and the
      // typed current then gives the error.
      expect(relation(r, 'g:in.id').reads).toEqual([
        'd:in.id',
        'd:ld.id_w',
        'd:ldr.id_w',
        'd:tail.id',
      ]);
      expect(relation(r, 'c:mir_err')).toMatchObject({ determines: 'p:mir_err' });
      expect(relation(r, 'c:mir_err').reads).toContain('d:in.id');
    });

    it('the gate voltage of the selector-bound side reads no current; the mirrored side, placed by its width and its current, reads its current density', () => {
      const r = analyzeStructure(doc, { refs: REFS });
      const vgs = relation(r, 't:in.vgs').reads;
      expect(vgs).toContain('d:in.gm_id');
      expect(vgs).not.toContain('d:in.id');
      expect(vgs).not.toContain('d:in.W');
      const mirrored = relation(r, 't:inr.vgs').reads;
      expect(mirrored).toContain('d:inr.id_w');
      expect(mirrored).not.toContain('d:inr.id');
      // The two sides have one width, so their current densities are in the ratio of the mirror's.
      expect(relation(r, 'g:inr.id_w').reads).toEqual([
        'd:inr.id_w',
        'd:in.id_w',
        'd:ld.id_w',
        'd:ldr.id_w',
      ]);
      // With no netlist, nothing says that the two sides share a current.
      const alone = relation(analyzeStructure(unwiredSheet(doc)), 't:inr.vgs').reads;
      expect(alone).toContain('d:inr.W');
      expect(alone).toContain('d:inr.id');
    });

    it('held, the pair keeps its width and its authored current, so its gate voltage reads both', () => {
      const r = analyse(doc, 'verify');
      expect(relation(r, 'g:in.W').kind).toBe('given');
      const vgs = relation(r, 't:in.vgs').reads;
      expect(vgs).toContain('d:in.W');
      expect(vgs).toContain('d:in.id');
      expect(r.relations.find((x) => x.id === 't:in.W')).toBeUndefined();
    });

    it('offers the re-pairing that frees the loop, and never a convention', () => {
      const r = analyzeStructure(unwiredSheet(doc));
      expect(r.suggestions).toContainEqual({ decide: 'V_tail', derive: 'CM_dc', loops: [] });
      expect(r.suggestions.map((s) => s.derive)).not.toContain('ld_sign');
    });

    it('reports the implementation choices left at their defaults', () => {
      const r = analyzeStructure(doc, { refs: REFS });
      expect(r.defaulted).toEqual([
        'I_tail',
        'gm_id_in',
        'gm_id_ld',
        'gm_id_tail',
        'L_in',
        'L_ld',
        'L_tail',
      ]);
    });
  });

  it('a hold is a residual only in a corner check: the flipped voltage follower', () => {
    const doc = sheet('multistage/flipped-voltage-follower.json');
    expect(analyzeStructure(doc, { refs: REFS }).sets).toEqual([]);
    const held = analyse(doc, 'verify');
    expect(held.sets).toEqual([{ params: ['p:V_out'], relations: ['c:V_out'] }]);
  });

  it('a pair of solved nodes reads each other only in a corner check: the differential telescopic stage', () => {
    const doc = sheet('multistage/fd-telescopic-ota.json');
    const sized = analyzeStructure(doc, { refs: REFS });
    expect(sized.sets.map((s) => s.params)).toEqual([['p:V_a'], ['p:V_s'], ['p:V_b']]);
    const held = analyse(doc, 'verify');
    expect(held.sets.map((s) => s.params)).toEqual([['p:V_s', 'p:V_a'], ['p:V_b']]);
    expect(held.sets.map((s) => s.relations)).toEqual([['c:V_s', 'c:V_a'], ['c:V_b']]);
    expect(held.suggestions).toContainEqual({ decide: 'V_s', derive: 'V_out', loops: [] });
  });

  it('the OTAs with a cascode are loops of more than two without a netlist and at fixed sizes, and none while they are sized', () => {
    const sizes = (r: StructureReport): number[] =>
      r.sets.filter((s) => s.params.length > 1).map((s) => s.params.length);
    for (const [file, bare, fixed] of [
      ['otas/telescopic-cascode-ota.json', [4], [5]],
      ['otas/folded-cascode-ota.json', [4], [6]],
      ['multistage/two-stage-cascode-comp-ota.json', [3], [4]],
      ['otas/current-mirror-ota.json', [], [3]],
    ] as const) {
      const doc = sheet(file);
      expect(sizes(analyse(doc, 'size')), file).toEqual([]);
      expect(sizes(analyzeStructure(unwiredSheet(doc))), file).toEqual(bare);
      expect(sizes(analyse(doc, 'verify')), file).toEqual(fixed);
    }
  });
});

describe('under an assumption', () => {
  const five = sheet('otas/five-transistor-ota.json');
  const chain = (file: string, mode: Mode, assume: StructureAssumption[]): string[][] =>
    analyse(sheet(file), mode, assume).sets.map((s) => s.params);

  it('without channel-length modulation the five-transistor pair is a chain, split first', () => {
    const assume: StructureAssumption[] = ['no-channel-length-modulation'];
    for (const r of [
      analyse(five, 'verify', assume),
      analyzeStructure(unwiredSheet(five), { assume }),
    ]) {
      expect(r.assume).toEqual(['no-channel-length-modulation']);
      expect(r.sets.map((s) => s.params)).toEqual([['p:mir_err'], ['p:V_tail']]);
      // The pair's gate voltage no longer reads its drain voltage; the body bias it still reads.
      const vgs = relation(r, 't:in.vgs').reads;
      expect(vgs).not.toContain('d:in.vds');
      expect(vgs).toContain('d:in.vsb');
    }
  });

  it('without body effect nothing changes: the loop runs through the drain voltages', () => {
    expect(chain('otas/five-transistor-ota.json', 'verify', ['no-body-effect'])).toEqual([
      ['p:V_tail', 'p:mir_err'],
    ]);
  });

  it('with ideal mirrors a copied device carries the reference current and the ratio, and the pair is a chain', () => {
    const r = analyzeStructure(five, { refs: REFS, assume: ['ideal-mirrors'] });
    expect(relation(r, 't:tail.id').reads).toEqual(['d:tail.id', 'd:bias.id']);
    expect(relation(r, 't:ld.id').reads).toEqual(['d:ld.id', 'd:ldr.id']);
    expect(r.sets.map((s) => s.params)).toEqual([['p:V_tail']]);
    expect(chain('otas/five-transistor-ota.json', 'verify', ['ideal-mirrors'])).toEqual([
      ['p:mir_err'],
      ['p:V_tail'],
    ]);
  });

  it('at fixed sizes, every loop in the library runs through a mirror drain-voltage error: one assumption makes each a chain', () => {
    const looped = [
      'otas/five-transistor-ota.json',
      'multistage/two-stage-miller-ota.json',
      'otas/current-mirror-ota.json',
      'multistage/two-stage-cascode-comp-ota.json',
      'otas/telescopic-cascode-ota.json',
      'otas/gain-boosted-cascode-ota.json',
      'otas/folded-cascode-ota.json',
      'multistage/fd-telescopic-ota.json',
    ];
    // The list is the library's: a sheet that comes to loop joins it, or this fails.
    expect(
      loadLibrary()
        .filter(({ file }) =>
          (['size', 'verify'] as const).some((mode) =>
            chain(file, mode, []).some((s) => s.length > 1),
          ),
        )
        .map(({ file }) => file)
        .sort(),
    ).toEqual([...looped].sort());
    for (const file of looped)
      for (const mode of ['size', 'verify'] as const) {
        expect([file, mode, chain(file, mode, []).some((s) => s.length > 1)]).toEqual([
          file,
          mode,
          // While they are sized, their matched widths give each split of a current.
          mode === 'verify',
        ]);
        for (const assume of [
          ['no-channel-length-modulation'],
          ['ideal-mirrors'],
        ] as StructureAssumption[][])
          expect(chain(file, mode, assume).every((s) => s.length === 1)).toBe(true);
      }
  });
});

/** One line per sheet, as authored and held: what the engine searches for, the parts, the loops, and the order. */
const line = (file: string, mode: Mode, r: StructureReport): string => {
  const solved = r.sets.reduce((n, s) => n + s.params.length, 0);
  const loops = r.sets.filter((s) => s.params.length > 1).map((s) => s.params.length);
  const order = r.sets.map((s) => s.params.map((p) => p.slice(2)).join('+')).join(' ');
  return (
    `${file.replace('.json', '')} [${mode}] solved ${solved}; over ${r.over.length}, ` +
    `under ${r.under.length}; loops [${loops.join(' ')}]; cycles ${r.cycles.length}; ` +
    `unresolved ${r.unresolved.length}; defaulted ${r.defaulted.length}; order ${order}`
  ).trimEnd();
};

const CENSUS: readonly string[] = [
  'applications/gm-c-filter-pole [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order V_tail',
  'applications/gm-c-filter-pole [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order V_tail',
  'applications/ldo-pass-device-error-amp [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'applications/ldo-pass-device-error-amp [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'applications/preamp-latch-comparator [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order V_tail',
  'applications/preamp-latch-comparator [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order V_tail',
  'applications/sc-settling-to-ota-spec [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order beta',
  'applications/sc-settling-to-ota-spec [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'applications/strongarm-comparator [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order V_tail',
  'applications/strongarm-comparator [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order V_tail',
  'applications/track-and-hold-budget [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'applications/track-and-hold-budget [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'mirrors-bias/beta-multiplier-bias [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order I_bias',
  'mirrors-bias/beta-multiplier-bias [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order I_bias',
  'mirrors-bias/cascode-current-mirror [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order k_x',
  'mirrors-bias/cascode-current-mirror [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order k_x',
  'mirrors-bias/degenerated-current-mirror [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order k_s',
  'mirrors-bias/degenerated-current-mirror [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order k_s',
  'mirrors-bias/matched-mirror-bank [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'mirrors-bias/matched-mirror-bank [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'mirrors-bias/nmos-bias-reference [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/nmos-bias-reference [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/nmos-cascode-bias [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'mirrors-bias/nmos-cascode-bias [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'mirrors-bias/nmos-mirror-output [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/nmos-mirror-output [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/pmos-bias-diode [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/pmos-bias-diode [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/pmos-bias-reference [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/pmos-bias-reference [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'mirrors-bias/pmos-cascode-bias [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'mirrors-bias/pmos-cascode-bias [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'mirrors-bias/simple-mirror [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'mirrors-bias/simple-mirror [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  'mirrors-bias/wide-swing-cascode-mirror [size] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 8; order vds_lo k_x',
  'mirrors-bias/wide-swing-cascode-mirror [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 8; order vds_lo k_x',
  'mirrors-bias/widlar-current-source [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order I_out',
  'mirrors-bias/widlar-current-source [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order I_out',
  'multistage/class-ab-output-monticelli [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'multistage/class-ab-output-monticelli [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'multistage/fd-telescopic-ota [size] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 18; order V_a V_s V_b',
  'multistage/fd-telescopic-ota [verify] solved 3; over 0, under 0; loops [2]; cycles 0; unresolved 0; defaulted 18; order V_s+V_a V_b',
  'multistage/fd-two-stage-ota [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 12; order V_tail',
  'multistage/fd-two-stage-ota [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 12; order V_tail',
  'multistage/flipped-voltage-follower [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order',
  'multistage/flipped-voltage-follower [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order V_out',
  'multistage/rail-to-rail-input-stage [size] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order V_tail_n V_tail_p',
  'multistage/rail-to-rail-input-stage [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order V_tail_n V_tail_p',
  'multistage/stage2-current-source-load [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 1; order',
  'multistage/stage2-current-source-load [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 1; order',
  'multistage/super-source-follower [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 7; order',
  'multistage/super-source-follower [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order vds_fb',
  'multistage/two-stage-cascode-comp-ota [size] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order V_casco V_tail',
  'multistage/two-stage-cascode-comp-ota [verify] solved 4; over 0, under 0; loops [4]; cycles 0; unresolved 0; defaulted 14; order V_tail+out_share+V_casc+V_casco',
  'multistage/two-stage-miller-ota [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 12; order V_tail',
  'multistage/two-stage-miller-ota [verify] solved 2; over 0, under 0; loops [2]; cycles 0; unresolved 0; defaulted 12; order V_tail+out_share',
  'otas/current-mirror-ota [size] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 8; order V_tail out_share',
  'otas/current-mirror-ota [verify] solved 3; over 0, under 0; loops [3]; cycles 0; unresolved 0; defaulted 8; order V_tail+V_nmir+out_share',
  'otas/degenerated-differential-pair [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order V_tail',
  'otas/degenerated-differential-pair [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 6; order V_tail',
  'otas/differential-pair-tail [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order V_tail',
  'otas/differential-pair-tail [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order V_tail',
  'otas/five-transistor-ota [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 7; order V_tail',
  'otas/five-transistor-ota [verify] solved 2; over 0, under 0; loops [2]; cycles 0; unresolved 0; defaulted 7; order V_tail+mir_err',
  'otas/folded-cascode-ota [size] solved 5; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 17; order V_fold V_c V_c_r V_fold_r V_tail',
  'otas/folded-cascode-ota [verify] solved 7; over 0, under 0; loops [6]; cycles 0; unresolved 0; defaulted 17; order V_bp V_tail+V_fold+V_c+V_fold_r+V_c_r+out_share',
  'otas/gain-boosted-cascode-ota [size] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 21; order V_br V_ar V_tail',
  'otas/gain-boosted-cascode-ota [verify] solved 4; over 0, under 0; loops [4]; cycles 0; unresolved 0; defaulted 21; order V_tail+V_ar+V_br+out_share',
  'otas/inverter-based-ota [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'otas/inverter-based-ota [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order I_bias',
  'otas/telescopic-cascode-ota [size] solved 5; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order V_a V_b V_br V_ar V_tail',
  'otas/telescopic-cascode-ota [verify] solved 6; over 0, under 0; loops [5]; cycles 0; unresolved 0; defaulted 15; order V_tail+V_b+V_ar+V_br+out_share V_a',
  'stages/cascode-cs-amp [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 9; order V_x',
  'stages/cascode-cs-amp [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 9; order V_x',
  'stages/cmos-inverter-amp [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/cmos-inverter-amp [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order I_bias',
  'stages/common-gate [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/common-gate [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/cs-amp-current-source-load [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'stages/cs-amp-current-source-load [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'stages/cs-amp-diode-load [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'stages/cs-amp-diode-load [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 5; order',
  'stages/cs-amp-resistive-load [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/cs-amp-resistive-load [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/sampling-switch [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'stages/sampling-switch [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 2; order',
  'stages/source-degenerated-cs-amp [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/source-degenerated-cs-amp [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
  'stages/source-follower [size] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order vgs_est',
  'stages/source-follower [verify] solved 1; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order vgs_est',
];

/** The census lines each simplification changes, every other line being the census's own. */
const CENSUS_UNDER: Readonly<
  Record<'ideal-mirrors' | 'no-channel-length-modulation' | 'no-body-effect', readonly string[]>
> = {
  'ideal-mirrors': [
    'mirrors-bias/degenerated-current-mirror [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
    'mirrors-bias/degenerated-current-mirror [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 4; order',
    'multistage/fd-telescopic-ota [verify] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 18; order V_a V_s V_b',
    'multistage/two-stage-cascode-comp-ota [verify] solved 4; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 14; order out_share V_casc V_casco V_tail',
    'multistage/two-stage-miller-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 12; order out_share V_tail',
    'otas/current-mirror-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 8; order out_share V_tail',
    'otas/five-transistor-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 7; order mir_err V_tail',
    'otas/folded-cascode-ota [verify] solved 6; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 17; order out_share V_c_r V_fold_r V_tail V_fold V_c',
    'otas/gain-boosted-cascode-ota [verify] solved 4; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 21; order out_share V_br V_ar V_tail',
    'otas/telescopic-cascode-ota [verify] solved 6; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order out_share V_br V_ar V_tail V_a V_b',
  ],
  'no-channel-length-modulation': [
    'multistage/fd-telescopic-ota [size] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 18; order V_s V_a V_b',
    'multistage/fd-telescopic-ota [verify] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 18; order V_s V_a V_b',
    'multistage/two-stage-cascode-comp-ota [size] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order V_tail V_casco',
    'multistage/two-stage-cascode-comp-ota [verify] solved 4; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 14; order out_share V_tail V_casc V_casco',
    'multistage/two-stage-miller-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 12; order out_share V_tail',
    'otas/current-mirror-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 8; order out_share V_tail',
    'otas/five-transistor-ota [verify] solved 2; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 7; order mir_err V_tail',
    'otas/folded-cascode-ota [size] solved 5; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 17; order V_tail V_fold V_c V_fold_r V_c_r',
    'otas/folded-cascode-ota [verify] solved 6; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 17; order out_share V_tail V_fold V_c V_fold_r V_c_r',
    'otas/gain-boosted-cascode-ota [size] solved 3; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 21; order V_tail V_ar V_br',
    'otas/gain-boosted-cascode-ota [verify] solved 4; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 21; order out_share V_tail V_ar V_br',
    'otas/telescopic-cascode-ota [size] solved 5; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order V_tail V_a V_b V_ar V_br',
    'otas/telescopic-cascode-ota [verify] solved 6; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 15; order out_share V_tail V_a V_b V_ar V_br',
    'stages/source-follower [size] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
    'stages/source-follower [verify] solved 0; over 0, under 0; loops []; cycles 0; unresolved 0; defaulted 3; order',
  ],
  'no-body-effect': [],
};

describe('the library census', () => {
  it('every sheet is square, with no circular definition and no unresolved name', () => {
    for (const { doc } of loadLibrary())
      for (const mode of ['size', 'verify'] as const) {
        const r = analyse(doc, mode);
        expect(r.over).toEqual([]);
        expect(r.under).toEqual([]);
        expect(r.cycles).toEqual([]);
        expect(r.unresolved).toEqual([]);
      }
  });

  it('is pinned, sheet by sheet', () => {
    const lines: string[] = [];
    for (const { file, doc } of loadLibrary())
      for (const mode of ['size', 'verify'] as const)
        lines.push(line(file, mode, analyse(doc, mode)));
    expect(lines).toEqual(CENSUS);
  });

  it('is pinned under each simplification, as the lines it changes', () => {
    for (const assume of Object.keys(CENSUS_UNDER) as (keyof typeof CENSUS_UNDER)[]) {
      const changed: string[] = [];
      let i = 0;
      for (const { file, doc } of loadLibrary())
        for (const mode of ['size', 'verify'] as const) {
          const l = line(file, mode, analyse(doc, mode, [assume]));
          if (l !== CENSUS[i++]) changed.push(l);
        }
      expect(changed, assume).toEqual(CENSUS_UNDER[assume]);
    }
  });

  it('fixed drain-voltage lookups read the library as no channel-length modulation does', () => {
    for (const { doc } of loadLibrary())
      for (const mode of ['size', 'verify'] as const)
        expect(analyse(doc, mode, ['fixed-vds-lookups']).sets).toEqual(
          analyse(doc, mode, ['no-channel-length-modulation']).sets,
        );
  });
});
