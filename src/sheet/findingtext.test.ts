// What a finding's text carries: every number in engineering notation with its unit, never the
// float the engine computed, and, for a finding that leaves a verdict undetermined or withholds a
// value, the change the designer makes, built from the finding's data.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { generateDemoDevice } from '../demo';
import type { DeviceTable } from '../types';
import { REFS, loadLibrary, sheet, table } from './library.fixtures';
import {
  evaluateSheet,
  inWordsOfCause,
  resolveSheetRefs,
  runSheet,
  tellsFinding,
  validateSheet,
} from './index';
import { EXAMPLES } from './examples';
import {
  describe as describeItem,
  findingLines,
  fixOf,
  lineText,
  missedTargets,
  tightestBrief,
  uncalculatedTargets,
  standardProblems,
  verdictText,
} from './describe';
import { marginText, quantityText, rangeText, residualText } from './quantity';
import { incompleteOn, type Item } from './states';
import {
  cloneDoc,
  MAX_BLOCK_DEPTH,
  stands,
  type SheetBlock,
  type SheetDoc,
  type SheetResult,
} from './types';

/** How an advice line opens: the verbs the finding texts advise a change with. */
const ADVISES = /^(Change|Load|Widen|Move|Raise|Narrow|Declare|Type|Give|Set|Rewrite) /;

/** A float as the engine computes it: six or more decimals, or an exponent. */
const RAW = /\d\.\d{6,}|\de[-+]?\d/;

const DEVICES = [
  ['the library table', table],
  ['the EKV table', ekvTable()],
] as const;

/** Every library sheet run on both test devices, with its design point and its range ends. */
const RUNS: { what: string; res: SheetResult }[] = loadLibrary().flatMap(({ file, doc }) =>
  DEVICES.map(([dn, t]) => ({ what: `${file} on ${dn}`, res: runSheet(doc, t, undefined, REFS) })),
);

/** Each list a run gives, with the design point's list beside it for a range end's pointers. */
const lists = (res: SheetResult): { where: string; items: readonly Item[] }[] => [
  { where: 'design point', items: res.items ?? [] },
  ...(res.rangeEnds ?? []).map((e) => ({ where: `range end ${e.name}`, items: e.items ?? [] })),
];

/** The first block of a sheet that is on nodes of its own. */
const placed = (d: SheetDoc): SheetBlock =>
  (d.blocks ?? []).find((b) => b.nodes !== undefined) as SheetBlock;

/** Every string anywhere in a value: the result's messages, notes, warnings and errors. */
function strings(x: unknown, path: string, out: [string, string][]): [string, string][] {
  if (typeof x === 'string') out.push([path, x]);
  else if (Array.isArray(x)) x.forEach((y, i) => strings(y, `${path}[${i}]`, out));
  else if (x && typeof x === 'object')
    for (const [k, y] of Object.entries(x)) strings(y, `${path}.${k}`, out);
  return out;
}

describe('numbers in finding text', () => {
  it('quotes a value, a range and a residual in engineering notation with the unit', () => {
    expect(quantityText(0.300000143051, 'V')).toBe('0.3\u00a0V');
    expect(quantityText(0.517586402322)).toBe('0.518');
    expect(rangeText(1e-6, 1e-4, 'A')).toBe('[1\u00a0µA, 100\u00a0µA]');
    // An upper end that three digits would read as the lower one takes a fourth.
    expect(rangeText(0.3, 0.3004, 'V')).toBe('[0.3\u00a0V, 0.3004\u00a0V]');
    expect(residualText(-0.4422)).toBe('−0.442');
    // A unitless value never takes an SI prefix: a tiny one takes an exponent.
    expect(residualText(1e-9)).toBe('1e-9');
  });

  it('writes a margin in one form: whole percents, and the first digit below half a percent', () => {
    expect(marginText(-0.617)).toBe('−62\u00a0%');
    expect(marginText(0.3)).toBe('+30\u00a0%');
    expect(marginText(-0.0022)).toBe('−0.2\u00a0%');
    expect(marginText(0.00096)).toBe('+0.1\u00a0%');
    expect(marginText(-2e-16)).toBe('−<0.0001\u00a0%');
    expect(marginText(2e4)).toBe('—');
  });

  it('carries no raw float over every library sheet on both devices, at the design point and the range ends', () => {
    const hits: string[] = [];
    for (const { what, res } of RUNS) {
      for (const [path, s] of strings(res, 'result', []))
        if (RAW.test(s)) hits.push(`${what} ${path}: ${s}`);
      for (const { where, items } of lists(res))
        for (const item of items) {
          const f = describeItem(item, [], { list: items, design: res.items });
          for (const s of [f.name, ...f.lines, f.fixText ?? ''])
            if (RAW.test(s)) hits.push(`${what} ${where} ${item.name}: ${s}`);
          // A fix is one sentence a reader acts on: it meets the text standard.
          if (f.fix)
            for (const p of standardProblems(f.fix))
              hits.push(`${what} ${where} ${item.name} fix (${p}): ${f.fixText}`);
        }
      for (const v of [res.verdict, ...(res.rangeEnds ?? []).map((e) => e.verdict)])
        for (const l of v ? verdictText(v) : [])
          if (RAW.test(lineText(l))) hits.push(`${what} verdict: ${lineText(l)}`);
    }
    expect(hits).toEqual([]);
  });
});

