// The stored layout: each open sheet comes back to its place, and one in an earlier format is converted.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../src/demo';
import {
  keptAs,
  reseatDashboard,
  sanitizeDashboard,
  sheetTitle,
  withKept,
  withStoredFiles,
  type Dashboard,
  type Panel,
} from './dashboard';
import { pairOf } from './pairs.fixtures';

/** A sheet as an earlier version stored it: a bias transistor that a current flows through. */
const earlier = (title: string, over: object = {}) => ({
  title,
  polarity: 'n',
  params: [
    { name: 'I_ref', value: 1e-5, unit: 'A', role: 'choice', min: 1e-6, max: 1e-4 },
    { name: 'gm_id', value: 12, unit: '1/V', role: 'choice' },
  ],
  equations: [],
  givens: { L: '5e-7', id: 'I_ref', gm_id: 'gm_id', vds: 'vgs' },
  checks: [],
  ...over,
});
const file = (title: string): sheetFile.FileSheet => ({
  formatVersion: sheetFile.FILE_VERSION,
  title,
});

const layout = (sheets: readonly object[], activeSheet = 0) => ({
  tabs: [{ id: 'charts', name: 'Charts', panels: [] }],
  activeTab: 0,
  sheets: sheets.map((sheet, i) => ({
    ...{ id: `sheet-${i}`, xExpr: '', yExpr: '', render: 'sheet' },
    ...sheet,
  })),
  activeSheet,
});
const titles = ({ sheets }: { sheets: readonly Panel[] }): string[] => sheets.map(sheetTitle);
/** What a reload gives back. */
const reloaded = (d: Dashboard): Dashboard => sanitizeDashboard(JSON.parse(JSON.stringify(d)))!;

describe('the open sheets', () => {
  it('come back to their places, and the same sheet is shown', () => {
    const sheets = [{ sheet: earlier('a') }, { file: file('b') }, { sheet: earlier('c') }];
    for (const shown of sheets.keys()) {
      const back = reloaded(sanitizeDashboard(layout(sheets, shown))!);
      expect(titles(back)).toEqual(['a', 'b', 'c']);
      expect(back.activeSheet).toBe(shown);
    }
  });

  it('are converted once, and each keeps what the conversion changed', () => {
    const [panel] = sanitizeDashboard(layout([{ sheet: earlier('a') }]))!.sheets;
    expect(panel.pair?.sheet).toMatchObject({ formatVersion: sheetFile.FILE_VERSION, title: 'a' });
    expect(panel.pair?.design).toMatchObject({ title: 'a', sheet: 'a' });
    expect(panel).not.toHaveProperty('sheet');
    expect(panel.report).toEqual({ removed: [], toSet: [], renamed: [] });
    const [again] = reloaded(sanitizeDashboard(layout([{ sheet: earlier('a') }]))!).sheets;
    expect(again).toEqual(panel);
  });

  it('have the sheet of a block that names one of the library', () => {
    const block = { name: 'bias', ref: 'user/ref', params: { I_ref: '2e-5' } };
    const sheets = [{ sheet: { ...earlier('a'), blocks: [block] } }];
    const library = new Map([['user/ref', earlier('ref')]]);
    const [panel] = sanitizeDashboard(layout(sheets), undefined, { shelf: { library } })!.sheets;
    expect(panel.pair?.sheet.sheets?.map(({ name }) => name)).toEqual(['user/ref']);
  });

  it('leave out one that can not be read, name it, and show the same sheet as before', () => {
    const damaged = earlier('b', { checks: [{ lhs: 'gm', op: 'about', rhs: '1e-3' }] });
    const broken = [{ sheet: damaged }, { sheet: 5 }, { file: 5 }, {}];
    const sheets = [{ sheet: earlier('a') }, ...broken, { file: file('c') }];
    const lost: string[] = [];
    const d = sanitizeDashboard(layout(sheets, 5), lost)!;
    expect(titles(d)).toEqual(['a', 'c']);
    expect(d.activeSheet).toBe(1);
    expect(lost).toEqual(['the sheet b', 'sheets[2]', 'sheets[3]', 'sheets[4]']);
  });

  it('stay as they are where another device is loaded', () => {
    const d = sanitizeDashboard(layout([{ sheet: earlier('a') }, { file: file('b') }], 1))!;
    const after = reseatDashboard(d, generateDemoDevice());
    expect(after.sheets).toBe(d.sheets);
    expect(after.activeSheet).toBe(1);
  });
});

