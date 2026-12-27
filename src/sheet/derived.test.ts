// The item list of a run and the verdicts that it gives, over every library sheet at its defaults and
// at each sweepable parameter's ends, and over sheets made to fail in each way a search can.

import { namesOf } from '../expr';
import { describe, it, expect } from 'vitest';
import { marginText, millivoltText, withinTexts } from './quantity';
import { generateDemoDevice } from '../demo';
import { evaluateSheet, runSheet, withParams, type RunOptions } from './index';
import { causeFits, type Item } from './states';
import { describe as describeItem, standardProblems, VERDICT_WORDS, verdictText } from './describe';
import { FINDING_CAUSES } from './items';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UNIT_SPACE } from '../units';
import { sweepable, type SheetBlockReport, type SheetResult } from './types';
import { loadLibrary, sheet, shortTable, table, withNumbers, namedIn } from './library.fixtures';
import type { LinedSheet } from './lines';
import { readSheet, type FileSheet } from './file';
import { linesOfFile, oneTransistor, searching, sought } from './file/file.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';

const dev = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

/** Whether a range end is not calculated, from its list: the list waits on the design point, or the
 *  end's own entry is not well formed. */
const notCalculated = (end: string, items: readonly Item[]): boolean =>
  items.some(
    (i) =>
      (i.kind === 'sheet' &&
        i.path.length === 0 &&
        i.status === 'withheld' &&
        i.on.some((o) => o.frame === 'design')) ||
      (i.status === 'failed' &&
        (i.cause.kind === 'not-read' || i.cause.kind === 'not-determined') &&
        i.cause.data.stage === 'validation' &&
        'where' in i.cause.data &&
        i.cause.data.where === end),
  );

/** The withheld items of a list whose dependency is not a failed item of the list with that
 *  item's cause. */
function danglingIn(items: readonly Item[]): string[] {
  const key = (r: { kind: string; path: readonly string[]; name: string }): string =>
    `${r.kind} ${[...r.path, r.name].filter(Boolean).join('.')}`;
  const failedAt = new Map(
    items.flatMap((i) => (i.status === 'failed' ? [[key(i), i.cause.kind] as const] : [])),
  );
  return items.flatMap((i) =>
    i.status === 'withheld'
      ? i.on
          .filter((o) => o.frame !== 'design' && failedAt.get(key(o)) !== o.cause)
          .map((o) => `${key(i)} -> ${key(o)}`)
      : [],
  );
}

/** The equations whose cause says that every name they read gives a number (`notFinite` empty)
 *  while one of those names has no finite value. */
function notFiniteFalse(doc: Pick<LinedSheet, 'equations'>, res: SheetResult): string[] {
  return (res.items ?? []).flatMap((i) => {
    if (i.path.length || i.status !== 'failed' || i.cause.kind !== 'cannot-evaluate') return [];
    if (!i.cause.data.notFinite || i.cause.data.notFinite.length) return [];
    const e = doc.equations.find((x) => x.name === i.name);
    const bad = e
      ? namesOf(e.expr).filter((n) => n in res.values && !Number.isFinite(res.values[n]))
      : [];
    return bad.length ? [`${i.name} reads ${bad.join(', ')}`] : [];
  });
}