describe('the fix a finding names', () => {
  /** The undetermined finding kinds whose data name no change, and why. Each is a kind the
   *  library produces; a new one fails the next test until it has a fix or a reason here. */
  const NO_FIX: Readonly<Record<string, string>> = {};

  it('is named for each finding the library produces that leaves a value or a verdict undetermined', () => {
    const missing = new Map<string, string>();
    const seen = new Set<string>();
    for (const { what, res } of RUNS)
      for (const { where, items } of lists(res))
        for (const item of items) {
          if (item.status === 'ok' || (item.status === 'failed' && item.cause.kind === 'fails'))
            continue;
          const kind = item.status === 'failed' ? item.cause.kind : 'withheld';
          seen.add(kind);
          const f = describeItem(item, [], { list: items, design: res.items });
          if (!f.fixText && !(kind in NO_FIX))
            missing.set(
              `${kind} ${item.kind} ${item.name}`,
              `${what}, ${where}: ${f.lines.join(' ')}`,
            );
        }
    expect([...missing]).toEqual([]);
    // The library does produce such findings: the test is not passing on an empty set.
    expect(seen.size).toBeGreaterThan(0);
  });
  it('gives the text without its advice where it names the fix, so the fix reads once', () => {
    let advised = 0;
    for (const { what, res } of RUNS)
      for (const { where, items } of lists(res))
        for (const item of items) {
          const f = describeItem(item, [], { list: items, design: res.items });
          if (!f.fixText) {
            expect(f.bodyLines, `${what}, ${where}: ${item.name}`).toEqual(f.lines);
            continue;
          }
          // The body drops only lines of the text, and never the fix's own words.
          expect(f.bodyLines.every((l) => f.lines.includes(l))).toBe(true);
          expect(f.bodyLines, `${what}, ${where}: ${item.name}`).not.toContain(f.fixText);
          // Nor any line that advises a change, which would read beside the fix a second time.
          for (const l of f.bodyLines)
            expect(l, `${what}, ${where}: ${item.name}`).not.toMatch(ADVISES);
          if (f.bodyLines.length < f.lines.length) advised++;
          // A reader's lines end on the fix, which they give once.
          const shown = findingLines(f).map(lineText);
          expect(shown[shown.length - 1]).toBe(f.fixText);
          expect(shown.filter((l) => l === f.fixText)).toHaveLength(1);
        }
    // The library does produce a finding whose text carried its own advice.
    expect(advised).toBeGreaterThan(0);
  });
});

describe('the fix, kind by kind, on a table whose drain voltages start at 0.3 V', () => {
  // The device the browser tests load: a library sheet that asks for a drain voltage below 0.3 V
  // reads its device beyond the table, which the two devices above never do.
  const short = generateDemoDevice({
    vds: { min: 0.3, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.3 },
  });
  const run = (path: string): SheetResult => runSheet(sheet(path), short, undefined, REFS);
  /** The first item, in the design point's list or a range end's, that is not ok and matches,
   *  with the list it is read in. */
  const find = (
    res: SheetResult,
    match: (i: Item) => boolean,
  ): { item: Item; items: readonly Item[] } => {
    for (const { items } of lists(res)) {
      const item = items.find((i) => i.status !== 'ok' && match(i));
      if (item) return { item, items };
    }
    throw new Error('no such item');
  };
  /** The fix of that item. */
  const fixOfItem = (res: SheetResult, match: (i: Item) => boolean): string | undefined => {
    const { item, items } = find(res, match);
    return describeItem(item, [], { list: items, design: res.items }).fixText;
  };
  const failed = (kind: string, name: string) => (i: Item) =>
    i.status === 'failed' && i.cause.kind === kind && i.name === name;

  it('a given the table does not reach: change the given, or load a table that reaches it', () => {
    expect(fixOfItem(run('stages/sampling-switch.json'), failed('outside-table', 'givens'))).toBe(
      'Change vds_test, or load a table of the device of this sheet that holds a drain-source voltage of 50\u00a0mV.',
    );
  });

  it('a search stepped in because a transistor left its table: a table that reaches past its end', () => {
    expect(fixOfItem(run('otas/current-mirror-ota.json'), failed('no-crossing', 'V_tail'))).toBe(
      'Load a table of transistor tail that holds drain-source voltages below 0.3\u00a0V.',
    );
  });

  it('a search past the wiring’s range: only the table, since the circuit can put the node nowhere else', () => {
    expect(fixOfItem(run('otas/five-transistor-ota.json'), failed('no-crossing', 'V_tail'))).toBe(
      'Load a table of transistor tail that holds drain-source voltages below 0.3\u00a0V.',
    );
  });

  it('a set whose members read each other: the simplification that finds them apart', () => {
    expect(
      fixOfItem(run('otas/telescopic-cascode-ota.json'), failed('cannot-evaluate', 'V_tail')),
    ).toBe(
      'Declare drain effects ignored and V_DS held at V_GS on the sheet, so that the engine solves that circuit first.',
    );
  });

  it('never asks the designer to declare a simplification the sheet already declares', () => {
    const doc = sheet('otas/telescopic-cascode-ota.json');
    const declared = runSheet(
      { ...doc, simplifications: ['no-channel-length-modulation'] },
      short,
      undefined,
      REFS,
    );
    const fixes = lists(declared).flatMap(({ items }) =>
      items
        .filter((i) => i.status !== 'ok')
        .map((i) => describeItem(i, [], { list: items, design: declared.items }).fixText ?? ''),
    );
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.filter((f) => f.startsWith('Declare drain effects ignored'))).toEqual([]);
  });

  it('names no declaration for a set inside a block, where none changes how the set is solved', () => {
    // A block's searches never start from the simplified circuit, and a declaration on the parent
    // or on the block's entry may already cover it: the fix names none, wherever one is declared.
    const ota = sheet('otas/telescopic-cascode-ota.json');
    const top = (over: object, entry: object = {}) =>
      runSheet(
        {
          title: 'top',
          polarity: 'n',
          params: [{ name: 'k', value: 1 }],
          equations: [],
          checks: [],
          blocks: [{ name: 'ota', doc: ota, ...entry }],
          ...over,
        },
        short,
        undefined,
        REFS,
      );
    for (const res of [
      top({}),
      top({ simplifications: ['no-channel-length-modulation'] }),
      top({}, { simplifications: ['no-channel-length-modulation'] }),
    ]) {
      const texts = lists(res).flatMap(({ items }) =>
        items
          .filter((i) => i.status !== 'ok')
          .map((i) => describeItem(i, [], { list: items, design: res.items })),
      );
      expect(texts.length).toBeGreaterThan(0);
      expect(texts.filter((f) => f.fixText?.startsWith('Declare'))).toEqual([]);
      expect(
        texts.flatMap((f) => f.lines).filter((l) => /simplification declared/.test(l)),
      ).toEqual([]);
    }
  });

  it('names none where the points a search tried fail on different transistors: no one change is shown to clear them', () => {
    const { item, items } = find(
      run('otas/gain-boosted-cascode-ota.json'),
      failed('cannot-evaluate', 'V_tail'),
    );
    const text = describeItem(item, [], { list: items });
    expect(text.fixText).toBeUndefined();
    // Its own lines say why: the points tried fail on more than one part.
    expect(text.lines.join(' ')).toMatch(
      /At V_tail = .*transistor \w+ asks .*At V_tail = .*transistor \w+ asks/,
    );
  });

  it('a value withheld on a failed search takes that search’s fix', () => {
    const res = run('otas/current-mirror-ota.json');
    const { item: withheld, items } = find(
      res,
      (i) => i.status === 'withheld' && i.on.some((r) => r.name === 'V_tail'),
    );
    expect(describeItem(withheld, [], { list: items }).fixText).toBe(
      'Load a table of transistor tail that holds drain-source voltages below 0.3\u00a0V.',
    );
    // Without the list it reads, a withheld item names no fix rather than a guess.
    expect(describeItem(withheld).fix).toBeUndefined();
  });
});

