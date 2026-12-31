// What a finding's text carries: every number in engineering notation with its unit, never the
// float the engine computed, and, for a finding that leaves a verdict undetermined or withholds a
// value, the change the designer makes, built from the finding's data.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { generateDemoDevice } from '../demo';
import type { DeviceTable } from '../types';
import { loadLibrary, loadedAt, sheet, table, wholeFile } from './library.fixtures';
import type { FileSheet } from './file';
import { amplifier, linesOfFile, searching, sought } from './file/file.fixtures';
import { evaluateSheet, runSheet, tellsFinding } from './index';
import {
  briefLine,
  describe as describeItem,
  findingLines,
  fixOf,
  lineText,
  standardProblems,
  textOf,
  verdictReason,
  verdictText,
} from './describe';
import { wired } from './file/circuits.fixtures';
import {
  checkMarginText,
  marginText,
  millivoltText,
  quantityText,
  rangeText,
  residualText,
} from './quantity';
import { incompleteOn, type Item, pathOfItem, type SearchData } from './states';
import { stands, type SheetResult } from './types';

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
  DEVICES.map(([dn, t]) => ({ what: `${file} on ${dn}`, res: runSheet(doc, t) })),
);

/** The device the browser tests load. A library sheet that asks for a drain voltage below 0.3 V reads it
 *  beyond the table, which the two devices above never do. */
const short = generateDemoDevice({
  vds: { min: 0.3, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});

/** Each list a run gives, with the design point's list beside it for a range end's pointers. */
const lists = (res: SheetResult): { where: string; items: readonly Item[] }[] => [
  { where: 'design point', items: res.items ?? [] },
  ...(res.rangeEnds ?? []).map((e) => ({ where: `range end ${e.name}`, items: e.items ?? [] })),
];

/** An equation that reads a name nothing defines, and a requirement on that equation. */
const bogus = linesOfFile({
  formatVersion: 3,
  title: 'bogus',
  params: [{ name: 'gm', owner: 'choice', value: 1e-3 }],
  equations: [{ name: 'Av', expr: 'gm * bogus' }],
  checks: [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: 10 }],
});

/** A common-source stage beside a block b that provides y alone. */
const besideBlock = (over: Partial<FileSheet>) =>
  linesOfFile({
    ...amplifier(),
    sheets: [
      {
        name: 's',
        sheet: {
          formatVersion: 3,
          title: 's',
          equations: [{ name: 'y', expr: '2' }],
          provides: ['y'],
        },
      },
    ],
    blocks: [{ name: 'b', ref: 's' }],
    ...over,
  });

/** Every string anywhere in a value: the result's messages, notes, warnings and errors. */
function strings(x: unknown, path: string, out: [string, string][]): [string, string][] {
  if (typeof x === 'string') out.push([path, x]);
  else if (Array.isArray(x)) x.forEach((y, i) => strings(y, `${path}[${i}]`, out));
  else if (x && typeof x === 'object')
    for (const [k, y] of Object.entries(x)) strings(y, `${path}.${k}`, out);
  return out;
}