const expectSound = (res: SheetResult): void => {
  expect(verdictProblems(res)).toEqual([]);
  expect(res.items?.[0]).toMatchObject({ kind: 'sheet', path: [] });
  for (const i of res.items ?? [])
    if (i.status === 'failed') expect(causeFits(i.kind, i.cause)).toBe(true);
  // A range end has no verdict exactly where it is not calculated.
  for (const e of res.rangeEnds ?? [])
    expect([e.name, e.verdict === undefined]).toEqual([
      e.name,
      notCalculated(e.name, e.items ?? []),
    ]);
  // Every item reads to the message standard, and the text module gives every item its lines.
  const all: Item[] = [...(res.items ?? [])];
  const walk = (bs: readonly SheetBlockReport[] | undefined): void => {
    for (const b of bs ?? []) {
      all.push(...(b.items ?? []));
      walk(b.blocks);
    }
  };
  walk(res.blocks);
  for (const e of res.rangeEnds ?? []) all.push(...(e.items ?? []));
  for (const i of all) expect(() => describeItem(i)).not.toThrow();
  expect(
    all.flatMap((i) =>
      describeItem(i)
        .segments.filter((l) => standardProblems(l).length)
        .map((l) => l.map((x) => x.text).join('')),
    ),
  ).toEqual([]);
  // Every margin line of a bound gives the margin as a percentage: 100 × |left − right| / |right|.
  // The check of a device's region gives it in millivolts.
  // An equality's margin is measured from its tolerance band, which the cause does not hold.
  for (const i of all)
    if (i.status === 'failed' && i.cause.kind === 'fails' && i.cause.data.text.op !== '==') {
      const { lhs, rhs, region } = i.cause.data;
      const line = describeItem(i).lines.find((l) => l.startsWith('The margin is'));
      if (region) {
        expect(line).toBe(`The margin is ${millivoltText(-Math.abs(lhs - rhs), true)}.`);
        continue;
      }
      const shown = /The margin is [+−]([\d.]+)\u00a0%/.exec(line ?? '')?.[1];
      const want = Math.abs(lhs - rhs) / Math.max(Math.abs(rhs), 1e-30);
      if (want >= 1e-5 && want < 1e2) expect(shown).toBe(marginText(want).slice(1, -2));
    }
  // Every withheld item depends on an item of the list that failed, with that item's cause: read
  // on each full list, where a block's own sheet item finds its parent's items.
  for (const list of [res.items ?? [], ...(res.rangeEnds ?? []).map((e) => e.items ?? [])])
    expect(danglingIn(list)).toEqual([]);
  // An end that is not calculated waits on items of the design point's list, each failed with the
  // cause it names.
  for (const e of res.rangeEnds ?? [])
    for (const i of e.items ?? [])
      if (i.status === 'withheld')
        for (const o of i.on)
          if (o.frame === 'design') {
            const hit = res.items?.find(
              (x) =>
                x.kind === o.kind && x.name === o.name && x.path.join('.') === o.path.join('.'),
            );
            expect({
              on: o.name,
              cause: hit?.status === 'failed' ? hit.cause.kind : undefined,
            }).toEqual({ on: o.name, cause: o.cause });
          }
};

const wideDev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

/** What the engine reads of a sheet with one parameter a and no transistor. The reader of the file may
 *  refuse an entry of it. */
const values = (over: Partial<FileSheet>): LinedSheet =>
  readSheet({
    formatVersion: 3,
    title: 'forced',
    params: [{ name: 'a', owner: 'choice', value: 2 }],
    ...over,
  }).lines!;
/** One transistor that states its voltages. */
const sized = (states: object = {}, over: Partial<FileSheet> = {}): LinedSheet =>
  readSheet(oneTransistor({ L: 0.5e-6, gm_id: 12, id: 2e-5, vds: 0.6, ...states }, over)).lines!;

/** Only the run at the defaults compares its misses with the table error, because that takes up to fifteen more
 *  evaluations. */
const trialAt = (over: Record<string, number>): RunOptions => ({
  trial: Object.keys(over).length > 0,
});

/** One calculation of a library sheet: at its defaults, or with one parameter at an end of its range. */
interface LibraryRun {
  file: string;
  over: Record<string, number>;
  doc: LinedSheet;
  res: SheetResult;
}

const kept: LibraryRun[] = [];

/** Every library sheet, at its defaults and at each sweepable parameter's ends. The runs on the library
 *  table are kept, because several tests read them. */
