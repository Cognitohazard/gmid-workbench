// The calculation of a sheet file. Each sheet of the library gives the numbers that it gives in the
// earlier format, though the file states no search. A sheet with a statement too few or too many names it
// first, and has a number only for what does not depend on it.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../../corners';
import type { DeviceTable } from '../../types';
import { countStatements } from '../count';
import { evaluateLines } from '../eval';
import { runSheet } from '../index';
import { ldo } from '../ldo.fixtures';
import { libraryEntries, REFS, table } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { DEFAULT_SETTINGS } from '../settings';
import { treeOf } from '../structure';
import type { SheetBlockReport, SheetDoc, SheetResult, SizingReport } from '../types';
import { convertSheet } from './convert';
import type { FileSheet, FileSized, FileTransistor } from './form';
import { readSheet } from './read';

/** Searches that end close enough to their roots to compare two ways to write one circuit. */
const settings = {
  ...DEFAULT_SETTINGS,
  solveTolRel: 1e-12,
  solveEvaluations: 1e5,
  solveSweeps: 40,
};

const calculated = (file: FileSheet, t: DeviceTable = table): SheetResult =>
  evaluateLines(readSheet(file).lines!, t, undefined, { settings, rangePoint: 'none' });

/** What the author of a converted sheet still has to write. The earlier format does not say which voltage
 *  a supply has that only one current reads, and it types both outputs of a differential stage, though the
 *  circuit gives only their mean. */
const BY_HAND: Readonly<Record<string, (file: FileSheet) => FileSheet>> = {
  ...Object.fromEntries(
    ['pmos-bias-diode', 'pmos-bias-reference', 'pmos-cascode-bias'].map((name) => [
      `mirrors-bias/${name}`,
      (file: FileSheet): FileSheet => ({ ...file, imposed: { vdd: 'VDD', ...file.imposed } }),
    ]),
  ),
  ...Object.fromEntries(
    [
      'applications/gm-c-filter-pole',
      'multistage/fd-telescopic-ota',
      'multistage/fd-two-stage-ota',
    ].map((path) => [
      path,
      (file: FileSheet): FileSheet => ({
        ...file,
        required: { '(V(outp) + V(outn))/2': Object.values(file.required!)[0] },
      }),
    ]),
  ),
};

const converted = (path: string, doc: SheetDoc): FileSheet => {
  const file = convertSheet(doc, { library: REFS, path }).file!;
  return BY_HAND[path]?.(file) ?? file;
};

/** The size and the bias of each transistor by its path. The transistor of a small sheet has no name in
 *  the earlier format. */
function sizesOf(res: SheetResult): Map<string, SizingReport> {
  const out = new Map<string, SizingReport>();
  const visit = (at: Pick<SheetBlockReport, 'sizing' | 'blocks'>, path: string): void => {
    if (at.sizing) out.set(path, at.sizing);
    for (const b of at.blocks ?? []) visit(b, path ? `${path}.${b.name}` : b.name);
  };
  visit(res, '');
  return out;
}

const apart = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

/** A transistor on its nodes, given in the order drain, gate, source and body. */
function wired(name: string, type: 'n' | 'p', nodes: string) {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b };
}

describe('a circuit of the earlier format, as a file', () => {
  for (const { path, doc } of [...libraryEntries(), { path: 'an LDO', doc: ldo }])
    it(`has the numbers of ${path}`, () => {
      const old = runSheet(doc, table, undefined, REFS, { settings });
      const res = calculated(converted(path, doc));
      const [was, is] = [sizesOf(old), sizesOf(res)];
      const far: string[] = [];
      for (const [name, x] of was) {
        const y =
          is.get(name) ??
          [...is].find(([n]) => !was.has(n) && n.split('.').slice(0, -1).join('.') === name)?.[1];
        for (const q of ['W', 'L', 'id', 'vgs'] as const) {
          const [a, b] = [x[q], y?.[q]] as [number, number];
          if (!(apart(a, b) <= 1e-9)) far.push(`${name}.${q}: ${a} is ${b}`);
        }
      }
      // The region of a small sheet's transistor is a check of that transistor in the file.
      for (const c of old.checks) {
        if (c.id === 'region') continue;
        const d = res.checks.find((x) => x.id === c.id);
        if (!(apart(c.lhsValue, d?.lhsValue as number) <= 1e-9))
          far.push(`${c.id}: ${c.lhsValue} is ${d?.lhsValue}`);
      }
      expect(far).toEqual([]);
    });
});

