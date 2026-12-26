// A sheet with a mistake: what its verdict is, at the design point and at the ends of its operating
// range, and what waits on the mistake.

import { describe, expect, it } from 'vitest';
import { describe as describeItem } from '../describe';
import { runSheet } from '../index';
import { table, wholeFile } from '../library.fixtures';
import type { Item } from '../states';
import type { SheetResult } from '../types';
import { linesOfFile, oneTransistor, sought } from './file.fixtures';
import { readSheet, type FileSheet } from './index';

/** The five-transistor OTA with a change. Its requirements are advisory, so that none decides the verdict. */
function changed(change: (file: FileSheet) => object = () => ({})): SheetResult {
  const file = structuredClone(wholeFile('otas/five-transistor-ota'));
  file.checks = file.checks!.map((c) => ({ ...c, kind: 'advisory' }));
  return runSheet(readSheet({ ...file, ...change(file) }).lines!, table);
}
const endsOf = (res: SheetResult) => res.rangeEnds!.map((e) => e.verdict?.verdict);
/** The items that decide an undetermined verdict, each with its range end. */
const decidedBy = (res: SheetResult) =>
  res.verdict!.failed.map((i) => [i.kind, [...i.path, i.name].join('.'), i.end]);

describe('a sheet with a mistake', () => {
  it('is compliant without it', () => {
    const res = changed();
    expect(res.verdict?.verdict).toBe('compliant');
    expect(endsOf(res)).toEqual(['compliant', 'compliant']);
  });

  it.each<[string, (file: FileSheet) => object, string]>([
    [
      'the tolerance of a requirement',
      (f) => ({ checks: f.checks!.map((c, k) => (k ? c : { ...c, op: '==', tolPct: -1 })) }),
      'tolPct of requirement gain-spec is -1.',
    ],
    [
      'the operator of a requirement',
      (f) => ({ checks: f.checks!.map((c, k) => (k ? c : { ...c, op: '>>' })) }),
      'op of requirement gain-spec is >>.',
    ],
    [
      'the name of a terminal',
      (f) => ({
        transistors: f.transistors!.map((m) => (m.name === 'tail' ? { ...m, bulk: 'gnd' } : m)),
      }),
      'bulk is not a key of transistor tail.',
    ],
    [
      'the syntax of an equation',
      (f) => ({ equations: [...f.equations!, { name: 'z', expr: '((' }] }),
      'z has a syntax error in ((.',
    ],
    [
      'the name of a value that a block takes',
      (f) => ({ blocks: f.blocks!.map((b) => ({ ...b, params: { ...b.params, nope: 1 } })) }),
      'Block bias sets nope, but its sheet has no input of that name.',
    ],
  ])('in %s is undetermined, and compliant at no range end', (_, change, message) => {
    const res = changed(change);
    expect(res.verdict?.verdict).toBe('undetermined');
    for (const end of endsOf(res)) expect([undefined, 'undetermined']).toContain(end);
    const errors = res.warnings.filter((w) => w.severity === 'error');
    expect(errors.map((w) => w.message).join(' ')).toContain(message);
  });

  it.each([
    ['has a syntax error', '((', undefined],
    ['reads a name that nothing defines', 'nothing_here', undefined],
    ['gives no number', 'sqrt(0-1)', 'undetermined'],
  ])(
    'at an end of the operating range that %s keeps its design point, and the end decides',
    (_, min, end) => {
      const res = changed((f) => ({
        params: f.params!.map((p) =>
          p.name === 'CM_dc' ? { ...p, operatingRange: { min, max: 'CM_hi' } } : p,
        ),
      }));
      expect(res.designPoint?.verdict).toBe('compliant');
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(endsOf(res)[0]).toBe(end);
      expect(decidedBy(res)[0]).toEqual(['sheet', '', 'CM_dc=lo']);
      // The design point holds no copy of the finding.
      for (const [, , at] of decidedBy(res)) expect(at).toBeDefined();
    },
  );

  it('in the sheet of a block leaves that block undetermined, and no other one', () => {
    const res = changed((f) => ({
      sheets: f.sheets!.map((s) =>
        s.name === 'mirrors-bias/nmos-bias-reference'
          ? {
              ...s,
              sheet: {
                ...s.sheet,
                equations: [...(s.sheet.equations ?? []), { name: 'z', expr: '((' }],
              },
            }
          : s,
      ),
    }));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(decidedBy(res)).toEqual([['value', 'bias.z', undefined]]);
    const own = Object.fromEntries(res.blocks!.map((b) => [b.name, b.verdict?.verdict]));
    const { bias, ...others } = own;
    expect(bias).toBe('undetermined');
    expect(new Set(Object.values(others))).toEqual(new Set(['compliant']));
  });
});

describe('a block whose parent gives it no value', () => {
  it('waits on the search in the list of the parent, and on its input in its own list', () => {
    // No x from 0 to 1 gives 10, and the current of the block is a part of x.
    const stage = oneTransistor(
      { L: 5e-7, gm_id: 10, id: 'I', vds: 0.6 },
      {
        params: [{ name: 'I', owner: 'spec', value: 1e-5, unit: 'A' }],
        equations: [{ name: 'twice', expr: 'I*2' }],
        provides: ['M1.gm'],
      },
    );
    const res = runSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'parent',
        params: [sought('x', 0, 1)],
        required: { 'x + x^3': 10 },
        sheets: [{ name: 'stage', sheet: stage }],
        blocks: [{ name: 'c', ref: 'stage', params: { I: 'x*1e-5' } }],
        equations: [{ name: 'gain', expr: 'c.M1.gm*1e4' }],
      }),
      table,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    const inParent = res.items!.find((i) => i.kind === 'sheet' && i.path.join() === 'c')!;
    expect(describeItem(inParent).lines).toEqual([
      'Block c is not calculated, because no value was found for x.',
    ]);
    const inBlock = res.blocks![0].items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
    expect(describeItem(inBlock, ['c']).lines).toEqual([
      'Block c is not calculated, because its parent sheet gives it no value for I.',
    ]);
    expect(res.values).not.toHaveProperty('gain');
    // What waits inside the block names the x of the parent the same way in the two lists.
    const why = 'is not calculated, because no value was found for x.';
    const lines = [`twice in block c ${why}`, `Transistor c.M1 ${why}`];
    const text = (items: readonly Item[], within: string[]): string[] =>
      items
        .filter((i) => i.name === 'twice' || i.kind === 'device')
        .flatMap((i) => describeItem(i, within).lines);
    expect(text(res.items!, [])).toEqual(lines);
    expect(text(res.blocks![0].items!, ['c'])).toEqual(lines);
  });
});

describe('a transistor outside its table', () => {
  it('is the reason of each transistor that waits on it', () => {
    // The table ends at 2 µm.
    const res = changed((f) => ({
      params: f.params!.map((p) => (p.name === 'L_in' ? { ...p, value: 0.5 } : p)),
    }));
    const tail = (items: readonly Item[] | undefined, path: string): Item | undefined =>
      items?.find((i) => i.kind === 'device' && i.path.join() === path);
    const why = ['Transistor tail is not calculated, because transistor in is outside its table.'];
    expect(describeItem(tail(res.items, 'tail')!).lines).toEqual(why);
    const own = res.blocks!.find((b) => b.name === 'tail')!;
    expect(describeItem(tail(own.items, '')!, ['tail']).lines).toEqual(why);
  });
});