function* libraryRuns(on: DeviceTable): Generator<LibraryRun> {
  let at = 0;
  for (const { file, doc: sheetDoc } of loadLibrary()) {
    const cases: Record<string, number>[] = [{}];
    for (const p of sheetDoc.params)
      if (sweepable(p)) cases.push({ [p.name]: p.min }, { [p.name]: p.max });
    for (const over of cases) {
      const known = on === table ? kept[at++] : undefined;
      if (known) yield known;
      else {
        const doc = withParams(sheetDoc, over);
        const run = {
          file,
          over,
          doc,
          res: runSheet(doc, on, undefined, trialAt(over)),
        };
        if (on === table) kept.push(run);
        yield run;
      }
    }
  }
}

/** What no run may give: an item withheld on a requirement that only fails, which stops nothing
 *  from evaluating; and an undetermined verdict with neither a failed item nor a held one. */
function verdictProblems(res: SheetResult): string[] {
  const out: string[] = [];
  const failsAt = new Set(
    (res.items ?? []).flatMap((i) =>
      i.status === 'failed' && i.cause.kind === 'fails' ? [[...i.path, i.name].join('.')] : [],
    ),
  );
  for (const i of res.items ?? [])
    if (i.status === 'withheld')
      for (const o of i.on)
        if (o.cause === 'fails' || failsAt.has([...o.path, o.name].join('.')))
          out.push(`${i.kind} ${i.name} withheld on ${o.name}, which fails`);
  const v = res.verdict;
  if (v?.verdict === 'undetermined' && !v.failed?.length && !v.imposed?.length)
    out.push('undetermined with no failed and no held item');
  return out;
}

/** Every line of every item of a run, the blocks' and the range ends' lists included, that breaks
 *  the message standard, with the line. */
function textProblems(res: SheetResult): string[] {
  const all: Item[] = [...(res.items ?? [])];
  const walk = (bs: readonly SheetBlockReport[] | undefined): void => {
    for (const b of bs ?? []) {
      all.push(...(b.items ?? []));
      walk(b.blocks);
    }
  };
  walk(res.blocks);
  for (const e of res.rangeEnds ?? []) all.push(...(e.items ?? []));
  return all.flatMap((i) =>
    describeItem(i).segments.flatMap((l) =>
      standardProblems(l).map((p) => `${p}: ${l.map((x) => x.text).join('')}`),
    ),
  );
}

describe('every text the library gives on each device reads to the message standard, and no verdict rests on a requirement that only fails', () => {
  // The library table, the EKV table and the simple test device read the sheets differently:
  // a search steps in at a different edge on each, so each gives texts the others do not.
  const devices: [string, DeviceTable][] = [
    ['the EKV table', ekvTable()],
    ['the simple test device', generateDemoDevice()],
  ];
  for (const [name, device] of devices)
    it(`on ${name}, at the defaults and at each sweepable parameter’s ends`, () => {
      const found: string[] = [];
      let runs = 0;
      for (const { file, over, res } of libraryRuns(device)) {
        for (const p of [...textProblems(res), ...verdictProblems(res)])
          found.push(`${file} ${JSON.stringify(over)} ${p}`);
        runs++;
      }
      expect([...new Set(found)]).toEqual([]);
      expect(runs).toBeGreaterThan(500);
    }, 600_000);
});

describe('every run gives a sound item list, and a range end a verdict where it is calculated', () => {
  it('over every library sheet, at its defaults and at each sweepable parameter’s ends', () => {
    let runs = 0;
    for (const { doc, res } of libraryRuns(table)) {
      expectSound(res);
      expect(notFiniteFalse(doc, res)).toEqual([]);
      runs++;
    }
    expect(runs).toBeGreaterThan(500);
  }, 600_000);

  it('is undetermined, at a range end that reads a device beyond its table', () => {
    const res = evaluateSheet(
      sized(
        { vds: 'VD' },
        {
          params: [
            {
              name: 'VD',
              owner: 'spec',
              value: 0.6,
              unit: 'V',
              operatingRange: { min: 0.5, max: 1.3 },
            },
          ],
        },
      ),
      wideDev,
    );
    expectSound(res);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('undetermined');
    const ends = res.rangeEnds?.map((e) => [e.name, e.verdict?.verdict]);
    expect(ends).toEqual([
      ['VD=lo', 'compliant'],
      ['VD=hi', 'undetermined'],
    ]);
  });
});