/** The table of an n-channel transistor, with none of a p-channel one. */
const nOnly: DeviceTable = {
  ...table,
  meta: { ...table.meta, polarity: { device: 'n', signedInput: false } },
};
const noTables = Object.assign(() => undefined, { byPolarity: () => [] });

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
    expect(marginText(-0.00022)).toBe('−0.02\u00a0%');
    expect(marginText(0.004)).toBe('+0.4\u00a0%');
    expect(marginText(0.00096)).toBe('+0.1\u00a0%');
    expect(marginText(-0.123)).toBe('−12\u00a0%');
    expect(marginText(0)).toBe('+0\u00a0%');
    expect(marginText(-2e-16)).toBe('−<0.0001\u00a0%');
    expect(marginText(-338.16258)).toBe('−33820\u00a0%');
    expect(marginText(2e4)).toBe('—');
  });

  it('writes the headroom of a transistor in whole millivolts, with two digits below ten', () => {
    expect(millivoltText(0.0317)).toBe('32\u00a0mV');
    expect(millivoltText(0.111, true)).toBe('+111\u00a0mV');
    expect(millivoltText(-0.0204, true)).toBe('−20\u00a0mV');
    expect(millivoltText(1.24, true)).toBe('+1240\u00a0mV');
    expect(millivoltText(0.00996)).toBe('10\u00a0mV');
    expect(millivoltText(0.00312)).toBe('3.1\u00a0mV');
    expect(millivoltText(-2e-16, true)).toBe('−<0.0001\u00a0mV');
    expect(millivoltText(NaN)).toBe('—');
  });

  it('writes the margin of a region check in millivolts, and of every other check in percent', () => {
    expect(checkMarginText({ marginPct: 0.7, margin: 0.111, region: 'saturation' })).toBe(
      '+111\u00a0mV',
    );
    expect(checkMarginText({ marginPct: 0.7, margin: 0.012, region: 'triode' })).toBe(
      '+12\u00a0mV',
    );
    expect(checkMarginText({ marginPct: 0.7, margin: 0.111 })).toBe('+70\u00a0%');
  });

  it('writes how far the value of an equality is from its limit, with the direction', () => {
    const text = (above: number): string =>
      checkMarginText({ marginPct: 0.7, margin: 0.111, above }).replaceAll('\u00a0', ' ');
    expect([0.27, -0.03, 0.0004, -1.5, 1e-9, 0].map(text)).toEqual([
      ...['27 % above', '3 % below', '0.04 % above', '150 % below', '0 %', '0 %'],
    ]);
    // Against a limit of zero there is no percentage.
    expect(text(1e30)).toBe('—');
  });

  it('writes a miss of an equality as more than its tolerance, and what holds as no more', () => {
    const text = (pct: number, tolPct: number): string =>
      checkMarginText({
        marginPct: (tolPct - Math.abs(pct)) / 100,
        ...{ above: pct / 100, tolPct },
      }).replaceAll('\u00a0', ' ');
    expect([
      ...[text(1.0302, 1), text(-0.12, 0.1), text(0.1004, 0.1), text(100.3, 100)],
      ...[text(3.2, 1), text(27.4, 0.1)],
    ]).toEqual([
      ...['1.03 % above', '0.12 % below', '0.1004 % above', '100.3 % above'],
      ...['3.2 % above', '27 % above'],
    ]);
    expect([text(0.996, 1), text(0.249, 0.24999), text(-0.4, 1)]).toEqual([
      ...['1 % above', '0.249 % above', '0.4 % below'],
    ]);
  });

  it('carries no raw float over every library sheet on both devices, at the design point and the range ends', () => {
    const hits: string[] = [];
    for (const { what, res } of RUNS) {
      for (const [path, s] of strings(res, 'result', []))
        if (RAW.test(s)) hits.push(`${what} ${path}: ${s}`);
      for (const { where, items } of lists(res))
        for (const item of items) {
          const f = describeItem(item, [], { list: items, design: res });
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
  /** The runs of the library, and one that asks a table for more than it holds. The library itself leaves
   *  nothing undetermined. */
  const runs = (): typeof RUNS => [
    ...RUNS,
    {
      what: 'a switch beyond its table',
      res: runSheet(sheet('stages/sampling-switch.json'), short),
    },
  ];

  it('is named for each finding the library produces that leaves a value or a verdict undetermined', () => {
    const missing = new Map<string, string>();
    const seen = new Set<string>();
    for (const { what, res } of runs())
      for (const { where, items } of lists(res))
        for (const item of items) {
          if (item.status === 'ok' || (item.status === 'failed' && item.cause.kind === 'fails'))
            continue;
          const kind = item.status === 'failed' ? item.cause.kind : 'withheld';
          seen.add(kind);
          const f = describeItem(item, [], { list: items, design: res });
          if (!f.fixText && !(kind in NO_FIX))
            missing.set(
              `${kind} ${item.kind} ${item.name}`,
              `${what}, ${where}: ${f.lines.join(' ')}`,
            );
        }
    expect([...missing]).toEqual([]);
    // The runs do produce such findings: the test is not passing on an empty set.
    expect(seen.size).toBeGreaterThan(0);
  });

  it('has each line of its text in the line of values or in the list behind it', () => {
    let count = 0;
    for (const { what, res } of runs())
      for (const { where, items } of lists(res))
        for (const item of items) {
          const { brief, why, bodyLines } = describeItem(item, [], { list: items, design: res });
          if (!why) continue;
          count++;
          const shown = [...(brief ? [briefLine(brief)] : []), why.sentence, ...(why.notes ?? [])];
          const texts = shown.map((l) => lineText(l).replace(/\.$/, ''));
          for (const l of bodyLines)
            expect(texts, `${what}, ${where}: ${item.name}`).toContain(l.replace(/\.$/, ''));
        }
    expect(count).toBeGreaterThan(0);
  });

  it('gives the text without its advice where it names the fix, so the fix reads once', () => {
    for (const { what, res } of runs())
      for (const { where, items } of lists(res))
        for (const item of items) {
          const f = describeItem(item, [], { list: items, design: res });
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
          // A reader's lines end on the fix, which they give once.
          const shown = findingLines(f).map(lineText);
          expect(shown[shown.length - 1]).toBe(f.fixText);
          expect(shown.filter((l) => l === f.fixText)).toHaveLength(1);
        }
    // A search that reached its limit has a text that carries its own advice.
    const member = { path: [], unknown: 'V(x)' } as unknown as SearchData;
    const limited = textOf({
      kind: 'limit',
      data: { members: [member], limit: 'evaluations', count: 2000 },
    });
    expect(limited.lines).toHaveLength(2);
    expect(limited.bodyLines).toEqual(limited.lines.slice(0, 1));
    expect(limited.fixText).toBe(limited.lines[1]);
  });
});

describe('the fix, kind by kind, on a table whose drain voltages start at 0.3 V', () => {
  const run = (path: string): SheetResult => runSheet(sheet(path), short);
  /** The telescopic amplifier with a load at its mirror node. Some of its node voltages then depend on
   *  one another. */
  const file = loadedAt('ar', wholeFile('otas/telescopic-cascode-ota'));
  const grouped = linesOfFile(file);
  /** A device whose drain voltages start low enough that only one end of the operating range fails. */
  const low = generateDemoDevice({
    vds: { min: 0.05, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.3 },
  });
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
    return describeItem(item, [], { list: items, design: res }).fixText;
  };
  const failed = (kind: string, name: string) => (i: Item) =>
    i.status === 'failed' && i.cause.kind === kind && i.name === name;

  it('a voltage that the table does not reach: load a table that reaches it', () => {
    expect(fixOfItem(run('stages/sampling-switch.json'), failed('outside-table', 'sw'))).toBe(
      'Load a table to V_DS = 50\u00a0mV.',
    );
  });

  it('a search whose relation reads one of the transistors past their tables: that transistor alone', () => {
    // The tail transistor is outside its table too, at the low end. The input voltage does not read it.
    expect(
      fixOfItem(run('multistage/fd-telescopic-ota.json'), failed('no-crossing', 'V(tail)')),
    ).toBe('Load a table to V_DS = 0\u00a0V.');
  });

  it('a set whose members read each other: the simplification that finds them apart', () => {
    // The search of the tail voltage, as a member of a set that held node an meanwhile.
    const res = run('multistage/fd-telescopic-ota.json');
    const { item, items } = find(res, failed('no-crossing', 'V(tail)'));
    if (item.status !== 'failed' || item.cause.kind !== 'no-crossing') throw new Error('no search');
    const own = item.cause.data;
    const data = {
      ...own,
      set: [own, { ...own, unknown: 'V(an)' }],
      given: [{ name: 'V(an)', value: 0.6, unit: 'V' }],
      separatedBy: ['no-channel-length-modulation'],
    };
    const inSet: Item = { ...item, cause: { kind: 'no-crossing', data } };
    expect(describeItem(inSet, [], { list: items, design: res }).fixText).toBe(
      'Ignore the drain effects of the sheet, so that the tool solves that circuit first.',
    );
  });

  it('never asks the designer to declare a simplification the sheet already declares', () => {
    const declared = runSheet(
      { ...grouped, simplifications: ['no-channel-length-modulation'] },
      low,
    );
    const fixes = lists(declared).flatMap(({ items }) =>
      items
        .filter((i) => i.status !== 'ok')
        .map((i) => describeItem(i, [], { list: items, design: declared }).fixText ?? ''),
    );
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.filter((f) => f.startsWith('Ignore the drain effects'))).toEqual([]);
  });

  it('names no declaration for a set inside a block, where none changes how the set is solved', () => {
    // The searches in a block never start from the simplified circuit, whichever sheet ignores drain effects.
    const { imposed, metadata, ...inner } = file;
    const top = (over: object, entry: object = {}) =>
      runSheet(
        linesOfFile({
          formatVersion: 3,
          title: 'top',
          params: file.params!.filter((p) => /^(VDD|CM_.*)$/.test(p.name)),
          imposed,
          metadata,
          sheets: [
            { name: 'ota', sheet: { ...inner, ports: ['vdd', 'vinp'], imposed: { vinn: 'find' } } },
          ],
          blocks: [
            {
              name: 'ota',
              ref: 'ota',
              ports: { vdd: 'vdd', vinp: 'vinp' },
              params: { CM_dc: 'CM_dc' },
              ...entry,
            },
          ],
          ...over,
        }),
        low,
      );
    for (const res of [
      top({}),
      top({ simplifications: ['no-channel-length-modulation'] }),
      top({}, { simplifications: ['no-channel-length-modulation'] }),
    ]) {
      const texts = lists(res).flatMap(({ items }) =>
        items
          .filter((i) => i.status === 'failed' && i.name === 'V(b)')
          .map((i) => describeItem(i, [], { list: items, design: res })),
      );
      console.log(
        res.verdict?.verdict,
        texts.map((t) => [t.lines, t.fixText]),
      );
      expect(texts.map((t) => t.fixText).filter((f) => f?.startsWith('Ignore'))).toEqual([]);
    }
  });

  it('a value withheld on a failed search takes that search’s fix', () => {
    const res = run('multistage/fd-telescopic-ota.json');
    const { item: withheld, items } = find(
      res,
      (i) => i.status === 'withheld' && i.on.some((r) => r.name === 'V(tail)'),
    );
    expect(describeItem(withheld, [], { list: items }).fixText).toBe(
      'Load a table to V_DS = 0\u00a0V.',
    );
    // Without the list it reads, a withheld item names no fix rather than a guess.
    expect(describeItem(withheld).fix).toBeUndefined();
  });
});

