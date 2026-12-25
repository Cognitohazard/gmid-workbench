// A declared simplification: the sheet is solved on its simplified circuit beside the full one, and
// reported apart. The full circuit lands where it lands with nothing declared, starting from the
// simplified values where that circuit found them all; the simplified circuit's values, and what
// they cost on the full circuit, are read on both test devices: the simple one of the library
// goldens and the realistic one (src/demo/ekv.ts).

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import {
  evaluateSheet,
  firstSimplification,
  describe as describeItem,
  lineText,
  sanitizeSheet,
  simplifiedText,
  standardProblems,
  verdictReason,
  verdictText,
  solvedValuesIn,
  stopClause,
  stopOf,
  validateSheet,
  type Item,
  type SheetDoc,
  type SheetResult,
  type SheetSimplification,
} from './index';
import { runTrial as runSheet } from './trial.fixtures';
import {
  atHalfMicron,
  loadLibrary,
  REFS,
  loadedAt,
  sheet,
  shortTable,
  table,
  unwiredSheet,
} from './library.fixtures';
import { resolvedSheet } from './resolve';
import { runVerdict } from './items';
import { linesOf } from './lines';
import { noSolutionCause } from './states';

const BARE: SheetSimplification[] = ['no-channel-length-modulation'];

/** The five-transistor OTA with its operating range and its netlist removed: one design point, where
 *  the tail node and the mirror's current error depend on each other. The tail is searched up to the
 *  output voltage, as the netlist would allow. */
function fiveT(): SheetDoc {
  const { operatingAxes: _axes, ...doc } = unwiredSheet(
    atHalfMicron('otas/five-transistor-ota.json'),
  );
  return {
    ...doc,
    params: doc.params.map((p) => (p.name === 'V_tail' ? { ...p, min: 0, max: 0.9 } : p)),
  };
}

/** A document with the named params' values changed. */
const withValues = (d: SheetDoc, o: Record<string, number>): SheetDoc => ({
  ...d,
  params: d.params.map((p) => (p.name in o ? { ...p, value: o[p.name] } : p)),
});

/** A result as the full circuit gives it, with the simplified circuit's report left out, and what
 *  a declaration adds to the full circuit's result: the record on each finding of the
 *  simplifications its sheet declares (what a fix must not ask to declare again), and how the
 *  simplified circuit reads each block's device. */
const bare = (x: unknown): string =>
  JSON.stringify(x, (k, v: unknown) =>
    (k === 'declared' && Array.isArray(v)) || k === 'simplification' ? undefined : v,
  );
const fullOf = (r: SheetResult): string => bare({ ...r, simplified: undefined });

/** The library document by reference resolved, so a test can rewrite its blocks' devices. */
const resolved = (d: SheetDoc): SheetDoc => resolvedSheet(d, REFS).doc;

/**
 * The simplified circuit written out by hand: every device that is not diode-connected, in the
 * blocks `under` names (all of them when absent), sized on the diode diagonal, as a document that
 * declares nothing.
 */
function byHand(d: SheetDoc, under?: string, inside = under === undefined): SheetDoc {
  const g = d.givens;
  const givens =
    g && inside && g.diode !== true
      ? (({ vds: _vds, ...rest }) => ({ ...rest, diode: true }))(g)
      : g;
  return {
    ...d,
    simplifications: undefined,
    ...(givens ? { givens } : {}),
    ...(d.blocks
      ? {
          blocks: d.blocks.map((b) => ({
            ...b,
            simplifications: undefined,
            ...(b.doc ? { doc: byHand(b.doc, under, inside || b.name === under) } : {}),
          })),
        }
      : {}),
  };
}

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
];