describe('the fix, from a sheet’s own statements', () => {
  it('a name the sheet does not define: define it, or change what reads it', () => {
    const res = runSheet(
      {
        title: 'bogus',
        polarity: 'n',
        params: [{ name: 'gm', value: 1e-3 }],
        equations: [{ name: 'Av', expr: 'gm * bogus' }],
        checks: [{ id: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: '10' }],
      },
      table,
    );
    const items = res.items ?? [];
    const av = items.find((i) => i.name === 'Av' && i.status === 'failed') as Item;
    expect(av).toBeDefined();
    expect(describeItem(av, [], { list: items }).fixText).toBe('Define bogus, or change Av.');
  });

  /** The text of each item of a sheet that failed for its own statements, by where the item is. */
  const statements = (edit: (d: SheetDoc) => void): Record<string, string[]> => {
    const doc = cloneDoc(sheet('stages/cascode-cs-amp.json'));
    edit(doc);
    const items = runSheet(doc, table, undefined, REFS).items ?? [];
    return Object.fromEntries(
      items
        .filter((i) => i.status === 'failed' && i.kind !== 'requirement')
        .map((i) => [
          [...i.path, i.name].filter(Boolean).join('.'),
          findingLines(describeItem(i, [], { list: items })).map(lineText),
        ]),
    );
  };
  it('a key that no format reads: what holds it, and the key to write in its place', () => {
    let name = '';
    const said = statements((d) => {
      name = placed(d).name;
      Object.assign(placed(d), { wiring: { g: 'x' } });
    });
    expect(said[name]).toEqual([
      `Block ${name} has the key wiring, and no sheet format reads it.`,
      `Write the nodes of block ${name} under the key nodes, and remove wiring.`,
    ]);
  });

  it('a key of a later format than the sheet states: the format to state, not a missing name', () => {
    const said = statements((d) => {
      delete d.formatVersion;
    });
    expect(Object.keys(said).length).toBeGreaterThan(1);
    for (const lines of Object.values(said)) {
      expect(lines[0]).toMatch(/ has the key \w+, and only format version 2 reads it\.$/);
      expect(lines.slice(1)).toEqual([
        'The sheet gives no format version.',
        'Set the key formatVersion of the sheet to 2.',
      ]);
    }
  });

  it('a node voltage on a name that nothing uses: the name to correct', () => {
    const said = statements((d) => {
      d.levels = { ...(typeof d.levels === 'object' ? d.levels : {}), nowhere: '0.4' };
    });
    expect(said['']).toEqual([
      'The statements of the sheet do not determine one design.',
      'The sheet imposes a voltage on node nowhere, but no terminal, component or port names it.',
      'Correct the name nowhere, or remove its voltage.',
    ]);
  });

  it('two nodes that one terminal names each: a fix after each one', () => {
    const said = statements((d) => {
      Object.assign(placed(d).nodes as object, { d: 'gnd2' });
    })[''];
    const fixes = said.filter((l) => l.startsWith('Correct the name '));
    expect(fixes).toHaveLength(2);
    for (const fix of fixes) {
      const node = /^Correct the name (\w+),/.exec(fix)![1];
      const own = said.indexOf(`Only one terminal names node ${node}.`);
      expect(own).toBeGreaterThan(0);
      expect(said.indexOf(fix)).toBeGreaterThan(own);
    }
    expect(said.indexOf(fixes[0])).toBeLessThan(
      said.lastIndexOf(said.filter((l) => l.startsWith('Only one'))[1]),
    );
  });

  it('a statement the netlist check refuses: its own words, not that there is a problem', () => {
    const said = statements((d) => {
      Object.assign(d, { feedback: { out: 'nope' } });
    })[''];
    expect(said.join(' ')).toContain('nope');
    expect(said.join(' ')).not.toContain('reports a problem');
  });

  it('names none for a check that fails: which requirement to relax is the designer’s choice', () => {
    const fails = RUNS.flatMap(({ res }) => res.items ?? []).find(
      (i) => i.status === 'failed' && i.cause.kind === 'fails',
    ) as Extract<Item, { status: 'failed' }>;
    expect(fails).toBeDefined();
    expect(fixOf(fails.cause, fails)).toBeUndefined();
  });
});