describe('an item that gives no number', () => {
  const declaredIn = (doc: LinedSheet, res: SheetResult, n: string): boolean =>
    doc.params.some((p) => p.name === n) ||
    doc.equations.some((e) => e.name === n) ||
    n in res.values ||
    n in (res.withheld ?? {});

  it('is not defined only where no entry of the sheet declares the name it reads', () => {
    for (const { doc, res } of libraryRuns(table))
      for (const i of res.items ?? [])
        if (
          i.path.length === 0 &&
          i.status === 'failed' &&
          i.cause.kind === 'cannot-evaluate' &&
          i.cause.data.why === 'not-defined'
        )
          expect({ item: i.name, declared: declaredIn(doc, res, i.cause.data.name) }).toEqual({
            item: i.name,
            declared: false,
          });
  }, 600_000);

  it('is withheld on a name it reads whose own item is not ok, not called undefined', () => {
    const d = withNumbers(sheet('multistage/two-stage-cascode-comp-ota.json'), { 'casc.gm_id': 4 });
    const res = runSheet(d, table);
    const item = (name: string): Item | undefined =>
      res.items?.find((i) => i.path.length === 0 && i.name === name);
    expect(item('PM')?.status).toBe('withheld');
    expect(item('pm-spec')?.status).toBe('withheld');
    for (const name of ['PM', 'pm-spec']) {
      const i = item(name);
      if (i?.status === 'withheld') expect(i.on.map((o) => o.name)).toContain('wu');
    }
    expectSound(res);
  });

  it('withholds the region requirement of a device that was not sized on that device', () => {
    const d = withParams(sheet('stages/cs-amp-resistive-load.json'), { gm_id: 2.4 });
    const res = runSheet(d, table);
    const device = res.items?.find((i) => i.kind === 'transistor' && i.name === 'in');
    expect(device?.status).toBe('failed');
    const region = res.items?.find((i) => i.kind === 'requirement' && i.name === 'region');
    expect(region).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'transistor', path: [], name: 'in' }],
    });
    // One cause, one failed item.
    expect(res.items?.filter((i) => i.status === 'failed').map((i) => i.kind)).toEqual([
      'transistor',
    ]);
    expectSound(res);
  });
});

describe('a search that stopped at the edge of a table', () => {
  it('reads not proved, with its stated range, never no solution in that range', () => {
    // The search for the voltage of node nref stops where the drain-source voltage of ref_casc is zero,
    // because the table starts there.
    const d = withParams(sheet('mirrors-bias/wide-swing-cascode-mirror.json'), { gm_id_cb: 12 });
    const res = runSheet(d, table);
    const k = res.items?.find(
      (i) => i.kind === 'search' && i.path.length === 0 && i.name === 'V(nref)',
    );
    expect(k?.status).toBe('failed');
    if (k?.status !== 'failed') return;
    expect(k.cause).toMatchObject({ kind: 'no-crossing', data: { notProof: 'end-not-read' } });
    if (k.cause.kind === 'no-crossing') expect(k.cause.data.searched).toEqual([0, 1.8]);
    expectSound(res);
  });
});