describe.each(DEVICES)('a declared simplification, on %s', (device, tableOf) => {
  const simple = device === 'the simple device';

  it('changes no result where nothing is declared, on every library sheet', () => {
    for (const { file, doc } of loadLibrary()) {
      const r = runSheet(doc, tableOf(), undefined, REFS);
      expect(r.simplified, file).toBeUndefined();
      // An empty list declares nothing.
      const empty = runSheet({ ...doc, simplifications: [] }, tableOf(), undefined, REFS);
      expect(JSON.stringify(empty), file).toBe(JSON.stringify(r));
    }
  });

  it('solves the five-transistor OTA on its simplified circuit and leaves the full one as it was', () => {
    const plain = runSheet(fiveT(), tableOf(), undefined, REFS);
    const r = runSheet({ ...fiveT(), simplifications: BARE }, tableOf(), undefined, REFS);
    expect(fullOf(r)).toBe(bare(plain));
    const s = r.simplified!;
    expect(s.outcome).toBe('found');
    expect(s.declared).toEqual([{ name: 'no-channel-length-modulation', vds: 'own-gate', at: [] }]);
    expect(s.values.V_tail).toBeCloseTo(simple ? 0.4442 : 0.4141, 4);
    // Without channel-length modulation the mirror's copy carries exactly its reference's
    // current, so the mirror current error is zero. Its search lands within its tolerance of that
    // root, and the report shows the root as zero; the search item keeps where it landed.
    expect(s.values.mir_err).toBe(0);
    const err = s.items.find((i) => i.kind === 'search' && i.name === 'mir_err')!;
    const landed = err.status === 'ok' && err.attributes?.kind === 'search' && err.attributes.value;
    expect(landed).toBeCloseTo(0, 9);
    const tail = s.cost!.find((c) => c.name === 'V_tail')!;
    expect(tail.lhs - tail.rhs).toBeCloseTo(simple ? -6.204e-3 : -3.255e-3, 5);
    expect(Math.abs(tail.lhs - tail.rhs)).toBeGreaterThan(tail.tolerance);
    // A relation between two currents the blocks provide is in amperes, though the sheet names no
    // unit for either side.
    expect(s.cost!.find((c) => c.name === 'mir_err')!.unit).toBe('A');
    // The simplified items stay in the report: the result's own list is the full circuit's.
    expect(r.items).toEqual(plain.items);
    const lines = simplifiedText(s).lines;
    expect(lines[0]).toBe(
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
    );
    expect(lines[1]).toBe(
      'On the simplified circuit, the engine searched mir_err and V_tail in turn.',
    );
    expect(lines[2]).toMatch(
      /^The simplified circuit has V_tail = 0\.4\d\d\u00a0V and mir_err = 0\.$/,
    );
    expect(lines).toContain(
      'These values are not the design, which is solved on the full circuit.',
    );
    for (const l of simplifiedText(s).segments)
      expect(standardProblems(l), lineText(l)).toEqual([]);
    expect(lines).toContain(
      `At these values on the full circuit, the constraint of V_tail on this sheet is off by ${simple ? '−6.2\u00a0mV' : '−3.26\u00a0mV'}.`,
    );
    // The names in these statements link to no item: every item of the result is the full
    // circuit's.
    expect(
      simplifiedText(s)
        .segments.flat()
        .filter((g) => g.ref !== undefined),
    ).toEqual([]);
  });

  it('solves the same circuit as the one written out by hand, each child on its own circuit', () => {
    const r = runSheet({ ...fiveT(), simplifications: BARE }, tableOf(), undefined, REFS);
    const hand = runSheet(byHand(resolved(fiveT())), tableOf(), undefined, REFS);
    const want = solvedValuesIn(hand);
    for (const [k, v] of Object.entries(want)) expect(r.simplified!.values[k], k).toBeCloseTo(v, 9);
  });

  it('reads each device at a typed drain voltage', () => {
    const doc = fiveT();
    const plain = runSheet(doc, tableOf(), undefined, REFS);
    const r = runSheet(
      { ...doc, simplifications: [{ name: 'no-channel-length-modulation', vds: '0.9' }] },
      tableOf(),
      undefined,
      REFS,
    );
    // The one difference is validation's warning that one typed number covers both channel types.
    const mixed = r.warnings.filter((w) => w.rule === 'sheet-simplification');
    expect(mixed).toHaveLength(1);
    expect(mixed[0].severity).toBe('warning');
    expect(mixed[0].message).toContain('declared on the sheet');
    expect(mixed[0].message).toContain('both n-channel and p-channel devices');
    expect(fullOf({ ...r, warnings: r.warnings.filter((w) => !mixed.includes(w)) })).toBe(
      bare(plain),
    );
    expect(r.simplified!.declared[0].vds).toBe(0.9);
    for (const name of ['V_tail', 'mir_err']) {
      const p = doc.params.find((q) => q.name === name)!;
      const share =
        Math.abs(r.simplified!.values[name] - plain.values[name]) /
        ((p.max as number) - (p.min as number));
      expect(share, name).toBeLessThan(simple ? 0.008 : 0.002);
    }
    expect(simplifiedText(r.simplified!).lines).toContain(
      'On the simplified circuit, each transistor has its drain 0.9\u00a0V from its source.',
    );
  });

  it('leaves a diode-connected reference as it is, and its copy carries the reference times the ratio', () => {
    // The cascode mirror's diode-connected devices are read as stated; everything else on the
    // diagonal, exactly as the circuit written out by hand.
    const mirror = sheet('mirrors-bias/cascode-current-mirror.json');
    const r = runSheet({ ...mirror, simplifications: BARE }, tableOf(), undefined, REFS);
    const hand = runSheet(byHand(resolved(mirror)), tableOf(), undefined, REFS);
    expect(r.simplified!.outcome).toBe(hand.solve?.kind === 'settled' ? 'found' : 'not-found');
    for (const [k, v] of Object.entries(solvedValuesIn(hand)))
      expect(r.simplified!.values[k], k).toBeCloseTo(v, 9);
  });

  it('reads only the devices of the block whose entry declares it', () => {
    // The pair solves one param, so a declaration on one block leaves nothing reading each other.
    const doc = atHalfMicron('otas/differential-pair-tail.json');
    const r = runSheet(
      {
        ...doc,
        blocks: doc.blocks!.map((b) => (b.name === 'tail' ? { ...b, simplifications: BARE } : b)),
      },
      tableOf(),
      undefined,
      REFS,
    );
    expect(r.simplified!.declared).toEqual([
      { name: 'no-channel-length-modulation', vds: 'own-gate', at: ['tail'] },
    ]);
    const hand = runSheet(byHand(resolved(doc), 'tail'), tableOf(), undefined, REFS);
    for (const [k, v] of Object.entries(solvedValuesIn(hand)))
      expect(r.simplified!.values[k], k).toBeCloseTo(v, 9);
    expect(r.simplified!.outcome).toBe('found');
  });

  it('leaves the values and the misses to a view that shows them as tables', () => {
    const r = runSheet({ ...fiveT(), simplifications: BARE }, tableOf(), undefined, REFS);
    const all = simplifiedText(r.simplified!).lines;
    const prose = simplifiedText(r.simplified!, { tables: true }).lines;
    expect(all.some((l) => l.startsWith('The simplified circuit has V_tail'))).toBe(true);
    expect(prose.some((l) => l.startsWith('The simplified circuit has V_tail'))).toBe(false);
    expect(prose.some((l) => l.includes('is off by'))).toBe(false);
    expect(prose.every((l) => all.includes(l))).toBe(true);
  });

  it('says on each block how the simplified circuit reads its device', () => {
    const doc = fiveT();
    const plain = runSheet(doc, tableOf(), undefined, REFS);
    expect(plain.blocks!.some((b) => b.simplification !== undefined)).toBe(false);
    const r = runSheet({ ...doc, simplifications: BARE }, tableOf(), undefined, REFS);
    const top = { name: 'no-channel-length-modulation', vds: 'own-gate', at: [] };
    const read = Object.fromEntries(r.blocks!.map((b) => [b.name, b.simplification]));
    expect(read.tail).toEqual({ read: top, diode: false });
    expect(read.ldr).toEqual({ read: top, diode: true });
    // Declared on one block's entry, it covers only that block.
    const pair = atHalfMicron('otas/differential-pair-tail.json');
    const one = runSheet(
      {
        ...pair,
        blocks: pair.blocks!.map((b) => (b.name === 'tail' ? { ...b, simplifications: BARE } : b)),
      },
      tableOf(),
      undefined,
      REFS,
    );
    for (const b of one.blocks!)
      expect(b.simplification?.read?.at ?? null, b.name).toEqual(
        b.name === 'tail' ? ['tail'] : null,
      );
  });

  it('reads the typed drain voltage of a block with the values its parent gives the block', () => {
    const doc = resolved(atHalfMicron('otas/differential-pair-tail.json'));
    const withVx = (set: string): SheetDoc => ({
      ...doc,
      blocks: doc.blocks!.map((b) =>
        b.name === 'tail' && b.doc
          ? {
              ...b,
              params: { ...b.params, VX: set },
              doc: {
                ...b.doc,
                params: [...b.doc.params, { name: 'VX', value: 0.3 }],
                simplifications: [{ name: 'no-channel-length-modulation', vds: 'VX' }],
              },
            }
          : b,
      ),
    });
    const r = runSheet(withVx('0.7'), tableOf(), undefined, REFS);
    expect(r.simplified!.declared).toEqual([
      { name: 'no-channel-length-modulation', vds: 0.7, at: ['tail'] },
    ]);
    expect(r.blocks!.find((b) => b.name === 'tail')!.simplification?.read?.vds).toBe(0.7);
    // A run that solves no simplified circuit says nothing of how it would read a device.
    const held = evaluateSheet(withVx('0.7'), tableOf(), undefined, { cornerCheck: true });
    expect(held.simplified).toBeUndefined();
    expect(held.blocks!.some((b) => b.simplification !== undefined)).toBe(false);
    expect(simplifiedText(r.simplified!).lines).toContain(
      'On the simplified circuit, each transistor in block tail and below has its drain 0.7\u00a0V from its source.',
    );
    // Set from a solved value, the drain voltage would move with the search: refused.
    const moving = validateSheet(withVx('V_tail')).filter((w) => w.rule === 'sheet-simplification');
    expect(moving.map((w) => w.location)).toEqual(['tail']);
    expect(moving[0].message).toContain('"V_tail"');
  });

  it('says where a device read at its own gate voltage leaves its table, and how to fix it', () => {
    // A table whose drain sweep stops below its gate sweep, and an input pair driven hard enough
    // that its gate voltage lies between the two.
    const t = simple
      ? generateDemoDevice({
          vds: { min: 0, max: 0.8, step: 0.05 },
          vsb: { min: 0, max: 0.9, step: 0.05 },
        })
      : generateEkvDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
    const doc = withValues(
      atHalfMicron('otas/differential-pair-tail.json'),
      simple ? { gm_id_in: 5, CM_dc: 1.3 } : { gm_id_in: 2, CM_dc: 1.7 },
    );
    const plain = runSheet(doc, t, undefined, REFS);
    const r = runSheet({ ...doc, simplifications: BARE }, t, undefined, REFS);
    expect(fullOf(r)).toBe(bare(plain));
    expect(r.simplified!.outcome).toBe('not-found');
    const lines = simplifiedText(r.simplified!).lines;
    expect(lines[0]).toBe(
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
    );
    expect(lines[1]).toBe('The engine could not calculate V_tail on the simplified circuit.');
    expect(lines).toContain(
      `At V_tail = 0\u00a0V, transistor in asks for a drain-source voltage of ${simple ? '0.825\u00a0V' : '1.42\u00a0V'}.`,
    );
    expect(lines).toContain('Type a V_DS in that range.');
    for (const l of simplifiedText(r.simplified!).segments)
      expect(standardProblems(l), lineText(l)).toEqual([]);
    expect(lines[lines.length - 1]).toBe('The full circuit is solved apart from this.');
  });

  it('warns of one typed drain voltage over both channel types only where it covers both', () => {
    const doc = resolved(fiveT());
    const typed: SheetSimplification[] = [{ name: 'no-channel-length-modulation', vds: '0.9' }];
    const said = (d: SheetDoc): string[] =>
      validateSheet(d)
        .filter((w) => w.rule === 'sheet-simplification')
        .map((w) => w.location ?? '');
    expect(said({ ...doc, simplifications: typed })).toEqual(['simplifications']);
    // The bare form, and a typed form on one n-channel block entry, read each device right.
    expect(said({ ...doc, simplifications: BARE })).toEqual([]);
    expect(
      said({
        ...doc,
        blocks: doc.blocks!.map((b) => (b.name === 'tail' ? { ...b, simplifications: typed } : b)),
      }),
    ).toEqual([]);
  });

  it('names the simplification, not a diode connection, where a table holds one drain voltage', () => {
    const at = { vds: { min: 0.6, max: 0.6, step: 0.05 } };
    const t = simple
      ? generateDemoDevice({ ...at, vsb: { min: 0, max: 0.9, step: 0.05 } })
      : generateEkvDevice(at);
    const doc = sheet('stages/source-follower.json');
    const r = runSheet({ ...doc, simplifications: BARE }, t, undefined, REFS);
    const own = r.simplified!.items.find((i) => i.kind === 'device' && !i.path.length)!;
    expect(own.status === 'failed' && own.cause.kind).toBe('cannot-evaluate');
    if (own.status !== 'failed' || own.cause.kind !== 'cannot-evaluate') return;
    expect(own.cause.data.bySimplification).toBe(true);
    expect(own.cause.data.reason).not.toContain('diode');
    expect(describeItem(own).lines).toEqual([
      'The device of this sheet cannot be sized.',
      'The table holds only one drain-source voltage, 0.6\u00a0V.',
      'The simplification reads it at a drain voltage equal to its gate voltage.',
    ]);
    expect(lineText(describeItem(own).fix!)).toBe('Type the drain voltage in the simplification.');
    for (const l of describeItem(own).segments)
      expect(standardProblems(l), lineText(l)).toEqual([]);
  });

  it('says the full circuit holds each relation of this sheet where it does', () => {
    // A sheet whose relations the simplification leaves within tolerance on this device.
    const doc = sheet(
      simple ? 'otas/differential-pair-tail.json' : 'stages/cs-amp-diode-load.json',
    );
    const r = runSheet({ ...doc, simplifications: BARE }, tableOf(), undefined, REFS);
    expect(r.simplified!.outcome).toBe('found');
    expect(simplifiedText(r.simplified!).lines).toContain(
      'The full circuit meets its equations at these values too.',
    );
  });

  it('runs no simplified solve at a range end, and changes no range end', () => {
    const doc = atHalfMicron('otas/five-transistor-ota.json');
    const plain = runSheet(doc, tableOf(), undefined, REFS);
    const r = runSheet({ ...doc, simplifications: BARE }, tableOf(), undefined, REFS);
    expect(fullOf(r)).toBe(bare(plain));
    expect(r.rangeEnds?.length).toBeGreaterThan(0);
    for (const e of r.rangeEnds ?? []) expect('simplified' in e).toBe(false);
    expect(r.simplified?.outcome).toBe('found');
  });

  it('refuses a declaration the engine cannot honour, naming each entry', () => {
    const doc = resolved(fiveT());
    const eq = doc.equations[0].name;
    const bad: SheetDoc = {
      ...doc,
      simplifications: [
        'no-such-simplification',
        'no-body-effect',
        { name: 'no-channel-length-modulation', vds: eq },
        'no-channel-length-modulation',
      ] as SheetSimplification[],
      blocks: doc.blocks!.map((b) =>
        b.name === 'tail' && b.doc?.givens
          ? { ...b, doc: { ...b.doc, givens: { ...b.doc.givens, region: 'triode' as const } } }
          : b,
      ),
    };
    const found = validateSheet(bad).filter((w) => w.rule === 'sheet-simplification');
    expect(found.map((w) => (w.about?.kind === 'entry' ? w.about.problem : undefined))).toEqual([
      'unknown-name',
      'not-evaluated',
      'not-typed',
      'triode',
    ]);
    expect(found[0].message).toContain('"no-such-simplification"');
    expect(found[1].message).toContain('"no-body-effect"');
    expect(found[2].message).toContain(`"${eq}"`);
    expect(found[3].message).toContain('transistor "tail"');
    const r = runSheet(bad, tableOf(), undefined, REFS);
    const own = r.items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
    expect(own.status === 'failed' && own.cause.kind === 'not-read' && own.cause.data.entry).toBe(
      'simplification',
    );
    expect(r.verdict?.verdict).not.toBe('feasible');
    // Each finding's own text, on the sheet item it fails, to the message standard.
    const texts = describeItem(own).segments;
    expect(texts.map(lineText)[0]).toBe(
      'The simplification no-such-simplification, declared on the sheet, is not one that the engine knows.',
    );
    for (const l of texts) expect(standardProblems(l), lineText(l)).toEqual([]);
  });

  it('runs no simplified solve where the run holds solved values', () => {
    const doc = { ...fiveT(), simplifications: BARE };
    const r = runSheet(doc, tableOf(), undefined, REFS);
    const held = evaluateSheet(resolved(doc), tableOf(), undefined, {
      imposed: solvedValuesIn(r),
    });
    expect(held.simplified).toBeUndefined();
  });

  it('reports a search the simplified circuit proves has no solution, with both ends read', () => {
    const doc = withValues(atHalfMicron('otas/differential-pair-tail.json'), { CM_dc: 1.75 });
    const r = runSheet({ ...doc, simplifications: BARE }, tableOf(), undefined, REFS);
    const s = r.simplified!;
    expect(s.outcome).toBe('not-found');
    const search = (items: readonly Item[] | undefined): Item =>
      items!.find((i) => i.kind === 'search' && i.name === 'V_tail')!;
    const mine = search(s.items);
    // Without the drain voltage, the input device reads the tail node through its body bias alone,
    // and its table shows the gate voltage rising with it: no solution exists on this circuit.
    expect(mine.status === 'failed' && mine.cause.kind).toBe('no-solution');
    if (mine.status !== 'failed' || mine.cause.kind !== 'no-solution') return;
    expect(mine.cause.data.circuit).toBe('simplified');
    const [lo, hi] = mine.cause.data.ends;
    expect([lo.lhs, hi.lhs].map((v) => Number(v.toFixed(3)))).toEqual(
      simple ? [0.567, 1.647] : [0.563, 1.731],
    );
    expect(lo.stepped ?? hi.stepped).toBeUndefined();
    // The full circuit has its own proof, on its own numbers: the same ones on the simple device, and
    // on the realistic one the high end stepped in.
    expect(r.verdict?.verdict).toBe('infeasible');
    const full = search(r.items);
    expect(full.status === 'failed' && full.cause.kind).toBe('no-solution');
    if (full.status !== 'failed' || full.cause.kind !== 'no-solution') return;
    expect(full.cause.data.circuit).toBeUndefined();
    const ends = full.cause.data.ends;
    if (simple) expect(ends.map((e) => Number(e.lhs.toFixed(3)))).toEqual([0.567, 1.647]);
    else expect(ends.map((e) => e.stepped !== undefined)).toEqual([false, true]);
    const lines = simplifiedText(s).lines;
    expect(lines[0]).toBe(
      'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
    );
    expect(lines[1]).toBe('V_tail has no solution on the simplified circuit.');
    expect(lines).toContain('CM_in minus CM_dc only rises with V_tail, so its size only shrinks.');
    expect(lines).toContain('It is below zero at both ends, so no solution exists.');
    expect(lines).toContain(
      'This proves nothing about the full circuit, which has the couplings this one drops.',
    );
    for (const l of lines) expect(standardProblems(l), l).toEqual([]);
  });
});