describe('the sheet files that an earlier version stored beside its layout', () => {
  const stored = layout([{ sheet: earlier('a') }, { sheet: earlier('c') }], 1);
  const beside = (at: number, title: string, isShown = false) => ({
    ...{ at, isShown },
    panel: { id: `file-${at}`, xExpr: '', yExpr: '', render: 'sheet', file: file(title) },
  });
  const joined = (files: unknown) => sanitizeDashboard(withStoredFiles(stored, files))!;

  it('go to their places among the others', () => {
    const d = joined([beside(1, 'b'), beside(3, 'd', true)]);
    expect(titles(d)).toEqual(['a', 'b', 'c', 'd']);
    expect(d.activeSheet).toBe(3);
    expect(sheetTitle(joined([beside(1, 'b')]).sheets[2])).toBe('c');
    expect(joined([beside(1, 'b')]).activeSheet).toBe(2);
  });

  it('bring their numbers and their kept designs along', () => {
    const params = (value: number) => [{ name: 'I_ref', owner: 'choice' as const, value }];
    const [now, before] = [2e-5, 1e-5].map((i) => ({ ...file('b'), params: params(i) }));
    const { panel, ...place } = beside(1, 'b');
    const kept = [{ at: 7, file: before }];
    const [, { pair, kept: designs }] = joined([
      { ...place, panel: { ...panel, file: now, kept } },
    ]).sheets;
    expect(pair).toEqual(pairOf(now));
    expect(pair!.design.values).toEqual({ I_ref: 2e-5 });
    expect(designs).toEqual([{ at: 7, pair: pairOf(before) }]);
  });

  it('leave the layout as it is where they are broken or gone', () => {
    for (const files of [undefined, null, 'x', [], [null], [{ at: 1, panel: { file: 5 } }]])
      expect(titles(joined(files))).toEqual(['a', 'c']);
  });
});

describe('the kept designs of a sheet', () => {
  const d = sanitizeDashboard(layout([{ file: file('a') }]))!;
  const [panel] = d.sheets;
  const withDesigns = (kept: unknown): Dashboard =>
    ({ ...d, sheets: [{ ...panel, kept }] }) as Dashboard;

  it('come back with the sheet, and one that is broken is left out', () => {
    const kept = [
      { at: 1, pair: pairOf(file('a')) },
      { at: 2, pair: pairOf(file('b')) },
    ];
    expect(reloaded(withDesigns(kept)).sheets[0].kept).toEqual(kept);
    for (const broken of [null, 5, { ...kept[0], at: 'x' }, { at: 3 }, { at: 3, pair: 5 }])
      expect(reloaded(withDesigns([kept[0], broken])).sheets[0].kept).toEqual([kept[0]]);
    for (const broken of [null, 5, {}, []])
      expect(reloaded(withDesigns(broken)).sheets[0].kept).toBeUndefined();
  });

  it('have one of each design, and a time of its own for each', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((title) => pairOf(file(title)));
    const once = withKept([], a, 5);
    expect(withKept(once, a, 9)).toBe(once);
    const twice = withKept(once, b, 5);
    expect(twice.map(({ at }) => at)).toEqual([5, 6]);
    expect(keptAs(twice, b)).toBe(twice[1]);
    expect(keptAs(twice, c)).toBeUndefined();
  });
});

describe('a layout stored by an earlier version', () => {
  const chart = (slots?: (number | null)[]) => ({
    id: 'c',
    xExpr: 'gm_id',
    yExpr: 'id_w',
    family: 'l',
    ...(slots ? { slots } : {}),
  });
  const stored = (over: object, panels: object[] = [chart()]) =>
    sanitizeDashboard({ tabs: [{ id: 't', name: 'T', panels }], activeTab: 0, ...over })!;

  it('opens on the Viewer where it was on the view that sized a transistor', () => {
    expect(stored({ view: 'sizer' }).view).toBe('viewer');
    expect(stored({ view: 'picker' }).view).toBe('picker');
  });

  it('keeps the colour scale of a stored chart, and opens any other stored view on picked curves', () => {
    const legends = ['colorbar', 'sample', 'pick'].map((mode) => ({ mode, count: 5, include: [] }));
    const read = stored(
      {},
      legends.map((legend) => ({ ...chart(), legend })),
    );
    expect(read.tabs[0].panels.map((p) => p.legend)).toEqual([
      { mode: 'colorbar' },
      undefined,
      undefined,
    ]);
  });

  it('gives a tab the lengths that its first chart had, and no choice where it had none', () => {
    const lengths = (...panels: object[]) => stored({}, panels).tabs[0].lengths;
    expect(lengths(chart([null, 5e-7, 1e-6, null]), chart([2e-6]))).toEqual([5e-7, 1e-6]);
    expect(lengths(chart())).toBeUndefined();
    const own = sanitizeDashboard({
      tabs: [{ id: 't', name: 'T', lengths: [1e-6, 1e-6, 'x', NaN], panels: [chart([5e-7])] }],
    })!;
    expect(own.tabs[0].lengths).toEqual([1e-6]);
  });
});