describe('a check that reads a value the run did not find', () => {
  // The 5T OTA at the top of its common-mode range, on a table whose drain voltages start at
  // 0.3 V: the tail node's search leaves its table, the end is undetermined, and every check reads
  // a value that follows from it.
  const short = generateDemoDevice({
    vds: { min: 0.3, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.3 },
  });
  const res = runSheet(sheet('otas/five-transistor-ota.json'), short, undefined, REFS);
  const end = res.rangeEnds?.find((e) => e.name === 'CM_dc=hi');

  it('names the search each check follows from, not a generic reason', () => {
    expect(end?.verdict?.verdict).toBe('undetermined');
    const na = (end?.checks ?? []).filter((c) => c.status === 'na');
    expect(na.length).toBeGreaterThan(0);
    for (const c of na)
      expect(c.detail).toBe('Not calculated, because the engine found no solution for V_tail.');
  });

  it('does not call a declared name undefined, and says so of a name nothing declares', () => {
    const messages = (end?.warnings ?? []).map((w) => w.message);
    // The search says that it was not found, and nothing that reads it is a finding of its own.
    expect(messages.filter((m) => m.startsWith('No value of V_tail '))).toHaveLength(1);
    expect(messages.some((m) => m.includes('Av') || m.includes('gm_pair'))).toBe(false);
    expect(messages.some((m) => /not define/.test(m))).toBe(false);
    const typo = runSheet(
      {
        title: 'typo',
        polarity: 'n',
        params: [{ name: 'gm', value: 1e-3 }],
        equations: [{ name: 'Av', expr: 'gm * bogus' }],
        checks: [{ id: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: '10' }],
      },
      table,
    );
    // A name nothing declares is the structure gate's finding, before the evaluation.
    expect(typo.warnings.map((w) => w.message)).toContain(
      'Nothing defines bogus, which Av reads. Define bogus, or change Av.',
    );
    expect(typo.checks[0].detail).toBe(
      'Not calculated, because the statements do not determine Av.',
    );
  });
});

describe('a run that gives no design', () => {
  /** The library sheet `path` with every reference in place, changed by `edit`. */
  const broken = (path: string, edit: (d: SheetDoc) => void): SheetDoc => {
    const d = cloneDoc(resolveSheetRefs(sheet(path), REFS).doc);
    edit(d);
    return d;
  };
  const block = (d: SheetDoc, name: string): SheetBlock => d.blocks!.find((b) => b.name === name)!;
  /** Whether every device, search and block of a run has its number. */
  const designed = (r: SheetResult): boolean =>
    incompleteOn(r.items ?? []).every((i) => i.kind === 'value');
  const errorsOf = (d: SheetDoc): string[] => {
    const r = runSheet(d, table);
    expect(designed(r)).toBe(false);
    expect(stands(r)).toBe(false);
    return r.warnings.filter((w) => w.severity === 'error').map((w) => `${w.rule} ${w.location}`);
  };

  it('lists an error, on the finding that the others follow from', () => {
    // Every error of this evaluation follows from the structure of the sheet.
    const noDrain = broken('stages/cs-amp-diode-load.json', (d) => {
      delete (block(d, 'in').doc!.givens as { vds?: string }).vds;
    });
    expect(errorsOf(noDrain)).toEqual(['sheet-structure levels.vdd']);
    // The search that failed is one of three searched together, and only the first is reported.
    const noInput = broken('multistage/two-stage-cascode-comp-ota.json', (d) => {
      const casc = block(d, 'casc');
      casc.params = { ...casc.params, gx: '1/0' };
    });
    expect(errorsOf(noInput)).toEqual(['sheet-solve V_casco']);
  });

  it('never stands, whichever given of whichever device is taken away', () => {
    for (const path of ['stages/cs-amp-diode-load.json', 'otas/five-transistor-ota.json']) {
      const whole = resolveSheetRefs(sheet(path), REFS).doc;
      for (const b of whole.blocks ?? [])
        for (const g of Object.keys(b.doc?.givens ?? {})) {
          const r = runSheet(
            broken(path, (d) => {
              delete (block(d, b.name).doc!.givens as unknown as Record<string, unknown>)[g];
            }),
            table,
          );
          if (!designed(r)) expect(stands(r), `${path} ${b.name} ${g}`).toBe(false);
        }
    }
  });
});

describe('the tightest requirement of a design that holds', () => {
  it("reads as a clause the label never opens, with the sides in the reader's unit", () => {
    const line = tightestBrief(
      { op: '<=', lhs: 0.0159, rhs: 0.02, marginPct: 0.2 },
      { kind: 'requirement', path: [], name: 'offset-spec' },
      (v) => `${(v * 1e3).toFixed(1)}\u00a0mV`,
    );
    expect(lineText(line)).toBe(
      'the tightest is offset-spec, 15.9\u00a0mV against at most 20.0\u00a0mV, margin +20\u00a0%',
    );
    // The name is a segment the reader shows by the check's label.
    expect(line.some((seg) => seg.ref?.name === 'offset-spec')).toBe(true);
  });

  it('names the end of the range it is tightest at, and says where it fails there', () => {
    const at = (marginPct: number) =>
      lineText(
        tightestBrief(
          { op: '>=', lhs: 40 * (1 + marginPct), rhs: 40, marginPct },
          { kind: 'requirement', path: [], name: 'gain-spec' },
          (v) => v.toFixed(1),
          'CM_dc = 1.35 V',
        ),
      );
    expect(at(0.05)).toBe(
      'the tightest is gain-spec at CM_dc = 1.35 V, 42.0 against at least 40.0, margin +5\u00a0%',
    );
    expect(at(-0.05)).toBe(
      'the gain-spec fails at CM_dc = 1.35 V, 38.0 against at least 40.0, margin −5\u00a0%',
    );
  });
});