describe('the declaration in a stored sheet', () => {
  it('keeps each entry, and records what it cannot keep', () => {
    const lost: string[] = [];
    const doc = sanitizeSheet(
      {
        title: 't',
        params: [],
        equations: [],
        checks: [],
        simplifications: [
          'no-channel-length-modulation',
          'not-a-simplification',
          { name: 'no-channel-length-modulation', vds: 0.9 },
          { name: 'no-channel-length-modulation', vds: 'VDD/2', extra: 1 },
          { name: 'no-channel-length-modulation' },
          7,
        ],
        blocks: [{ name: 'b', ref: 'x', simplifications: 'no-channel-length-modulation' }],
      },
      0,
      lost,
    );
    expect(doc?.simplifications).toEqual([
      'no-channel-length-modulation',
      'not-a-simplification',
      { name: 'no-channel-length-modulation', vds: '0.9' },
      { name: 'no-channel-length-modulation', vds: 'VDD/2' },
      { name: 'no-channel-length-modulation' },
    ]);
    expect([...lost].sort()).toEqual([
      'blocks[0].simplifications',
      'simplifications[3].extra',
      'simplifications[5]',
    ]);
  });
});

describe.each(DEVICES)(
  'the simplified circuit searched one param at a time, on %s',
  (device, tableOf) => {
    const simple = device === 'the simple device';
    /** The repetitions each sheet's group takes on the full circuit, the same from the simplified
     *  values as from the middle of each range. The first three sheets have no group on the full
     *  circuit: their params are searched one at a time, and nothing repeats. */
    const REPETITIONS: Record<string, number | undefined> = {
      'multistage/fd-telescopic-ota.json': undefined,
      'multistage/two-stage-miller-ota.json': undefined,
      'otas/current-mirror-ota.json': undefined,
      // A pair is a search inside a search, which repeats nothing.
      'otas/five-transistor-ota.json': undefined,
      'multistage/two-stage-cascode-comp-ota.json': simple ? 1 : 2,
      'otas/folded-cascode-ota.json': 3,
      'otas/telescopic-cascode-ota.json': 3,
    };
    const ORDERS: Record<string, string[]> = {
      'multistage/fd-telescopic-ota.json': ['V_s', 'V_a', 'V_b'],
      'multistage/two-stage-miller-ota.json': ['V_tail', 'out_share'],
      'multistage/two-stage-cascode-comp-ota.json': ['V_tail', 'out_share', 'V_casco'],
      'otas/five-transistor-ota.json': ['mir_err', 'V_tail'],
      'otas/current-mirror-ota.json': ['V_tail', 'out_share'],
      'otas/folded-cascode-ota.json': ['out_share', 'V_tail', 'V_fold', 'V_c', 'V_fold_r', 'V_c_r'],
      'otas/telescopic-cascode-ota.json': ['out_share', 'V_tail', 'V_a', 'V_b', 'V_ar', 'V_br'],
    };

    it('searches each library sheet whose params read each other in the order the analysis gives', () => {
      for (const [file, order] of Object.entries(ORDERS)) {
        const doc = unwiredSheet(sheet(file));
        const plain = runSheet(doc, tableOf(), undefined, REFS);
        const r = runSheet({ ...doc, simplifications: BARE }, tableOf(), undefined, REFS);
        // The full circuit starts from the simplified values and lands where it lands from the
        // middle of each range: every value within 6 parts in 10 million, the same items, the
        // same verdict, in the same number of repetitions.
        expect(Object.keys(r.values).sort(), file).toEqual(Object.keys(plain.values).sort());
        for (const [k, v] of Object.entries(plain.values))
          expect(Math.abs(r.values[k] - v), `${file} ${k}`).toBeLessThanOrEqual(
            6e-7 * Math.abs(v) + 1e-300,
          );
        expect(
          r.items?.map((i) => [i.kind, i.path, i.name, i.status]),
          file,
        ).toEqual(plain.items?.map((i) => [i.kind, i.path, i.name, i.status]));
        const named = (v: typeof r.verdict) => ({
          verdict: v?.verdict,
          failed: v?.failed.map((f) => [f.kind, f.path, f.name, f.cause.kind]),
        });
        expect(named(r.verdict), file).toEqual(named(plain.verdict));
        const s = r.simplified!;
        expect(s.order, file).toEqual(order);
        expect(s.outcome, file).toBe('found');
        // Which of them are in a group is pinned on its own (see the start sentences).
        expect({ ...s.start, grouped: undefined }, file).toEqual({
          from: doc.params.filter((p) => order.includes(p.name)).map((p) => p.name),
          middle: [],
          settled: true,
          repetitions: REPETITIONS[file],
        });
        // Each one alone: no search on the simplified circuit names a set.
        for (const i of s.items.filter((x) => x.kind === 'search' && !x.path.length)) {
          expect(i.status, `${file} ${i.name}`).toBe('ok');
          expect(
            i.status === 'ok' && i.attributes?.kind === 'search' && i.attributes.settledInSet,
          ).toBe(false);
        }
      }
    });

    it('reports a param it does not find alone, and the one before it that it found', () => {
      const doc = withValues({ ...fiveT(), simplifications: BARE }, { CM_dc: 1.75 });
      const plain = runSheet(withValues(fiveT(), { CM_dc: 1.75 }), tableOf(), undefined, REFS);
      const r = runSheet(doc, tableOf(), undefined, REFS);
      expect(fullOf(r)).toBe(bare(plain));
      expect(r.verdict?.verdict).toBe('undetermined');
      const s = r.simplified!;
      expect(s.outcome).toBe('not-found');
      const at = (n: string): Item => s.items.find((i) => i.kind === 'search' && i.name === n)!;
      // Found first, and it stands: its relation reads the mirror, and nothing of the input pair.
      expect(at('mir_err').status).toBe('ok');
      const tail = at('V_tail');
      expect(tail.status === 'failed' && tail.cause.kind).toBe('none-in-range');
      if (tail.status !== 'failed' || tail.cause.kind !== 'none-in-range') return;
      expect(tail.cause.data.set).toBeUndefined();
      expect(Number(tail.cause.data.ends[1].lhs.toFixed(3))).toBe(simple ? 1.647 : 1.731);
      // Not found here, so the full circuit starts every search from the middle. The pair is a
      // search inside a search, which holds neither member while it searches the other.
      expect(s.start).toEqual({
        from: [],
        middle: ['V_tail', 'mir_err'],
        settled: false,
        grouped: [],
      });
      expect(simplifiedText(s).lines.filter((l) => l.startsWith('On the full circuit'))).toEqual(
        [],
      );
    });

    it('names the simplification that would separate a group that does not settle, and applies none', () => {
      const doc = withValues(loadedAt('br', atHalfMicron('otas/telescopic-cascode-ota.json')), {
        CM_dc: 1.75,
      });
      const r = runSheet(doc, tableOf(), undefined, REFS);
      expect(r.simplified).toBeUndefined();
      // On the simple device, a critical requirement that does not read the values left fails.
      expect(r.verdict?.verdict).toBe(simple ? 'non-compliant' : 'undetermined');
      const tail = r.items!.find((i) => i.kind === 'search' && i.name === 'V_tail')!;
      expect(tail.status === 'failed' && tail.cause.kind).toBe('no-crossing');
      if (tail.status !== 'failed' || tail.cause.kind !== 'no-crossing') return;
      expect(tail.cause.data.set?.map((m) => m.unknown)).toEqual(['V_tail', 'V_ar', 'V_br']);
      expect(tail.cause.data.separatedBy).toEqual(['no-channel-length-modulation']);
      const lines = describeItem(tail).lines;
      expect(lines).toContain(
        'With drain effects ignored and V_DS held at V_GS, the analysis finds them apart.',
      );
      expect(lines).toContain(
        'A simplification declared on the sheet solves that circuit beside this one.',
      );
      for (const l of describeItem(tail).segments)
        expect(standardProblems(l), lineText(l)).toEqual([]);
    });

    it('names it too where one of the group would be calculated and not searched', () => {
      // At the high input, the width of the mirror is fixed, so its gate voltage is found together
      // with the other two. With drain effects ignored, its relation gives it directly.
      const r = runSheet(sheet('otas/current-mirror-ota.json'), tableOf(), undefined, REFS);
      const end = r.rangeEnds!.find((e) => e.name === 'CM_dc=hi')!;
      const tail = end.items!.find((i) => i.kind === 'search' && i.name === 'V_tail')!;
      expect(tail).toMatchObject({
        status: 'failed',
        cause: {
          data: {
            set: [{ unknown: 'V_tail' }, { unknown: 'V_nmir' }, { unknown: 'out_share' }],
            separatedBy: ['no-channel-length-modulation'],
          },
        },
      });
    });

    it('searches nothing where the declarations leave a group together, and names the one that would not', () => {
      const doc = fiveT();
      const onBias: SheetDoc = {
        ...doc,
        blocks: doc.blocks!.map((b) => (b.name === 'bias' ? { ...b, simplifications: BARE } : b)),
      };
      const plain = runSheet(doc, tableOf(), undefined, REFS);
      const r = runSheet(onBias, tableOf(), undefined, REFS);
      expect(fullOf(r)).toBe(bare(plain));
      expect({ ...r.simplified, items: undefined }).toEqual({
        declared: [{ name: 'no-channel-length-modulation', vds: 'own-gate', at: ['bias'] }],
        outcome: 'not-separated',
        items: undefined,
        values: {},
        order: ['V_tail', 'mir_err'],
        together: [['V_tail', 'mir_err']],
        separatedBy: ['no-channel-length-modulation'],
        start: {
          from: [],
          middle: ['V_tail', 'mir_err'],
          settled: true,
          grouped: [],
        },
      });
      const lines = simplifiedText(r.simplified!).lines;
      expect(lines).toEqual([
        'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
        'With the declared simplifications, V_tail and mir_err still read each other.',
        'Declaring drain effects ignored and V_DS held at V_GS on the sheet separates them.',
        'The engine did not search the simplified circuit.',
        'The full circuit is solved apart from this.',
      ]);
      for (const l of simplifiedText(r.simplified!).segments)
        expect(standardProblems(l), lineText(l)).toEqual([]);
    });

    it('takes a proof on the simplified circuit only where the full one has no design and no proof', () => {
      const low = withValues(atHalfMicron('otas/differential-pair-tail.json'), { CM_dc: 1.75 });
      const own = runSheet(low, tableOf(), undefined, REFS).items!;
      const isTail = (i: Item): boolean => i.kind === 'search' && i.name === 'V_tail';
      const proved = own.find(isTail)!;
      if (proved.status !== 'failed' || proved.cause.kind !== 'no-solution')
        throw new Error('no proof');
      const designed = runSheet(fiveT(), tableOf(), undefined, REFS).items!;
      for (const [doc, items] of [
        [fiveT(), designed],
        [low, own],
      ] as const)
        expect(runVerdict(linesOf(doc), items, { simplified: [proved] })).toEqual(
          runVerdict(linesOf(doc), items),
        );
      // The same search with no proof on the full circuit.
      const { cause } = proved;
      const { direction: _shown, ...data } = cause.data;
      const open: Item = { ...proved, cause: noSolutionCause(data, true) };
      const verdict = (simplified: Item) =>
        runVerdict(
          linesOf(low),
          own.map((i) => (isTail(i) ? open : i)),
          { simplified: [simplified] },
        ).verdict;
      expect(verdict(proved)).toMatchObject({
        verdict: 'infeasible',
        circuit: 'simplified',
        decidedBy: [{}],
        failed: [{ kind: 'search', path: [], name: 'V_tail', cause }],
      });
      // A member of a set, searched while the others were held, proves nothing.
      const member: Item = {
        ...proved,
        cause: { ...cause, data: { ...cause.data, set: [data, data] } },
      };
      expect(verdict(member)?.verdict).toBe('undetermined');
      expect(verdict(open)?.verdict).toBe('undetermined');
    });
  },
);