/** A five-transistor OTA with the choices of its designer: a length and a gm/ID for the pair, the mirror
 *  and the tail, and the tail current. Nothing in it says how its node voltages are found. */
const ota = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'five-transistor OTA',
    params: [{ name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' }],
    ports: ['vdd', 'inp', 'inn', 'vb'],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
    equations: [],
    checks: [],
    ...over,
  }) as FileSheet;

/** The transistors without the gm/ID of M3: a required output voltage then gives its gate voltage. */
const withoutMirrorBias = (file: FileSheet): FileTransistor[] =>
  file.transistors!.map((t) => {
    const { gm_id: _, ...rest } = t as FileSized;
    return t.name === 'M3' ? rest : t;
  }) as FileTransistor[];

describe('a circuit with the choices of its designer and nothing more', () => {
  const res = calculated(ota());
  const at = (name: string) => res.blocks!.find((b) => b.name === name)!.sizing!;

  it('has each size and each node voltage', () => {
    expect(res.verdict?.verdict).toBe('feasible');
    for (const name of ['M1', 'M2', 'M3', 'M4', 'M5']) expect(at(name).W).toBeGreaterThan(0);
    expect(at('M2').W).toBeCloseTo(at('M1').W, 20);
    expect(res.values['V(vb)']).toBeCloseTo(at('M5').vgs, 12);
    expect(0.9 - res.values['V(tail)']).toBeCloseTo(at('M1').vgs, 9);
  });

  it('balances the current of each node', () => {
    expect(at('M1').id + at('M2').id).toBeCloseTo(2e-5, 14);
    expect(at('M3').id).toBeCloseTo(at('M1').id, 14);
    expect(at('M4').id).toBeCloseTo(at('M2').id, 14);
  });

  it('has the same numbers for every order of its entries', () => {
    const file = ota();
    const { imposed = {}, transistors = [] } = file;
    const back = calculated({
      ...file,
      imposed: Object.fromEntries(Object.entries(imposed).reverse()),
      transistors: [...transistors].reverse(),
    });
    expect(Object.keys(back.values).sort()).toEqual(Object.keys(res.values).sort());
    const moved = Object.entries(res.values).filter(
      ([name, v]) => !(apart(v, back.values[name]) <= 1e-9),
    );
    expect(moved).toEqual([]);
  });

  it('takes a current source with a typed number as its tail', () => {
    const back = calculated(
      ota({
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
        ports: ['vdd', 'inp', 'inn'],
        transistors: ota().transistors!.filter((t) => t.name !== 'M5'),
        elements: [{ name: 'I0', kind: 'I', between: ['tail', 'gnd'], value: 2e-5 }],
      }),
    );
    expect(back.verdict?.verdict).toBe('feasible');
    for (const v of ['V(tail)', 'V(x)', 'V(out)'])
      expect(back.values[v]).toBeCloseTo(res.values[v], 9);
  });

  it('reads a transistor used as a capacitor at the voltage of its nodes', () => {
    const cap = { ...wired('MC', 'n', 'gnd out gnd gnd'), L: 1e-6, W: 1e-5, region: 'none' };
    const back = calculated(ota({ transistors: [...ota().transistors!, cap] }));
    expect(back.verdict?.verdict).toBe('feasible');
    expect(back.values['V(out)']).toBeCloseTo(res.values['V(out)'], 9);
    expect(back.values.MC__cgg).toBeGreaterThan(0);
  });

  it('comes back from its sizes', () => {
    const sized = ota({
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: res.values['V(vb)'] },
      transistors: (ota().transistors as FileSized[]).map(({ name, type, d, g, s, b, L }) => ({
        ...{ name, type, d, g, s, b, L },
        W: at(name).W,
      })),
    });
    const back = calculated(sized);
    for (const v of ['V(tail)', 'V(x)', 'V(out)'])
      expect(back.values[v]).toBeCloseTo(res.values[v], 8);
  });
});

describe('the voltage of a node by its name', () => {
  it('is read in an equation and in a check', () => {
    const res = calculated(
      ota({
        equations: [{ name: 'offset', expr: 'V(out) - V(x)', unit: 'V' }],
        checks: [{ id: 'high', kind: 'critical', lhs: 'V(out)', op: '>=', rhs: 'V(inn) - 0.3' }],
      }),
    );
    expect(res.values.offset).toBe(res.values['V(out)'] - res.values['V(x)']);
    // The mirror and the pair are equal on both sides, so both sides have one voltage.
    expect(res.values.offset).toBeCloseTo(0, 4);
    expect(res.checks.find((c) => c.id === 'high')).toMatchObject({
      lhsValue: res.values['V(out)'],
      rhsValue: 0.9 - 0.3,
    });
  });

  it('is what a requirement keeps, with the statement that then has to go', () => {
    const file = ota({ required: { 'V(out)': 'V(vdd)/2' } });
    const res = calculated({ ...file, transistors: withoutMirrorBias(file) });
    expect(res.values['V(out)']).toBeCloseTo(0.9, 9);
    // The mirror takes the gate drive that puts the output there.
    expect(1.8 - res.values['V(x)']).toBeCloseTo(0.9, 6);
  });
});