describe('the advisory targets in a headline', () => {
  const target = (name: string, lhs: number, rhs: number, at?: string, path: string[] = []) => ({
    ref: { kind: 'requirement' as const, path, name },
    fails: { text: { lhs: name, op: '>=' as const, rhs: 'limit' }, lhs, rhs },
    ...(at === undefined ? {} : { at }),
  });
  const side = (_of: unknown, v: number): string => `${v} Hz`;
  const gbw = target('GBW', 8, 100);
  const room = target('headroom', 1, 2, 'CM = 1.35 V');
  const text = (missed: (typeof gbw)[], also?: boolean): string =>
    lineText(missedTargets(missed, side, also));

  it('names one with its value, its limit and the end where it is missed', () => {
    expect(text([gbw])).toBe('GBW misses its advisory target: 8 Hz against at least 100 Hz');
    expect(text([room])).toBe(
      'headroom misses its advisory target at CM = 1.35 V: 1 Hz against at least 2 Hz',
    );
  });

  it('names two after their count, and of more only the first', () => {
    expect(text([gbw, room])).toBe(
      '2 advisory targets are missed: GBW, 8 Hz against at least 100 Hz, and headroom at CM = 1.35 V',
    );
    expect(text([gbw, room, target('noise', 1, 3)])).toBe(
      '3 advisory targets are missed; the worst is GBW, 8 Hz against at least 100 Hz',
    );
    expect(text([])).toBe('');
  });

  it('reads as a sentence of its own after one that names a failure', () => {
    expect(text([gbw], true)).toBe(
      'an advisory target is missed too: GBW, 8 Hz against at least 100 Hz',
    );
    expect(text([gbw, room], true)).toBe(
      '2 advisory targets are missed too: GBW, 8 Hz against at least 100 Hz, and headroom at CM = 1.35 V',
    );
  });

  it('names each one that gives no number', () => {
    expect(lineText(uncalculatedTargets([gbw]))).toBe('the advisory target GBW is not calculated');
    expect(lineText(uncalculatedTargets([gbw, room]))).toBe(
      'the advisory targets GBW and headroom at CM = 1.35 V are not calculated',
    );
  });
});