/** Each line of the simplified circuit's report meets the message standard, and one that quotes
 *  a value says which circuit it is about. */
const expectApart = (s: NonNullable<SheetResult['simplified']>): readonly string[] => {
  const { lines, segments } = simplifiedText(s);
  expect(lines).toContain('These values are not the design, which is solved on the full circuit.');
  for (const l of lines.filter((x) => / = \d/.test(x))) expect(l).toMatch(/simplified circuit/);
  for (const l of segments) expect(standardProblems(l), lineText(l)).toEqual([]);
  return lines;
};

describe.each(DEVICES)(
  'the full circuit started from the simplified values, on %s',
  (device, tableOf) => {
    const simple = device === 'the simple device';

    it('decides by the full circuit where both have a solution', () => {
      // On the realistic device, the full circuit has its tail at 0.813 V with the input pair in
      // triode. CM_in only rises with V_tail there, so this is its one solution.
      const doc = withValues({ ...fiveT(), simplifications: BARE }, { CM_dc: 1.58 });
      const r = runSheet(doc, tableOf(), undefined, REFS);
      const s = r.simplified!;
      expect(s.outcome).toBe('found');
      expect(s.values.V_tail).toBeCloseTo(simple ? 0.844 : 0.784, 3);
      expect(s.start?.from).toEqual(['V_tail', 'mir_err']);
      const lines = expectApart(s);
      expect(r.values.V_tail).toBeCloseTo(simple ? 0.855 : 0.813, 3);
      expect(r.verdict?.verdict).toBe('non-compliant');
      // The pair is a search inside a search, which repeats nothing.
      expect(lines.filter((l) => /repetition/.test(l))).toEqual([]);
    });
  },
);