describe('the fix, from a sheet’s own statements', () => {
  it('a name the sheet does not define: define it, or change what reads it', () => {
    const res = runSheet(bogus, table);
    const items = res.items ?? [];
    const av = items.find((i) => i.name === 'Av' && i.status === 'failed') as Item;
    expect(av).toBeDefined();
    expect(describeItem(av, [], { list: items }).fixText).toBe('Define bogus, or change Av.');
  });

  it('a statement the netlist check refuses: its own words, not that there is a problem', () => {
    const file = amplifier({ feedback: { out: 'nope' } });
    const items = runSheet(linesOfFile(file), table).items ?? [];
    const failed = items.find((i) => i.status === 'failed') as Item;
    const said = findingLines(describeItem(failed, [], { list: items })).map(lineText);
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
  // The search for the source node of the input pair leaves this table, so nothing that reads the node has
  // a value.
  const res = runSheet(sheet('multistage/fd-telescopic-ota.json'), short);

  it('names the search each check follows from, not a generic reason', () => {
    expect(res.verdict?.verdict).toBe('undetermined');
    const na = res.checks.filter((c) => c.status === 'na');
    expect(na.length).toBeGreaterThan(0);
    for (const c of na)
      expect(c.detail).toBe('Not calculated, because no value was found for V(tail).');
  });

  it('does not call a declared name undefined, and says so of a name nothing declares', () => {
    const messages = res.warnings.map((w) => w.message);
    // The search says that it was not found, and nothing that reads it is a finding of its own.
    expect(messages.filter((m) => m.includes('The tool found no V(tail) '))).toHaveLength(1);
    expect(messages.some((m) => m.includes('Av') || m.includes('gm_pair'))).toBe(false);
    expect(messages.some((m) => /not define/.test(m))).toBe(false);
    const typo = runSheet(bogus, table);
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
  /** Whether every device, search and block of a run has its number. */
  const designed = (r: SheetResult): boolean =>
    incompleteOn(r.items ?? []).every((i) => i.kind === 'value');

  it('never stands, whichever quantity of whichever transistor is taken away', () => {
    for (const path of ['stages/cs-amp-diode-load', 'otas/five-transistor-ota']) {
      const whole = wholeFile(path);
      const without = (name: string, key: string): FileSheet => ({
        ...whole,
        transistors: whole.transistors!.map((t) =>
          t.name === name
            ? (Object.fromEntries(Object.entries(t).filter(([k]) => k !== key)) as typeof t)
            : t,
        ),
      });
      for (const t of whole.transistors!)
        for (const key of ['L', 'W', 'gm_id', 'id'].filter((k) => k in t)) {
          const r = runSheet(linesOfFile(without(t.name, key)), table);
          const what = `${path} ${t.name} ${key}`;
          expect(r.verdict?.verdict, what).toBe('undetermined');
          expect(designed(r) && stands(r), what).toBe(false);
        }
    }
  });
});

describe('the verdict over a block that cannot be read', () => {
  it('withholds a value to find on a transistor with no table, only where its statement reads it', () => {
    // Transistor M1 is outside its table at each value of x. The channel type of M2 has no table.
    const run = (y: string) => {
      const doc = linesOfFile(
        searching(
          [sought('x', 0.2, 1)],
          { y: 0.01 },
          {
            equations: [{ name: 'y', expr: y }],
            transistors: [
              { name: 'M2', type: 'p', L: 5e-7, gm_id: 12, id: 1e-5, vds: 0.9 },
              { name: 'M1', type: 'n', L: 5e-7, gm_id: 12, id: 1e-5, vds: 'x + 30' },
            ],
          },
        ),
      );
      const items = evaluateSheet(doc, nOnly, noTables).items ?? [];
      const x = items.find((i) => i.kind === 'search' && i.name === 'x') as Item;
      const text = findingLines(describeItem(x, [], { list: items }));
      return { x, text: text.map(lineText).join(' ') };
    };
    const unread = run('M1.gds/M1.gm*x');
    expect(unread.x.status).toBe('failed');
    expect(unread.text).toMatch(/V_DS of M1 .*, the end of its table/);
    expect(unread.text).not.toMatch(/p-channel|M2/);
    const read = run('M1.gds/M1.gm*x + 0*M2.gm');
    expect(read.x).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'transistor', path: [], name: 'M2', cause: 'not-read', device: 'no-type' }],
    });
    expect(read.text).toBe(
      'x is not calculated, because transistor M2 has no table. Load a p-channel table.',
    );
  });

  it('says once that a block does not provide a value', () => {
    const doc = besideBlock({ equations: [{ name: 'extra', expr: 'b.nothere * 2' }], checks: [] });
    const said = runSheet(doc, table).warnings.filter((w) => w.message.includes('nothere'));
    expect(said.map((w) => [w.rule, w.message])).toEqual([
      [
        'sheet-provide-coverage',
        'extra reads b.nothere, and block b does not provide nothere. ' +
          'Add nothere to the values that b provides, or change extra.',
      ],
    ]);
  });

  it('says once that a block does not provide the value that a check reads', () => {
    const doc = besideBlock({
      checks: [{ id: 'extra', kind: 'critical', lhs: 'b.nothere', op: '>=', rhs: 1 }],
    });
    const r = runSheet(doc, table);
    const said = r.warnings.filter((w) => w.message.includes('nothere'));
    expect(said.map((w) => [w.rule, w.message])).toEqual([
      [
        'sheet-provide-coverage',
        'extra reads b.nothere, and block b does not provide nothere. ' +
          'Add nothere to the values that b provides, or change extra.',
      ],
    ]);
    // The text of the check tells the same problem, so a screen that shows it leaves this one out.
    const item = r.items!.find((i) => i.kind === 'requirement' && i.name === 'extra')!;
    expect(tellsFinding(item, r.items!, said[0])).toBe(true);
    const other = r.items!.find((i) => i.kind === 'sheet')!;
    expect(tellsFinding(other, r.items!, said[0])).toBe(false);
  });

  it('waits on the transistor of the sheet itself where that one has no table', () => {
    const resolver = Object.assign((): undefined => undefined, {
      ownDevice: { name: 'n-channel device', problem: 'no-type' as const },
    });
    const r = runSheet(sheet('stages/source-follower.json'), undefined, resolver);
    const searches = r.items!.filter((i) => i.kind === 'search');
    expect(searches.length).toBeGreaterThan(0);
    for (const i of searches)
      expect(i).toMatchObject({ status: 'withheld', on: [{ kind: 'transistor' }] });
  });

  it('names the device to load and no search, where a set reads a block with no table', () => {
    // At the low end of its range, a search of this set also leaves the table of a transistor that
    // has one. No trial value gives the p-channel blocks a table, so that is what stops it.
    const path = 'otas/telescopic-cascode-ota.json';
    // The p-channel transistors, and the bias block with one inside.
    const pNames = ['casc_p', 'casc_pr', 'cbp', 'mir', 'mirr'];
    const n: DeviceTable = {
      ...table,
      meta: { ...table.meta, polarity: { device: 'n', signedInput: false } },
    };
    const res = evaluateSheet(
      sheet(path),
      n,
      Object.assign(() => undefined, { byPolarity: () => [] }),
    );
    const failed = (res.items ?? []).filter((i) => i.status === 'failed');
    expect([...new Set(failed.map((i) => i.path[0] ?? i.name))].sort()).toEqual(pNames);
    expect(res.verdict?.verdict).toBe('undetermined');
    const searches = (res.items ?? []).filter((i) => i.kind === 'search' && !i.path.length);
    expect(searches.length).toBeGreaterThan(1);
    // Each waits on the missing table, and none is a failure of its own.
    for (const s of searches) expect(s.status, s.name).toBe('withheld');
  });

  it('names the block first, and what reads its outputs waits on it rather than failing', () => {
    const doc = sheet('otas/five-transistor-ota.json', (file) => ({
      ...file,
      transistors: file.transistors!.map((m) =>
        m.name === 'ldr' || m.name === 'ld' ? { ...m, device: 'not-loaded' } : m,
      ),
    }));
    const res = runSheet(doc, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    // The roots, and nothing that only follows from them.
    expect(res.verdict?.failed.map((f) => [f.kind, pathOfItem(f), f.cause.kind])).toEqual([
      ['transistor', 'ldr', 'not-read'],
      ['transistor', 'ld', 'not-read'],
    ]);
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because no table of not-loaded is loaded, and transistors ldr and ld are sized on it. Load a table of not-loaded.',
    ]);
    // A value that reads the two transistors is withheld on them, never failed on its own.
    const gm = res.items?.find((i) => i.kind === 'value' && i.path.length === 0 && i.name === 'Ai');
    expect(gm).toMatchObject({ status: 'withheld' });
    if (gm?.status === 'withheld')
      expect(gm.on.map((o) => [o.kind, pathOfItem(o), o.cause])).toEqual([
        ['transistor', 'ld', 'not-read'],
        ['transistor', 'ldr', 'not-read'],
      ]);
  });
});