describe('the verdict over a block that cannot be read', () => {
  const ota = sheet('otas/five-transistor-ota.json');
  const withBlock = (name: string, change: object) => ({
    ...ota,
    blocks: ota.blocks?.map((b) => (b.name === name ? { ...b, ...change } : b)),
  });

  it('names a block with no sheet, and nothing that only follows from it', () => {
    const res = runSheet(
      withBlock('ldr', { ref: 'nope/missing', doc: undefined }),
      table,
      undefined,
      REFS,
    );
    const lines = verdictText(res.verdict!).map(lineText);
    expect(lines).toEqual([
      'The verdict is undetermined, because the engine cannot read block ldr.',
    ]);
  });

  it('withholds what a block with no sheet would provide, so what reads it waits on it', () => {
    const res = runSheet(
      withBlock('ldr', { ref: 'nope/missing', doc: undefined }),
      table,
      undefined,
      REFS,
    );
    expect(res.withheld?.ldr__gm).toBe('ldr');
    const gm = res.items?.find(
      (i) => i.kind === 'value' && i.path.length === 0 && i.name === 'gm_pair',
    );
    expect(gm?.status).toBe('withheld');
  });

  it("makes a parent's own givens and holds that read a block with no table wait on it", () => {
    // The cascode's device carries the input block's current (givens id = cs__id), and its node's
    // hold reads that device's vgs: with no table for the input block, both wait on it.
    const d = EXAMPLES.find((x) => x.title === 'NMOS cascode (gain-boosted output)')!;
    const doc = {
      ...d,
      blocks: d.blocks?.map((b) => (b.name === 'cs' ? { ...b, device: 'not-loaded' } : b)),
    };
    const res = runSheet(doc, table);
    expect(res.verdict?.failed.map((f) => [f.kind, f.path.join('.'), f.cause.kind])).toEqual([
      ['sheet', 'cs', 'not-read'],
    ]);
    expect(
      res.items?.filter((i) => i.status === 'failed' && i.cause.kind === 'cannot-evaluate'),
    ).toEqual([]);
  });

  it('lists the device that cannot be sized, and not the hold that reads it', () => {
    const d = EXAMPLES.find((x) => x.title === 'NMOS cascode (gain-boosted output)')!;
    const res = runSheet(d, generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } }));
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      'The device of this sheet cannot be sized. The table has no column for the source-body ' +
        'voltage, so it holds only 0\u00a0V. The sheet asks for a source-body voltage of ' +
        '0.3\u00a0V. Load a table that holds a source-body voltage of 0.3\u00a0V.',
    ]);
    // The hold keeps its item, which says why it has no number.
    expect(res.items?.find((i) => i.name === 'V_x')?.status).toBe('failed');
  });

  it('lists the block that cannot be sized, and not the hold that waits on it through the device', () => {
    const d = EXAMPLES.find((x) => x.title === 'NMOS cascode (gain-boosted output)')!;
    const doc = {
      ...d,
      blocks: d.blocks?.map((b) => (b.name === 'cs' ? { ...b, device: 'no-vds' } : b)),
    };
    const res = runSheet(doc, table, (b) => (b === 'no-vds' ? generateDemoDevice() : undefined));
    const errors = res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Transistor cs cannot be sized\. /);
    // The hold reads the device of the sheet, which waits on the block, so its record names the block.
    expect(res.items?.find((i) => i.name === 'V_x')).toMatchObject({
      status: 'failed',
      cause: { data: { by: { kind: 'device', path: ['cs'] } } },
    });
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because transistor cs cannot be sized.',
    ]);
  });

  it('names a held value whose relation waits on the value itself, or on another held value', () => {
    const held = (params: SheetDoc['params'], equations: SheetDoc['equations']): SheetDoc => ({
      title: 'held',
      nodes: 'none',
      description: '',
      polarity: 'n',
      formatVersion: 2,
      params,
      equations,
      checks: [],
    });
    const x = { name: 'X', value: 0.2, unit: 'V', min: 0, max: 0.4 };
    const y = { name: 'Y', value: 0.1, unit: 'V', min: 0, max: 0.4 };
    const said = (doc: SheetDoc): string[] =>
      verdictText(runSheet(doc, table, () => table).verdict!).map(lineText);
    expect(said(held([{ ...x, hold: 'X + a' }], [{ name: 'a', expr: 'sqrt(-X)' }]))).toEqual([
      'The verdict is undetermined, because the engine could not calculate X.',
    ]);
    expect(
      said(
        held(
          [
            { ...x, hold: 'X + b' },
            { ...y, hold: 'Y + c' },
          ],
          [
            { name: 'b', expr: 'sqrt(-Y)' },
            { name: 'c', expr: 'b + X' },
          ],
        ),
      ).join(' '),
    ).toMatch(/could not calculate [XY]/);
  });

  it('withholds a solved param whose relation reads such a block, and what reads that param', () => {
    const d = EXAMPLES.find((x) => x.title === 'NMOS cascode (gain-boosted output)')!;
    const doc = {
      ...d,
      params: [
        ...d.params,
        {
          name: 'yy',
          value: 1,
          min: 0.01,
          max: 100,
          designConstraint: { lhs: 'yy*cs__gm', rhs: '1e-3' },
        },
        // A second solved param that reads the first through an equation: deferred behind it.
        { name: 'zz', value: 1, min: 0, max: 10, designConstraint: { lhs: 'zz - Ey', rhs: '1' } },
      ],
      equations: [...d.equations, { name: 'Ey', expr: 'yy*2' }],
      blocks: d.blocks?.map((b) => (b.name === 'cs' ? { ...b, device: 'not-loaded' } : b)),
    };
    const res = runSheet(doc, table);
    const item = (n: string) => res.items?.find((i) => i.path.length === 0 && i.name === n);
    expect(item('yy')).toMatchObject({
      kind: 'search',
      status: 'withheld',
      on: [{ path: ['cs'] }],
    });
    expect(item('Ey')).toMatchObject({ status: 'withheld', on: [{ path: ['cs'] }] });
    expect(item('zz')).toMatchObject({
      kind: 'search',
      status: 'withheld',
      on: [{ path: ['cs'] }],
    });
    expect(res.verdict?.failed.map((f) => f.path.join('.'))).toEqual(['cs']);
  });

  it('withholds a reader on the block, for every reason a block is not evaluated', () => {
    // One case for each reason evalBlocks withholds a block's outputs on it: the solve must see the
    // same blocks as not evaluated (someBlockUnread), or the reader is searched on nothing.
    const child: SheetDoc = {
      title: 'child',
      polarity: 'n',
      params: [],
      equations: [{ name: 'g', expr: '2' }],
      checks: [],
      provides: ['g'],
    };
    const parentWith = (block: SheetDoc['blocks']): SheetDoc => ({
      title: 'parent',
      polarity: 'n',
      params: [
        { name: 's', value: 1, min: 0, max: 10, designConstraint: { lhs: 's*b__g', rhs: '1' } },
      ],
      equations: [],
      checks: [],
      blocks: block,
    });
    /** `doc` nested `depth` blocks down, so its own blocks sit past the limit. */
    const nested = (doc: SheetDoc, depth: number): SheetDoc =>
      depth === 0
        ? doc
        : nested(
            {
              title: `w${depth}`,
              polarity: 'n',
              params: [],
              equations: [],
              checks: [],
              blocks: [{ name: 'w', doc }],
            },
            depth - 1,
          );
    const cases: [string, SheetDoc][] = [
      ['no sheet', parentWith([{ name: 'b', ref: 'nowhere/missing' }])],
      [
        'a format this app does not read',
        parentWith([{ name: 'b', doc: { ...child, formatVersion: 99 } }]),
      ],
      ['nested too deep', nested(parentWith([{ name: 'b', doc: child }]), MAX_BLOCK_DEPTH)],
      [
        'a device that does not resolve',
        parentWith([{ name: 'b', doc: child, device: 'nowhere' }]),
      ],
    ];
    for (const [why, doc] of cases) {
      // A nested sheet's items are listed at the top under its path.
      const res = evaluateSheet(doc, table);
      const items = res.items ?? [];
      // Never searched on nothing: no search of s reports that it did not settle.
      expect(
        res.warnings.filter((w) => w.rule === 'sheet-solve').map((w) => w.message),
        why,
      ).toEqual([]);
      const s = items.find((i) => i.kind === 'search' && i.name === 's');
      expect(s?.status, why).toBe('withheld');
      if (s?.status === 'withheld')
        expect(
          s.on.map((o) => o.path.at(-1)),
          why,
        ).toEqual(['b']);
      expect(
        items.filter((i) => i.status === 'failed' && i.cause.kind === 'cannot-evaluate'),
        why,
      ).toEqual([]);
    }
  });

  it('leaves what a block of a name used twice provides to the first of that name', () => {
    const twice = {
      ...ota,
      blocks: [...(ota.blocks ?? []), ota.blocks!.find((b) => b.name === 'tail')!],
    };
    const res = runSheet(twice, table, undefined, REFS);
    expect(res.values.tail__id).toBeDefined();
    expect(res.withheld?.tail__id).toBeUndefined();
  });

  it('gives an error of validation the same words where nothing runs, as at an import', () => {
    /** The errors that validation finds in the sheet after an edit, as the import says them. */
    const errors = (edit: (d: SheetDoc) => void): string[] => {
      const doc = cloneDoc(resolveSheetRefs(sheet('stages/cascode-cs-amp.json'), REFS).doc);
      edit(doc);
      return validateSheet(doc)
        .filter((w) => w.severity === 'error')
        .map((w) => inWordsOfCause(w, doc).message);
    };
    expect(
      errors((d) => {
        d.levels = { ...(typeof d.levels === 'object' ? d.levels : {}), nowhere: '0.4' };
      }),
    ).toEqual([
      'The sheet imposes a voltage on node nowhere, but no terminal, component or port names it. ' +
        'Correct the name nowhere, or remove its voltage.',
    ]);
    expect(
      errors((d) => {
        Object.assign(placed(d), { wiring: { g: 'x' } });
      })[0],
    ).toMatch(/^Block \w+ has the key wiring, and no sheet format reads it\. Write the nodes of /);
    // A problem inside a block names the block, because its nodes are named only there.
    const inner = (d: SheetDoc): SheetBlock =>
      (d.blocks ?? []).find((b) => b.doc?.nodes !== undefined) as SheetBlock;
    let name = '';
    const inside = errors((d) => {
      name = inner(d).name;
      Object.assign(inner(d).doc as SheetDoc, { levels: { nowhere: '0.4' } });
    });
    expect(inside[0]).toMatch(new RegExp(`^The problem is in block ${name}\\. The sheet imposes `));
    // A problem that validation gives no data on keeps the words of validation.
    expect(
      errors((d) => {
        d.blocks = [...(d.blocks ?? []), (d.blocks ?? [])[0]];
      })[0],
    ).toMatch(/^duplicate block name/);
  });

  it('says once that a block does not provide a value', () => {
    const doc = cloneDoc(sheet('stages/cascode-cs-amp.json'));
    const { name } = placed(doc);
    doc.equations.push({ name: 'extra', expr: `${name}__nothere * 2` });
    const said = runSheet(doc, table, undefined, REFS).warnings.filter((w) =>
      w.message.includes('nothere'),
    );
    expect(said.map((w) => [w.rule, w.message])).toEqual([
      [
        'sheet-provide-coverage',
        `extra reads ${name}__nothere, and block ${name} does not provide nothere. ` +
          `Add nothere to the values that ${name} provides, or change extra.`,
      ],
    ]);
  });

  it('says once that a block does not provide the value that a solved param reads', () => {
    const doc = cloneDoc(sheet('stages/cascode-cs-amp.json'));
    const { name } = placed(doc);
    doc.params.push({ name: 'w0', value: 1, min: 0.5, max: 2, solveFor: `${name}__nothere` });
    const said = runSheet(doc, table, undefined, REFS).warnings.filter((w) =>
      w.message.includes('nothere'),
    );
    expect(said.map((w) => [w.rule, w.severity])).toEqual([['sheet-solve', 'error']]);
    expect(said[0].message).toContain(`Nothing defines ${name}__nothere, which w0 reads.`);
  });

  it('says once that a block does not provide the value that a check reads', () => {
    const doc = cloneDoc(sheet('stages/cascode-cs-amp.json'));
    const { name } = placed(doc);
    doc.checks.push({ id: 'extra', kind: 'spec', lhs: `${name}__nothere`, op: '>=', rhs: '1' });
    const r = runSheet(doc, table, undefined, REFS);
    const said = r.warnings.filter((w) => w.message.includes('nothere'));
    expect(said.map((w) => [w.rule, w.message])).toEqual([
      [
        'sheet-provide-coverage',
        `extra reads ${name}__nothere, and block ${name} does not provide nothere. ` +
          `Add nothere to the values that ${name} provides, or change extra.`,
      ],
    ]);
    // The text of the check tells the same problem, so a screen that shows it leaves this one out.
    const item = r.items!.find((i) => i.kind === 'requirement' && i.name === 'extra')!;
    expect(tellsFinding(item, r.items!, said[0])).toBe(true);
    const other = r.items!.find((i) => i.kind === 'sheet')!;
    expect(tellsFinding(other, r.items!, said[0])).toBe(false);
  });

  it('keeps each name that a check reads and nothing defines', () => {
    const run = (rhs: string): string[] => {
      const doc = cloneDoc(sheet('stages/cascode-cs-amp.json'));
      doc.checks.push({ id: 'extra', kind: 'spec', lhs: 'cb__qq', op: '>=', rhs });
      return runSheet(doc, table, undefined, REFS)
        .warnings.filter((w) => /cb__qq|nothing_z|load__qq/.test(w.message))
        .map((w) => w.rule);
    };
    // Only the finding of the check names the right side, which no block could provide.
    expect(run('nothing_z')).toEqual(['sheet-provide-coverage', 'sheet-undeclared']);
    // Each side is a value that a block does not provide, so each has its own finding.
    expect(run('load__qq')).toEqual(['sheet-provide-coverage', 'sheet-provide-coverage']);
  });

  it('tells a loop that sets a node voltage twice in the text of the sheet', () => {
    const doc: SheetDoc = {
      title: 'two on a loop',
      polarity: 'n',
      formatVersion: 2,
      params: [
        { name: 'V_g', value: 0.5, class: 'independent' },
        { name: 'V_o', value: 0.6, class: 'independent' },
      ],
      givens: { L: '1e-6', gm_id: '12', id: '1e-5', vds: '0.9', vsb: '0' },
      nodes: { d: 'o', g: 'g', s: 'gnd', b: 'gnd' },
      levels: { g: 'V_g', o: 'V_o' },
      equations: [],
      checks: [],
    };
    const r = runSheet(doc, table);
    const twice = r.warnings.filter((w) => w.message.startsWith('The wiring sets a node voltage'));
    expect(twice).toHaveLength(1);
    const item = r.items!.find((i) => i.kind === 'sheet')!;
    expect(tellsFinding(item, r.items!, twice[0])).toBe(true);
    const open = r.warnings.find((w) => w.message.startsWith('The wiring does not close'))!;
    expect(tellsFinding(item, r.items!, open)).toBe(false);
  });

  it('keeps an error where the kept finding on a missing value stands for one', () => {
    // The first input of the block reads the value too, so its device is not sized.
    const doc = cloneDoc(sheet('mirrors-bias/degenerated-current-mirror.json'));
    doc.equations.find((e) => e.name === 'irel_ref')!.expr += ' + 0*ref__qq';
    const params = doc.blocks!.find((b) => b.name === 'ref')!.params!;
    const [first] = Object.keys(params);
    params[first] += ' + 0*ref__qq';
    const r = runSheet(doc, table, undefined, REFS);
    expect(r.verdict!.verdict).toBe('undetermined');
    expect(stands(r)).toBe(false);
    expect(r.warnings.filter((w) => w.message.includes('ref__qq')).map((w) => w.rule)).toEqual([
      'sheet-provide-coverage',
    ]);
  });

  it('waits on the transistor of the sheet itself where that one has no table', () => {
    const resolver = Object.assign((): undefined => undefined, {
      ownDevice: { name: 'n-channel device', problem: 'no-type' as const },
    });
    const r = runSheet(sheet('stages/source-follower.json'), undefined, resolver, REFS);
    const searches = r.items!.filter((i) => i.kind === 'search');
    expect(searches.length).toBeGreaterThan(0);
    for (const i of searches)
      expect(i).toMatchObject({ status: 'withheld', on: [{ kind: 'device', name: 'givens' }] });
  });

  it('names a block with no table only where the relation of the search reads it', () => {
    // The device of block a is outside its table at every value of x. Block z has no table.
    const leaf = (polarity: 'n' | 'p', vds: number): SheetDoc => ({
      title: polarity,
      polarity,
      params: [{ name: 'v', value: vds }],
      givens: { gm_id: '12', id: '1e-5', L: '5e-7', vds: 'v', vsb: '0' },
      provides: ['gm', 'gds'],
      equations: [],
      checks: [],
    });
    const run = (y: string, vds: string) => {
      const doc: SheetDoc = {
        title: 'one search',
        polarity: 'n',
        formatVersion: 2,
        nodes: 'none',
        params: [
          { name: 'x', value: 0.5, min: 0.2, max: 1, designConstraint: { lhs: 'y', rhs: '0.01' } },
        ],
        equations: [{ name: 'y', expr: y }],
        checks: [],
        // Block z comes first, so the order of the blocks does not choose what stopped the search.
        blocks: [
          { name: 'z', doc: leaf('p', 0.9) },
          { name: 'a', doc: leaf('n', 0.9), params: { v: vds } },
        ],
      };
      const items =
        evaluateSheet(
          doc,
          { ...table, meta: { ...table.meta, polarity: { device: 'n', signedInput: false } } },
          Object.assign(() => undefined, { byPolarity: () => [] }),
        ).items ?? [];
      const x = items.find((i) => i.kind === 'search' && i.name === 'x') as Item;
      return {
        x,
        text: findingLines(describeItem(x, [], { list: items }))
          .map(lineText)
          .join(' '),
      };
    };
    const unread = run('a__gds/a__gm*x', 'x + 30');
    expect(unread.x.status).toBe('failed');
    expect(unread.text).toContain('transistor a');
    expect(unread.text).not.toMatch(/p-channel|block z/);
    const read = run('a__gds/a__gm*x + 0*z__gm', 'x + 30');
    expect(read.x).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'sheet', path: ['z'], cause: 'not-read', device: 'no-type' }],
    });
    expect(read.text).toBe(
      'x is not calculated, because block z has no table. Load a p-channel table.',
    );
  });

  it('names the device to load and no search, where a set reads a block with no table', () => {
    // At the low end of its range, a search of this set also leaves the table of a transistor that
    // has one. No trial value gives the p-channel blocks a table, so that is what stops it.
    const doc = resolveSheetRefs(cloneDoc(sheet('otas/telescopic-cascode-ota.json')), REFS).doc;
    const pBlocks = (doc.blocks ?? []).filter((b) => b.doc?.polarity === 'p');
    const n: DeviceTable = {
      ...table,
      meta: { ...table.meta, polarity: { device: 'n', signedInput: false } },
    };
    const res = evaluateSheet(
      doc,
      n,
      Object.assign(() => undefined, { byPolarity: () => [] }),
    );
    const failed = (res.items ?? []).filter((i) => i.status === 'failed');
    expect(pBlocks.length).toBeGreaterThan(1);
    expect(failed.map((i) => i.path.join('.')).sort()).toEqual(pBlocks.map((b) => b.name).sort());
    expect(res.verdict?.verdict).toBe('undetermined');
    const searches = (res.items ?? []).filter((i) => i.kind === 'search' && !i.path.length);
    expect(searches.length).toBeGreaterThan(1);
    for (const s of searches) expect(s.status).toBe('withheld');
  });

  it('names the block first, and what reads its outputs waits on it rather than failing', () => {
    const d = sheet('otas/five-transistor-ota.json');
    const doc = {
      ...d,
      blocks: d.blocks?.map((b) =>
        b.name === 'ldr' || b.name === 'ld' ? { ...b, device: 'not-loaded' } : b,
      ),
    };
    const res = runSheet(doc, table, undefined, REFS);
    expect(res.verdict?.verdict).toBe('undetermined');
    // The roots, and nothing that only follows from them.
    expect(res.verdict?.failed.map((f) => [f.kind, f.path.join('.'), f.cause.kind])).toEqual([
      ['sheet', 'ldr', 'not-read'],
      ['sheet', 'ld', 'not-read'],
    ]);
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because no table of not-loaded is loaded, and blocks ldr and ld are sized on it. Load a table of not-loaded.',
    ]);
    // A value that reads the blocks' outputs is withheld on them, never failed on its own.
    const gm = res.items?.find(
      (i) => i.kind === 'value' && i.path.length === 0 && i.name === 'gm_pair',
    );
    expect(gm).toMatchObject({ status: 'withheld' });
    if (gm?.status === 'withheld')
      expect(gm.on.map((o) => [o.kind, o.path.join('.'), o.cause])).toEqual([
        ['sheet', 'ldr', 'not-read'],
        ['sheet', 'ld', 'not-read'],
      ]);
  });
});