describe('a full circuit with no solution found beside a simplified one that is proved to have none', () => {
  /** The telescopic OTA with its inputs too low for the tail node. */
  const low = withValues(sheet('otas/telescopic-cascode-ota.json'), { CM_dc: 0.3 });
  const run = (d: SheetDoc): SheetResult => runSheet(d, table, undefined, REFS);
  const ignored = (d: SheetDoc): SheetDoc => ({ ...d, simplifications: BARE });

  it('is infeasible, and the result says which circuit is proved', () => {
    const plain = run(low);
    expect(plain.verdict?.verdict).toBe('undetermined');
    const r = run(ignored(low));
    expect(r.verdict).toMatchObject({ verdict: 'infeasible', circuit: 'simplified' });
    expect(r.designPoint).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
    const lines = verdictReason(r.verdict!, r.items);
    expect(lineText(lines[0])).toBe(
      'With drain effects ignored, no value of V_tail makes CM_in equal to CM_dc.',
    );
    expect(lines.slice(-2).map(lineText)).toEqual([
      'Drain effects are ignored here.',
      'With them, the tool found no design and no proof.',
    ]);
    for (const l of lines) expect(standardProblems(l), lineText(l)).toEqual([]);
    // A sweep names the reason in one clause.
    const clause = stopClause(stopOf(r.verdict)!)!;
    expect(lineText(clause)).toBe('with drain effects ignored, V_tail has no solution');
    // The search of the full circuit keeps its own cause, which is no proof.
    const apart = (x: SheetResult): string =>
      fullOf({ ...x, verdict: undefined, designPoint: undefined });
    expect(apart(r)).toBe(apart(plain));
  });

  it('is non-compliant where a critical requirement fails, because that speaks of the full circuit', () => {
    const least = { id: 'least', kind: 'spec', lhs: 'CM_dc', op: '>=', rhs: '0.5' } as const;
    const r = run(ignored({ ...low, checks: [...low.checks, least] }));
    expect(r.verdict).toMatchObject({ verdict: 'non-compliant', failed: [{ name: 'least' }] });
    expect(r.verdict?.circuit).toBeUndefined();
  });

  it.each<[string, (d: SheetDoc) => SheetDoc]>([
    [
      'a mistake in another line',
      (d) => ({ ...d, equations: [...d.equations, { name: 'extra', expr: '2*(3' }] }),
    ],
    [
      'an unknown name',
      (d) => ({ ...d, equations: [...d.equations, { name: 'extra', expr: '2*nowhere' }] }),
    ],
    [
      'a value left to set',
      (d) => ({
        ...d,
        params: d.params.map((p) => (p.name === 'CL' ? ({ ...p, value: undefined } as never) : p)),
      }),
    ],
  ])('stays undetermined with %s', (_what, change) => {
    const r = run(ignored(change(low)));
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.verdict?.circuit).toBeUndefined();
  });
});

