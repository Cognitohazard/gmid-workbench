// The sheets with a circuit in the stored layout: they are stored apart from it, and they come back to
// their places.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import {
  keptAs,
  persistedDashboard,
  persistedFiles,
  sanitizeDashboard,
  sheetTitle,
  withKept,
  withStoredFiles,
  type Dashboard,
  type Panel,
} from './dashboard';

const document = (title: string) => ({
  title,
  params: [],
  equations: [],
  devices: [],
  constraints: [],
});
const file = (title: string): sheetFile.FileSheet => ({
  formatVersion: sheetFile.FILE_VERSION,
  title,
});

/** A layout with these sheets, of which the one at `activeSheet` is shown. */
function layoutOf(sheets: object[], activeSheet: number): Dashboard {
  const panels = sheets.map((sheet, i) => ({
    id: `sheet-${i}`,
    xExpr: '',
    yExpr: '',
    render: 'sheet',
    ...('formatVersion' in sheet ? { file: sheet } : { sheet }),
  }));
  const layout = {
    tabs: [{ id: 'charts', name: 'Charts', panels: [] }],
    activeTab: 0,
    sheets: panels,
  };
  return sanitizeDashboard({ ...layout, activeSheet })!;
}
const titles = ({ sheets }: { sheets: readonly Panel[] }): string[] => sheets.map(sheetTitle);
/** What a reload gives back. */
const reloaded = (d: Dashboard, files: unknown = persistedFiles(d)): Dashboard =>
  sanitizeDashboard(
    withStoredFiles(
      JSON.parse(JSON.stringify(persistedDashboard(d))),
      JSON.parse(JSON.stringify(files)),
    ),
  )!;

describe('the sheets with a circuit', () => {
  const sheets = [document('a'), file('b'), document('c'), file('d')];

  it('come back to their places, and the same sheet is shown', () => {
    for (const shown of sheets.keys()) {
      const back = reloaded(layoutOf(sheets, shown));
      expect(titles(back)).toEqual(['a', 'b', 'c', 'd']);
      expect(back.activeSheet).toBe(shown);
    }
  });

  it('are not in the layout that an earlier version of the app reads', () => {
    const stored = persistedDashboard(layoutOf(sheets, 1));
    expect(titles(stored)).toEqual(['a', 'c']);
    expect(stored.activeSheet).toBe(0);
  });

  it('leave the layout as it is where they are broken or gone', () => {
    const d = layoutOf(sheets, 2);
    for (const files of [undefined, null, 'x', [], [null], [{ at: 1, panel: { file: 5 } }]]) {
      const back = reloaded(d, files ?? null);
      expect(titles(back)).toEqual(['a', 'c']);
    }
  });

  it('leave the shown sheet as it is where one before it is broken', () => {
    const d = layoutOf(sheets, 2);
    const [b, ...others] = persistedFiles(d);
    const back = reloaded(d, [{ ...b, panel: { file: 5 } }, ...others]);
    expect(titles(back)).toEqual(['a', 'c', 'd']);
    expect(sheetTitle(back.sheets[back.activeSheet])).toBe('c');
  });
});

describe('the kept designs of a sheet', () => {
  const d = layoutOf([file('a')], 0);
  const [panel] = d.sheets;
  const withDesigns = (kept: unknown): Dashboard =>
    ({ ...d, sheets: [{ ...panel, kept }] }) as Dashboard;

  it('come back with the sheet, and one that is broken is left out', () => {
    const kept = [
      { at: 1, file: file('a') },
      { at: 2, file: file('b') },
    ];
    expect(reloaded(withDesigns(kept)).sheets[0].kept).toEqual(kept);
    for (const broken of [null, 5, { at: 'x', file: file('a') }, { at: 3 }, { at: 3, file: 5 }])
      expect(reloaded(withDesigns([kept[0], broken])).sheets[0].kept).toEqual([kept[0]]);
    for (const broken of [null, 5, {}, []])
      expect(reloaded(withDesigns(broken)).sheets[0].kept).toBeUndefined();
  });

  it('have one of each design, and a time of its own for each', () => {
    const once = withKept([], file('a'), 5);
    expect(withKept(once, file('a'), 9)).toBe(once);
    const twice = withKept(once, file('b'), 5);
    expect(twice.map(({ at }) => at)).toEqual([5, 6]);
    expect(keptAs(twice, file('b'))).toBe(twice[1]);
    expect(keptAs(twice, file('c'))).toBeUndefined();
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