describe('the table from a finding’s rule to its cause', () => {
  it('has an entry for every rule the sheet’s validation and evaluation raise', () => {
    const dir = join(__dirname);
    const rules = new Set<string>();
    for (const f of readdirSync(dir))
      if (f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.fixtures.ts'))
        for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/rule: '(sheet-[a-z-]+)'/g))
          rules.add(m[1]);
    expect(rules.size).toBeGreaterThanOrEqual(18);
    expect([...rules].filter((r) => !(r in FINDING_CAUSES)).sort()).toEqual([]);
  });

  it('lists as never an error only rules whose every finding in the source is a warning or a note', () => {
    const dir = join(__dirname);
    const raisedAsError = new Set<string>();
    for (const f of readdirSync(dir))
      if (f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.fixtures.ts')) {
        const src = readFileSync(join(dir, f), 'utf8');
        for (const m of src.matchAll(/rule: '(sheet-[a-z-]+)'/g)) {
          // The object literal the rule is written in, to its closing brace.
          const at = m.index ?? 0;
          const open = src.lastIndexOf('{', at);
          const close = src.indexOf('}', at);
          const literal = src.slice(open, close);
          // A severity written only as literal warnings or notes is never an error; one that
          // names 'error', or is not written as literals, may be.
          const value = /severity(?::\s*([^,\n]+))?/.exec(literal)?.[1];
          if (!value || /'error'/.test(value) || !/'(info|warning)'/.test(value))
            raisedAsError.add(m[1]);
        }
      }
    const neverAnError = Object.entries(FINDING_CAUSES)
      .filter(([, read]) => read === 'never-an-error')
      .map(([rule]) => rule);
    expect(neverAnError.filter((r) => raisedAsError.has(r)).sort()).toEqual([]);
  });
});

describe('the texts of a search that stopped short, and of a block in its own list', () => {
  it('names the range given and the stretch searched, and each end by its value', () => {
    const doc = sheet('mirrors-bias/wide-swing-cascode-mirror.json');
    const res = runSheet(withParams(doc, { gm_id_cb: 12 }), table);
    const s = res.items?.find((i) => i.kind === 'search' && i.status === 'failed');
    const lines = s ? describeItem(s).lines : [];
    expect(lines).toContain(
      'It searched from 0\u00a0V to 1.8\u00a0V, all that node nref can take.',
    );
    expect(lines).toContain(
      'Above 0.627\u00a0V, V_DS of transistor ref_casc is below 0\u00a0V, and its table starts there.',
    );
    expect(lines).toContain(
      'It is closest at V(nref) = 0\u00a0V, where ref_casc needs a V_GS of 0.621\u00a0V and gets 0.59\u00a0V.',
    );
    expect(lines.some((l) => /full physical range|the high end|engine searched it/.test(l))).toBe(
      false,
    );
  });
});

describe('an item that gives no number while what it reads was withheld', () => {
  /** The failed items that give no number while a name they read is in the withheld map, and the
   *  failed items that give no number with no reason at all. */
  const misread = (doc: LinedSheet, res: SheetResult): string[] => {
    const exprs = new Map<string, string[]>([
      ...doc.equations.map((e): [string, string[]] => [`value ${e.name}`, [e.expr]]),
      ...doc.checks.map((c): [string, string[]] => [`requirement ${c.id}`, [c.lhs, c.rhs]]),
    ]);
    const out: string[] = [];
    for (const i of res.items ?? []) {
      if (i.path.length || i.status !== 'failed' || i.cause.kind !== 'cannot-evaluate') continue;
      if (i.cause.data.why !== 'not-finite') continue;
      const reads = (exprs.get(`${i.kind} ${i.name}`) ?? []).flatMap((x) => [...namesOf(x)]);
      if (reads.some((n) => n in (res.withheld ?? {})))
        out.push(`${i.kind} ${i.name} reads withheld`);
    }
    return out;
  };

  it('is withheld on what the withheld map traces the name to, for a transistor beyond its table', () => {
    const cases: [string, Record<string, number>][] = [
      ['applications/sc-settling-to-ota-spec.json', {}],
      ['otas/inverter-based-ota.json', {}],
    ];
    for (const [file, base] of cases) {
      const doc = sheet(file);
      const over: Record<string, number> = { ...base };
      const pick = file.includes('sc-settling') ? namedIn(doc, 'in.gm_id') : 'VDD';
      const p = doc.params.find((q) => q.name === pick)!;
      over[pick] = p.value * 0.2;
      const d = withParams(doc, over);
      const res = runSheet(d, table);
      expect({ file, misread: misread(d, res) }).toEqual({ file, misread: [] });
      expectSound(res);
    }
  });

  it('never happens over the library runs', () => {
    for (const { file, over, doc, res } of libraryRuns(table))
      expect({ file, over, misread: misread(doc, res) }).toEqual({ file, over, misread: [] });
  }, 600_000);
});