describe('a full circuit with no solution found beside a simplified one that has one', () => {
  it('shows both circuits apart where only the simplified one has a solution, and presents no simplified value as the design', () => {
    // On the realistic device, the common mode that the full circuit can take ends below 1.65 V.
    const doc = withValues({ ...fiveT(), simplifications: BARE }, { CM_dc: 1.65 });
    const r = runSheet(doc, ekvTable(), undefined, REFS);
    const s = r.simplified!;
    expect(s.outcome).toBe('found');
    expect(s.values.V_tail).toBeCloseTo(0.838, 3);
    const lines = expectApart(s);
    // Both are said, each about its own circuit, and the verdict is the full circuit's.
    const tail = r.items!.find((i) => i.kind === 'search' && i.name === 'V_tail')!;
    if (tail.status !== 'failed' || tail.cause.kind !== 'no-crossing')
      throw new Error('the full circuit found a tail node');
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(lines).toContain('The full circuit did not find every value.');
    const quoted = new RegExp(s.values.V_tail.toFixed(3).replace('.', '\\.'));
    expect(lines.join(' ')).toMatch(quoted);
    expect(verdictText(r.verdict!).map(lineText).join(' ')).not.toMatch(quoted);
    expect(describeItem(tail).lines.join(' ')).not.toMatch(quoted);
    expect(describeItem(tail).lines.join(' ')).not.toMatch(/simplified/);
    // A member held where it started says so, where that start is the simplified circuit's value.
    const given = [{ name: 'mir_err', value: 0, start: 'simplified' as const }];
    const held: Item = { ...tail, cause: { ...tail.cause, data: { ...tail.cause.data, given } } };
    expect(describeItem(held).lines).toContain(
      'The engine kept mir_err at 0, its value on the simplified circuit, during this search.',
    );
  });
});