describe('the reason of a verdict', () => {
  it('has the full text of a requirement that fails inside a block', () => {
    const inner: FileSheet = {
      ...{ formatVersion: 3, title: 'stage', ports: ['d', 'g', 's'] },
      transistors: [{ ...wired('M1', 'n', 'd g s s'), L: 5e-7, W: 1e-5 }],
      checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm_gds', op: '>=', rhs: 100 }],
    };
    const doc = linesOfFile({
      ...{ formatVersion: 3, title: 'one block', imposed: { out: 0.9, in: 0.7 } },
      blocks: [{ name: 'X1', ref: 'stage', ports: { d: 'out', g: 'in', s: 'gnd' } }],
      sheets: [{ name: 'stage', sheet: inner }],
    });
    const { verdict, items } = runSheet(doc, table);
    expect(verdict?.verdict).toBe('non-compliant');
    const [what, ...detail] = verdictReason(verdict!, items).map((l) =>
      lineText(l).replaceAll('\u00a0', ' '),
    );
    expect(what).toBe('gain in block X1 fails.');
    expect(detail[0]).toMatch(
      /^gm_gds of transistor M1 is .+, and gain in block X1 requires at least 100 V\/V\.$/,
    );
  });
});

describe('a requirement that fails, as values', () => {
  /** The line of the requirement `A >= least`, where A is `value`. */
  const lineOf = (value: number, least: number): string | undefined => {
    const res = evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'one requirement',
        params: [{ name: 'A', owner: 'choice', value, unit: 'V' }],
        checks: [{ id: 'floor', kind: 'critical', lhs: 'A', op: '>=', rhs: least }],
      }),
      table,
    );
    const { brief } = describeItem(res.items!.find((i) => i.name === 'floor')!) ?? {};
    return brief && lineText(briefLine(brief));
  };

  it('has the value, the limit and the difference', () => {
    expect(lineOf(0.5, 1)).toBe('floor 0.5\u00a0V\u00a0/\u00a01\u00a0V\u00a0\u221250\u00a0%');
  });

  it('has no percentage of a limit of zero', () => {
    expect(lineOf(-0.1, 0)).toBe('floor \u22120.1\u00a0V\u00a0/\u00a00\u00a0V');
  });

  it('is not there where the requirement holds', () => {
    expect(lineOf(2, 1)).toBeUndefined();
  });
});