describe('a solved param the run imposed at a given value', () => {
  const heldIn = (res: SheetResult, name: string): Item | undefined =>
    res.items?.find((i) => i.kind === 'search' && i.path.length === 0 && i.name === name);

  it('decides the verdict ahead of a requirement that fails, on a forced sheet', () => {
    const d = linesOfFile(
      searching(
        [{ name: 'goal', owner: 'spec', value: 3 }, sought('x', 0, 10)],
        { 'x + x^3/9': 'goal' },
        { checks: [{ id: 'xc', kind: 'critical', lhs: 'x', op: '<=', rhs: 0 }] },
      ),
    );
    const res = evaluateSheet(d, dev, undefined, { imposed: { x: 2 } });
    expect(heldIn(res, 'x')?.status).toBe('ok');
    expect(res.verdict).toMatchObject({
      verdict: 'undetermined',
      imposed: [{ kind: 'search', name: 'x' }],
      failed: [{ kind: 'requirement', name: 'xc', cause: { kind: 'fails' } }],
    });
    expectSound(res);
  });
});

describe('the data an item carries for its text', () => {
  const at = (res: SheetResult, kind: Item['kind'], name: string): Item | undefined =>
    res.items?.find((i) => i.kind === kind && i.name === name && i.path.length === 0);

  it('a syntax error carries its expression and where the parser stops', () => {
    const res = runSheet(values({ equations: [{ name: 'y', expr: 'a +* a' }] }), dev);
    expect(at(res, 'value', 'y')).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: { why: 'syntax', syntax: { expression: 'a +* a', at: 3 } },
      },
    });
    expectSound(res);
  });

  it('an equation whose own arithmetic gives no number says which operation gives none', () => {
    const res = runSheet(values({ equations: [{ name: 'y', expr: 'a / 0' }] }), dev);
    expect(at(res, 'value', 'y')).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: { why: 'not-finite', operation: { kind: 'zero-divisor', part: '0' } },
      },
    });
    expectSound(res);
  });

  it('a failing region check carries its region, in volts', () => {
    const res = runSheet(sized({ gm_id: 5, vds: 0.02, region: 'saturation' }), wideDev);
    expect(res.items?.find((i) => i.kind === 'requirement' && i.name === 'region')).toMatchObject({
      status: 'failed',
      cause: { kind: 'fails', data: { region: 'saturation', unit: 'V' } },
    });
    expectSound(res);
  });
});