describe('the full circuit held at the simplified values, where its wiring allows them', () => {
  // These run on the simple device, where the cases were found.
  const LOADED = { 'otas/telescopic-cascode-ota.json': 'br', 'otas/folded-cascode-ota.json': 'cr' };
  const set = (
    file: keyof typeof LOADED | 'otas/current-mirror-ota.json',
    o: Record<string, number>,
    declared: boolean,
  ): SheetResult => {
    const doc =
      file in LOADED ? loadedAt(LOADED[file as keyof typeof LOADED], sheet(file)) : sheet(file);
    return runSheet(
      withValues(declared ? { ...doc, simplifications: BARE } : doc, o),
      shortTable,
      undefined,
      REFS,
    );
  };
  const failing = (r: SheetResult): string[] =>
    (r.items ?? []).filter((i) => i.status === 'failed').map((i) => i.name);

  it('holds a param at the middle where its simplified value puts its node out of order', () => {
    const file = 'otas/telescopic-cascode-ota.json';
    const at = { CM_dc: 1.2, gm_id_in: 14, L_in: 0.5e-6 };
    const plain = set(file, at, false);
    const r = set(file, at, true);
    const st = r.simplified!.start!;
    // V_a and V_ar take the same value to a tenth of a microvolt, and the tail is compared with
    // the lower one, V_a.
    expect(st.middle).toEqual(['V_tail', 'V_a']);
    expect(st.from).toEqual(['V_b', 'V_ar', 'V_br']);
    expect(st.refused?.map((f) => [f.name, f.side, f.wire])).toEqual([
      ['V_tail', 'above', 'a'],
      ['V_a', 'below', 'tail'],
    ]);
    // The full circuit fails where it fails with nothing declared.
    expect(failing(r)).toEqual(failing(plain));
    const lines = simplifiedText(r.simplified!).lines;
    // V_a and V_b are searched alone on the full circuit, so no sentence says they were held.
    expect(lines).toContain(
      'On the full circuit, V_ar and V_br were kept at their simplified values until found.',
    );
    expect(lines).toContain(
      'On the full circuit, V_tail was kept at the middle of its range until found.',
    );
    expect(lines).toContain(
      'On the simplified circuit, V_tail is 0.557\u00a0V, above node a at 0.523\u00a0V.',
    );
    expect(lines).toContain(
      "The full circuit's wiring puts it below that node, so it was kept at the middle of its range.",
    );
    expect(lines).not.toContain(
      'On the simplified circuit, V_a is 0.523\u00a0V, below node tail at 0.557\u00a0V.',
    );
    for (const l of lines.filter((l) => l.startsWith('On the full circuit,')))
      expect(l).not.toMatch(/\bV_a\b|\bV_b\b/);
    for (const l of simplifiedText(r.simplified!).segments)
      expect(standardProblems(l), lineText(l)).toEqual([]);
  });

  it('holds every member at the middle where the full circuit cannot size a device at the simplified values', () => {
    const file = 'otas/folded-cascode-ota.json';
    const plain = set(file, { CM_dc: 0.6 }, false);
    const r = set(file, { CM_dc: 0.6 }, true);
    const st = r.simplified!.start!;
    expect(st.from).toEqual([]);
    expect(st.unsized?.map((u) => [u.device, u.outside?.quantity])).toEqual([
      ['in', 'vds'],
      ['inr', 'vds'],
    ]);
    // The full circuit fails where it fails with nothing declared.
    expect(failing(r)).toEqual(failing(plain));
    const lines = simplifiedText(r.simplified!).lines;
    expect(lines).toContain(
      'The full circuit cannot size in and inr at these values, so its search did not start from them.',
    );
    expect(lines).toContain(
      'On the full circuit, each member of a group was kept at the middle of its range until found.',
    );
    for (const l of simplifiedText(r.simplified!).segments)
      expect(standardProblems(l), lineText(l)).toEqual([]);
  });

  it('names only members of a group in the start sentences', () => {
    const r = set('otas/telescopic-cascode-ota.json', {}, true);
    const st = r.simplified!.start!;
    // V_a and V_b are searched alone: they are in the data, but no sentence says they were held.
    expect([...st.from, ...st.middle]).toEqual(expect.arrayContaining(['V_a', 'V_b']));
    expect(st.grouped).toEqual(['V_tail', 'V_ar', 'V_br']);
    const held = simplifiedText(r.simplified!).lines.filter((l) =>
      l.startsWith('On the full circuit,'),
    );
    expect(held.length).toBeGreaterThan(0);
    for (const l of held) expect(l).not.toMatch(/\bV_a\b|\bV_b\b/);
  });

  it('names no member of a pair in the start sentences, since a pair holds neither member', () => {
    const r = set('otas/current-mirror-ota.json', {}, true);
    expect(r.simplified!.start!.grouped).toEqual([]);
    const held = simplifiedText(r.simplified!).lines.filter((l) =>
      l.startsWith('On the full circuit,'),
    );
    expect(held).toEqual([]);
  });

  it('claims no relation holds where the held evaluation cannot size a device', () => {
    const r = set('otas/folded-cascode-ota.json', { gm_id_cbp: 7.6, gm_id_in: 14 }, true);
    const s = r.simplified!;
    expect(s.unread?.map((u) => [u.device, u.outside?.quantity])).toEqual([
      ['in', 'vds'],
      ['inr', 'vds'],
    ]);
    const lines = simplifiedText(s).lines;
    expect(lines).not.toContain('The full circuit meets its equations at these values too.');
    expect(lines).toContain('At these values the full circuit cannot size transistor in.');
    expect(lines).toContain('Transistor in asks for a drain-source voltage of 1.3\u00a0V.');
  });
});