/** The first finding of a sheet as its text, with the verdict. */
const said = (file: FileSheet): [string | undefined, string | undefined] => {
  const res = calculated(file);
  const [first] = res.warnings.filter((w) => w.severity === 'error');
  return [res.verdict?.verdict, first?.message];
};

/** The OTA with one key of one transistor cleared, or set. */
const changed = (name: string, key: string, value?: unknown): FileSheet =>
  ota({
    transistors: ota().transistors!.map((t) => {
      if (t.name !== name) return t;
      const { [key]: _, ...rest } = t as unknown as Record<string, unknown>;
      return value === undefined ? rest : { ...rest, [key]: value };
    }),
  });

describe('a sheet with a mistake', () => {
  const { params = [], transistors = [] } = ota();
  const renamed = transistors.map((t) =>
    Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v === 'out' ? 'b.x' : v])),
  );

  const nowhere = {
    ports: ['vdd', 'inp'],
    imposed: { vdd: 1.8, inp: 0.6 },
    transistors: [{ ...wired('M1', 'n', 'out inp gnd gnd'), L: 5e-7 }],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 'nope' }],
  };

  it('is calculated around a value whose name holds a dot, which nothing can read', () => {
    const more = ota({ params: [...params, { name: 'b.x', owner: 'choice', value: 2 }] });
    expect(calculated(more).values['V(out)']).toBe(calculated(ota()).values['V(out)']);
  });

  it.each<[string, Parameters<typeof ota>[0]]>([
    ['a node whose name holds a dot', { transistors: renamed }],
    ['a load whose value is a name that nothing defines', nowhere],
  ])('is undetermined with %s', (_, over) => {
    const res = calculated(ota(over));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values['V(out)']).toBeUndefined();
    // Each name that a relation reads is an unknown, so what waits on it can be found.
    const { unknowns, relations } = treeOf(readSheet(ota(over)).lines!).graph;
    const ids = new Set(unknowns.map((u) => u.id));
    expect(relations.flatMap((x) => x.reads).filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe('a sheet with a statement too few or too many', () => {
  it('names what is left to set, and calculates what does not wait on it', () => {
    const whole = calculated(ota());
    const noTail = ota({ params: [{ name: 'I_tail', owner: 'choice', unit: 'A' }] });
    expect(said(noTail)).toEqual(['undetermined', 'I_tail is left to set. Give it a value.']);
    // The voltages follow from the gm/ID of each transistor, and the widths wait on the current.
    const res = calculated(noTail);
    for (const v of ['V(tail)', 'V(x)', 'V(vb)'])
      expect(res.values[v]).toBeCloseTo(whole.values[v], 9);
    expect(sizesOf(res).get('M1')?.ok).not.toBe(true);
  });

  it('keeps the stated current of a transistor whose bias is left to set', () => {
    const file = changed('M5', 'gm_id');
    expect(said(file)).toEqual([
      'undetermined',
      'No statement gives V(vb), and the tool does not pick a value from the requirements yet. ' +
        'Give it a value, or a statement that sets it.',
    ]);
    // The pair and the mirror carry shares of that current, so they have their sizes.
    const [whole, res] = [calculated(ota()), calculated(file)].map(sizesOf);
    for (const name of ['M1', 'M2', 'M3', 'M4'])
      expect(res.get(name)!.W / whole.get(name)!.W).toBeCloseTo(1, 9);
    expect(res.get('M5')?.ok).not.toBe(true);
  });

  it('names what is one too many', () => {
    const [verdict, message] = said(changed('M2', 'gm_id', 12));
    expect(verdict).toBe('undetermined');
    expect(message).toMatch(
      /^One of .*gm\/ID of M2.* is one too many, because the others already give it\./,
    );
  });

  it('says that the tool does not pick a value yet', () => {
    const file = ota({
      params: [
        {
          name: 'I_tail',
          owner: 'choice',
          value: 'find',
          unit: 'A',
          range: { min: 1e-6, max: 1e-4 },
        },
      ],
    });
    expect(said(file)).toEqual([
      'undetermined',
      'No statement gives I_tail, and the tool does not pick a value from the requirements yet. ' +
        'Give it a value, or a statement that sets it.',
    ]);
  });

  /** The sheet with each statement of a transistor removed, and with one more on each. */
  const variants = (file: FileSheet): [string, FileSheet][] =>
    file.transistors!.flatMap((t, i) =>
      ['L', 'W', 'gm_id', 'id'].flatMap((key): [string, FileSheet][] => {
        const own = t as unknown as Record<string, unknown>;
        if ('placed' in t || (key === 'L' && own.L === undefined)) return [];
        const { [key]: stated, ...rest } = own;
        const more = { ...own, [key]: { W: 3.3e-6, gm_id: 14.7, id: 1.1e-5 }[key] };
        const transistors = [...file.transistors!];
        transistors[i] = (stated === undefined ? more : rest) as unknown as FileTransistor;
        return [
          [
            `${stated === undefined ? 'with' : 'without'} ${t.name}.${key}`,
            { ...file, transistors },
          ],
        ];
      }),
    );
  const circuits: [string, FileSheet][] = [
    ['the five-transistor OTA', ota()],
    ...['otas/five-transistor-ota', 'otas/telescopic-cascode-ota', 'stages/cascode-cs-amp'].map(
      (path): [string, FileSheet] => [
        path,
        converted(path, libraryEntries().find((e) => e.path === path)!.doc),
      ],
    ),
  ];
  it.each(circuits)('has a number only where the count finds one: %s', (_, file) => {
    for (const [what, sheet] of variants(file)) {
      const { lines } = readSheet(sheet);
      const { left, tooMany, choices, open } = countStatements(lines!);
      const res = calculated(sheet);
      expect([what, left.length + tooMany.length + choices > 0]).toEqual([what, true]);
      // A requirement that fails whatever is still open decides the verdict.
      expect(['undetermined', 'non-compliant'], what).toContain(res.verdict?.verdict);
      expect(
        res.items!.find((i) => i.status === 'failed'),
        what,
      ).toMatchObject({ kind: 'sheet', path: [] });
      const numbers = [...open].filter((id) => {
        const name = id.slice(2).replaceAll('.', '__');
        return (
          !id.startsWith('i:') &&
          Number.isFinite(res.values[id.startsWith('n:') ? `V(${name})` : name])
        );
      });
      expect([what, numbers]).toEqual([what, []]);
    }
  });
});

describe('a sized design of a sheet file at another condition', () => {
  const condition = (corner: string, share: number): DeviceTable => ({
    ...table,
    id: { device: 'dev', condition: { corner, temp: 27 } },
    grid: {
      ...table.grid,
      quantities: new Map(
        [...table.grid.quantities].map(([name, column]) => [
          name,
          ['id', 'gm', 'gds', 'gmb'].includes(name) ? column.map((x) => share * x) : column,
        ]),
      ),
    },
  });
  // The second one has less current at each voltage.
  const [device] = groupDevices([condition('tt', 1), condition('ss', 0.8)]);
  const at = (sheet: SheetDoc | LinedSheet): SheetResult => {
    const [tt, ss] = device.keys;
    const runs = runConditions(sheet, device, [ss], () => device, REFS, tt, { settings });
    return runs.find((r) => r.key === ss)!.result!;
  };

  it.each([
    'mirrors-bias/cascode-current-mirror',
    'otas/degenerated-differential-pair',
    'stages/cs-amp-resistive-load',
  ])('keeps each width and gives the numbers of the earlier format: %s', (path) => {
    const { doc } = libraryEntries().find((e) => e.path === path)!;
    const [old, res] = [at(doc), at(readSheet(converted(path, doc)).lines!)];
    expect(res.verdict?.verdict).toBe(old.verdict?.verdict);
    // The gm/ID that a sheet types is a choice in the file, and not the gm/ID of its transistor there.
    for (const c of old.checks.filter((x) => !['region', 'feasible-inversion'].includes(x.id!)))
      expect(res.checks.find((x) => x.id === c.id)!.lhsValue / c.lhsValue).toBeCloseTo(1, 8);
  });

  it('says that nothing keeps a required voltage there yet', () => {
    const file = ota({ required: { 'V(out)': 0.9 } });
    const res = at(readSheet({ ...file, transistors: withoutMirrorBias(file) }).lines!);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error')[0].message).toBe(
      'The sheet requires V(out), and the tool does not calculate yet what keeps it there at ' +
        'another condition. Use the result at the design point.',
    );
  });
});