describe('a search that nothing evaluates, beside a requirement that only fails', () => {
  it('keeps its own cause, and is never withheld on the requirement', () => {
    // The table holds no gm/ID of 40 S/A or more, so no trial value of x gives the transistor a size.
    // The requirement that fails is advisory, so the search decides the verdict.
    const d = linesOfFile(
      oneTransistor(
        { L: '0.5u', gm_id: '40 + x', id: '20u', vds: 0.6, vsb: 0 },
        {
          params: [sought('x', 0, 10), { name: 'a', owner: 'spec', value: 2 }],
          required: { 'M1.vgs': 0.6 },
          checks: [{ id: 'fails', kind: 'advisory', lhs: 'a', op: '<=', rhs: 1 }],
        },
      ),
    );
    const res = runSheet(d, table);
    expect(res.items?.find((i) => i.name === 'fails')?.status).toBe('failed');
    expect(res.items?.find((i) => i.name === 'x')).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: {
          by: { kind: 'transistor', path: [], name: 'M1' },
          unevaluable: {
            at: {
              where: 'nowhere',
              points: expect.arrayContaining([
                expect.objectContaining({
                  failed: expect.arrayContaining([
                    expect.objectContaining({
                      ref: expect.objectContaining({ kind: 'transistor', path: [], name: 'M1' }),
                      cause: expect.objectContaining({
                        data: expect.objectContaining({ quantity: 'gm_id' }),
                      }),
                    }),
                  ]),
                }),
              ]),
            },
          },
        },
      },
    });
    expect(res.verdict?.failed).toEqual([expect.objectContaining({ kind: 'search', name: 'x' })]);
    expect(verdictProblems(res)).toEqual([]);
  });
});

describe('a block report carries its own verdict, read as the sheet’s is', () => {
  const blockAt = (res: SheetResult, path: readonly string[]): SheetBlockReport | undefined => {
    let blocks = res.blocks;
    let b: SheetBlockReport | undefined;
    for (const n of path) {
      b = blocks?.find((x) => x.name === n);
      blocks = b?.blocks;
    }
    return b;
  };
  const ownItem = (b: SheetBlockReport | undefined) =>
    b?.items?.find((i) => i.kind === 'sheet' && i.path.length === 0);

  it('a block that is calculated reads its verdict; one its parent gives no value has none', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'one length that gives no number',
      params: [{ name: 'x', owner: 'spec', value: -1 }],
      equations: [{ name: 'L_top', expr: 'sqrt(x)' }],
      blocks: [
        { name: 'ref', ref: 'one' },
        { name: 'out', ref: 'one', params: { L_dev: 'L_top' } },
      ],
      sheets: [
        {
          name: 'one',
          sheet: oneTransistor(
            { L: 'L_dev', gm_id: 12, id: '20u', vds: 0.6, vsb: 0 },
            { params: [{ name: 'L_dev', owner: 'choice', value: 5e-7, unit: 'm' }] },
          ),
        },
      ],
    });
    const res = runSheet(doc, table);
    expect(blockAt(res, ['ref'])?.verdict).toEqual({ verdict: 'compliant', failed: [] });
    const out = blockAt(res, ['out']);
    expect(ownItem(out)?.status).toBe('withheld');
    expect(out).not.toHaveProperty('verdict');
  });

  it('a block whose requirement fails is non-compliant, on that requirement', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'one transistor outside saturation',
      blocks: [{ name: 'out', ref: 'one' }],
      sheets: [
        { name: 'one', sheet: oneTransistor({ L: 5e-7, gm_id: 12, id: '20u', vds: 0.05, vsb: 0 }) },
      ],
    });
    const b = blockAt(runSheet(doc, table), ['out']);
    expect(ownItem(b)?.status).toBe('ok');
    expect(b?.verdict?.verdict).toBe('non-compliant');
    expect(b?.verdict?.failed).toEqual([
      expect.objectContaining({ kind: 'requirement', path: ['M1'], name: 'region' }),
    ]);
  });

  it('a block inside a block reads its own verdict too', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'a block inside a block',
      blocks: [{ name: 'outer', ref: 'around' }],
      sheets: [
        {
          name: 'around',
          sheet: {
            formatVersion: 3,
            title: 'around',
            blocks: [{ name: 'inner', ref: 'one' }],
            sheets: [
              {
                name: 'one',
                sheet: oneTransistor({ L: 5e-7, gm_id: 12, id: '20u', vds: 0.6, vsb: 0 }),
              },
            ],
          },
        },
      ],
    });
    const res = runSheet(doc, table);
    expect(blockAt(res, ['outer', 'inner'])?.verdict).toEqual({ verdict: 'compliant', failed: [] });
    expect(blockAt(res, ['outer'])?.verdict?.verdict).toBe('compliant');
  });
});