describe('a solved value near zero on the simplified circuit', () => {
  /** One device, its current solved so that its transconductance is `gm`, over a current range
   *  wide enough that 1e-6 of its span (1 nA) is larger than the root. */
  const current = (gm: string): SheetDoc => ({
    title: 'a small current',
    polarity: 'n',
    simplifications: BARE,
    params: [
      {
        name: 'I',
        value: 1e-6,
        min: 1e-12,
        max: 1e-3,
        unit: 'A',
        role: 'choice',
        designConstraint: { lhs: 'gm', rhs: gm },
      },
    ],
    equations: [{ name: 'inv', expr: '1/I' }],
    checks: [],
    givens: { L: '1e-6', gm_id: '12', id: 'I', vds: '0.9' },
  });

  it('is shown as found where zero lies outside the range searched, and the full circuit starts there', () => {
    const r = runSheet(current('6e-9'), table, undefined, REFS);
    const s = r.simplified!;
    expect(s.outcome).toBe('found');
    const item = s.items.find((i) => i.kind === 'search' && i.name === 'I')!;
    const landed =
      item.status === 'ok' && item.attributes?.kind === 'search' && item.attributes.value;
    // The root is 6e-9 / 12 = 500 pA, below 1e-6 of the span of the range. The range stays clear
    // of zero, so the search resolves the root to 1e-6 of its own value.
    expect(Math.abs((landed as number) / 5e-10 - 1)).toBeLessThanOrEqual(1e-6);
    expect(landed).toBeLessThan(1e-6 * (1e-3 - 1e-12));
    // Zero is no current the range holds, so the report shows the root as found.
    expect(s.values.I).toBe(landed);
    expect(simplifiedText(s).lines).toContain('The simplified circuit has I = 500\u00a0pA.');
    // The full circuit starts from that root and sizes the device there; every relation holds.
    expect(s.start?.from).toEqual(['I']);
    expect(s.unread).toBeUndefined();
    expect(simplifiedText(s).lines).toContain(
      'The full circuit meets its equations at these values too.',
    );
    expect(r.values.I).toBeCloseTo(5e-10, 11);
    expect((r.values.inv as number) * (r.values.I as number)).toBeCloseTo(1, 9);
  });
});

describe('the simplification a declaration list declares', () => {
  it('is its first one the engine evaluates, bare or typed', () => {
    expect(firstSimplification(undefined)).toBeUndefined();
    expect(firstSimplification([])).toBeUndefined();
    expect(firstSimplification(['not-evaluated'])).toBeUndefined();
    expect(firstSimplification(['not-evaluated', 'no-channel-length-modulation'])).toEqual({
      name: 'no-channel-length-modulation',
      form: 'bare',
    });
    expect(
      firstSimplification([{ name: 'no-channel-length-modulation', vds: '0.9' }, ...BARE]),
    ).toEqual({ name: 'no-channel-length-modulation', form: 'typed', vds: '0.9' });
  });
});