describe('the words of the verdicts, from one table', () => {
  it('gives every verdict of a design and of a topology, and a point that was not calculated, a word', () => {
    const keys: string[] = [
      'compliant',
      'borderline',
      'non-compliant',
      'no-operating-point',
      'undetermined',
      'feasible',
      'infeasible',
      'not-calculated',
    ];
    expect(Object.keys(VERDICT_WORDS).sort()).toEqual([...keys].sort());
    for (const k of keys)
      expect(VERDICT_WORDS[k as keyof typeof VERDICT_WORDS]).toMatch(/^[a-z -]+$/);
    expect(VERDICT_WORDS['no-operating-point']).toBe('no operating point');
  });

  it('writes the word of an undetermined verdict from the table', () => {
    const lines = verdictText({
      verdict: 'undetermined',
      failed: [],
      imposed: [{ kind: 'search', path: [], name: 'V_tail' }],
    }).map((l) => l.map((s) => s.text).join(''));
    expect(lines).toEqual([
      `The verdict is ${VERDICT_WORDS.undetermined}, because V_tail is imposed and not solved.`,
    ]);
  });
});

describe('the list and the verdict of a sheet name the transistor that has no size', () => {
  it('a cascode on a table with no body-bias sweep: the part, the sweep it lacks, the verdict', () => {
    const vdsOnly = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
    const res = runSheet(sheet('mirrors-bias/cascode-current-mirror.json'), vdsOnly);
    const device = res.items?.find((i) => i.kind === 'transistor' && i.name === 'ref_casc');
    expect(device).toMatchObject({
      status: 'failed',
      cause: { kind: 'cannot-evaluate', data: { why: 'no-sweep', name: 'vsb' } },
    });
    expect(describeItem(device as Item).lines).toEqual([
      'Transistor ref_casc cannot be sized.',
      'The table has no column for the source-body voltage, so it holds only 0\u00a0V.',
      'The sheet asks for a source-body voltage of 0.584\u00a0V.',
    ]);
    expect(lineTexts(verdictText(res.verdict!))[0]).toBe(
      'The verdict is undetermined, because transistor ref_casc cannot be sized.',
    );
  });

  it('a transistor outside its table: the verdict, and what the transistor asks for', () => {
    const res = runSheet(
      withParams(sheet('stages/cmos-inverter-amp.json'), { V_out: 1.5 }),
      shortTable,
    );
    expect(lineTexts(verdictText(res.verdict!))[0]).toBe(
      'The verdict is undetermined, because transistor n is outside its table.',
    );
    const device = res.items?.find((i) => i.kind === 'transistor' && i.name === 'n');
    expect(describeItem(device as Item).lines[0]).toBe(
      'Transistor n asks for a drain-source voltage of 1.5\u00a0V.',
    );
  });
});

function lineTexts(ls: readonly (readonly { text: string }[])[]): string[] {
  return ls.map((l) => l.map((x) => x.text).join(''));
}

it('a margin within its error keeps the digits that show which of the two is larger', () => {
  const within = (margin: number, limit: number, error: number) => {
    const t = withinTexts({ margin, limit, error: { error }, unit: 'V' });
    return [t.margin, t.error].map((x) => x.replace(UNIT_SPACE, ' '));
  };
  expect(within(0.4, 100, 1.1)).toEqual(['+0.4 %', '1.1 %']);
  // In whole percent the margin would read as the larger of the two.
  expect(within(1.6, 100, 1.7)).toEqual(['+1.6 %', '1.7 %']);
  expect(within(-0.3, 100, 0.4)).toEqual(['−0.3 %', '0.4 %']);
  // Against a limit of 0 there is no percentage.
  expect(within(1.2e-3, 0, 4e-3)).toEqual(['1.2 mV', '4 mV']);
});
