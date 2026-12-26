// The designs of one sheet: what a change of the open one does to the others, and what a reload gives back.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import {
  designsOf,
  EXAMPLE,
  examplePair,
  isKept,
  isOlder,
  newestVersion,
  openChanged,
  openDesign,
  openMark,
  openPair,
  ownDesigns,
  pairOf,
  shownTitle,
  storedDesigns,
  withCopy,
  withEmpty,
  withOpen,
  withOwnVersion,
  withPair,
  withReport,
  withTitle,
  without,
  type DesignList,
  type ExampleOf,
} from './designs';
import { made } from './pairs.fixtures';

type Pair = sheetFile.Pair;

/** A sheet with one value. An equation makes another version of it. */
const sheet = (title: string, over: object = {}): sheetFile.FileSheet => ({
  formatVersion: sheetFile.FILE_VERSION,
  title,
  params: [{ name: 'I_ref', owner: 'choice' }],
  ...over,
});
const LIBRARY = 'otas/ota';
const EXAMPLE_PAIR: Pair = {
  sheet: sheet('OTA'),
  design: {
    ...{ formatVersion: sheetFile.FILE_VERSION, title: 'example', sheet: LIBRARY },
    values: { I_ref: 1e-5 },
  },
};
const exampleOf: ExampleOf = (name) => (name === LIBRARY ? EXAMPLE_PAIR : undefined);
const none: ExampleOf = () => undefined;

const start = (): DesignList =>
  designsOf({ pair: sheetFile.emptyPair(sheet('OTA'), LIBRARY) }, exampleOf);

const typed = (designs: DesignList, I_ref: number): DesignList =>
  withPair(designs, made(sheetFile.setNumbers(openPair(designs), { I_ref })));
/** The list after a change of the equations of the sheet. */
const changed = (designs: DesignList, expr: string): DesignList => {
  const { sheet: before, design } = openPair(designs);
  return withPair(designs, { sheet: { ...before, equations: [{ name: 'P', expr }] }, design });
};
/** The list after an undo of the change that the open design had after `before`. */
const takenBack = (designs: DesignList, before: DesignList): DesignList =>
  withPair(designs, openPair(before), { changed: openChanged(before) });
const titles = ({ list }: DesignList): string[] => list.map(({ design }) => design.title);
const valuesOf = ({ list }: DesignList) => list.map(({ design }) => design.values?.I_ref);
/** Whether each design is calculated with the version that changed last. */
const isOfLast = ({ versions, list }: DesignList): boolean[] =>
  list.map(({ version }) => version === versions.at(-1)!.version);
const idOf = (designs: DesignList, title: string): string =>
  designs.list.find(({ design }) => design.title === title)!.id;

describe('a sheet of the library', () => {
  it('opens with an empty design, and the example stands last', () => {
    const designs = start();
    expect(titles(designs)).toEqual(['design 1', 'example']);
    expect(openPair(designs).design).toMatchObject({ title: 'design 1', sheet: LIBRARY });
    expect(sheetFile.isEmpty(openPair(designs).design)).toBe(true);
    expect(examplePair(designs)).toEqual(EXAMPLE_PAIR);
    expect(designs.versions).toHaveLength(1);
  });

  it('keeps the title that a design has of its own', () => {
    const { design } = EXAMPLE_PAIR;
    const named = { sheet: sheet('OTA'), design: { ...design, title: 'ADC buffer' } };
    expect(titles(designsOf({ pair: named }, none))).toEqual(['ADC buffer']);
    expect(titles(designsOf({ pair: EXAMPLE_PAIR }, none))).toEqual(['design 1']);
  });

  it('has an example only where that differs from the design it opens with', () => {
    const titlesOf = (pair: Pair): string[] => titles(designsOf({ pair }, exampleOf));
    const { design } = EXAMPLE_PAIR;
    const named = { ...design, title: 'ADC buffer' };
    expect(titlesOf({ sheet: sheet('OTA'), design: named })).toEqual(['ADC buffer']);
    const other = { ...named, values: { I_ref: 2e-5 } };
    expect(titlesOf({ sheet: sheet('OTA'), design: other })).toEqual(['ADC buffer', 'example']);
    const equations = [{ name: 'I', expr: 'I_ref', unit: 'A' }];
    expect(titlesOf({ sheet: sheet('OTA', { equations }), design: named })).toEqual([
      ...['ADC buffer', 'example'],
    ]);
  });
});

describe('a new design', () => {
  it('is empty, reads the same tables, and stands before the example', () => {
    const { sheet: own, design } = openPair(start());
    const bound = withPair(start(), { sheet: own, design: { ...design, tables: { M1: 'n' } } });
    const designs = withEmpty(typed(bound, 2e-5));
    expect(titles(designs)).toEqual(['design 1', 'design 2', 'example']);
    expect(openPair(designs).design).toEqual({
      ...{ formatVersion: sheetFile.FILE_VERSION, title: 'design 2', sheet: LIBRARY },
      tables: { M1: 'n' },
    });
    expect(titles(withEmpty(without(designs, idOf(designs, 'design 1'))))).toEqual([
      ...['design 2', 'design 1', 'example'],
    ]);
  });
});

describe('a copy that the designer keeps', () => {
  const at = new Date(2026, 11, 24, 14, 20).getTime();

  it('has its time as its title, and the design stays open', () => {
    const before = typed(start(), 2e-5);
    expect(isKept(before)).toBe(false);
    const once = withCopy(before, at);
    expect(titles(once)).toEqual(['design 1', 'kept 2026-12-24 14:20', 'example']);
    expect(once.open).toBe(before.open);
    expect(isKept(once)).toBe(true);
    const twice = withCopy(typed(once, 3e-5), at + 1);
    expect(titles(twice)[2]).toBe('kept 2026-12-24 14:20 (2)');
    expect(valuesOf(twice)).toEqual([3e-5, 2e-5, 3e-5, 1e-5]);
  });

  it('is shown without its date on the same day', () => {
    const title = 'kept 2026-12-24 14:20 (2)';
    expect(shownTitle(title, at)).toBe('kept 14:20 (2)');
    expect(shownTitle(title, at + 24 * 3600e3)).toBe(title);
    expect(shownTitle('ADC buffer', at)).toBe('ADC buffer');
  });

  it('is the same design with a title and a found length of its own', () => {
    const kept = withCopy(typed(start(), 2e-5), at);
    const { sheet: own, design } = openPair(kept);
    const found = { for: 'x', values: { L: 1e-6 } };
    expect(isKept(withPair(kept, { sheet: own, design: { ...design, found } }))).toBe(true);
    expect(isKept(changed(kept, 'I_ref * 2'))).toBe(false);
  });
});

describe('a title', () => {
  it('that another design has gets a number after it', () => {
    const designs = withEmpty(start());
    const renamed = (title: string) => titles(withPair(designs, withTitle(designs, title)))[1];
    expect(renamed('ADC buffer')).toBe('ADC buffer');
    expect(renamed('design 1')).toBe('design 1 (2)');
    expect(renamed('example')).toBe('example (2)');
    expect(renamed('design 2')).toBe('design 2');
  });
});

describe('a change of the open design', () => {
  it('leaves the numbers of the others', () => {
    const designs = typed(withEmpty(typed(start(), 2e-5)), 3e-5);
    expect(valuesOf(designs)).toEqual([2e-5, 3e-5, 1e-5]);
    expect(designs.versions).toHaveLength(1);
  });

  it('gives it another version of the sheet, which stands last, and the others keep theirs', () => {
    const two = withEmpty(start());
    const designs = changed(two, 'I_ref * 2');
    expect(isOfLast(designs)).toEqual([false, true, false]);
    const [first, second] = ownDesigns(designs).map((d) => pairOf(designs, d).sheet);
    expect(first.equations).toBeUndefined();
    expect(second.equations).toHaveLength(1);

    // The change of an earlier design is the later one, so its version goes last.
    const both = changed(withOpen(designs, two.list[0].id), 'I_ref * 3');
    expect(isOfLast(both)).toEqual([true, false, false]);
    const joined = changed(both, 'I_ref * 2');
    expect(isOfLast(joined)).toEqual([true, true, false]);
    expect(joined.versions).toHaveLength(2);
  });

  it('back to the version before it leaves no version that nothing uses', () => {
    const before = start();
    const after = changed(before, 'I_ref * 2');
    expect(after.versions).toHaveLength(2);
    expect(takenBack(after, before)).toEqual(before);
  });

  it('that is taken back gives the versions their order back', () => {
    // The first design has version 1, and the second one has version 2, which changed later.
    const two = changed(withEmpty(start()), 'I_ref * 2');
    const first = withOpen(two, two.list[0].id);
    const after = changed(first, 'I_ref * 3');
    expect(isOfLast(after)).toEqual([true, false, false]);
    expect(takenBack(after, first)).toEqual(first);

    // The second design changed in between.
    const between = changed(withOpen(after, two.open), 'I_ref * 4');
    const back = takenBack(withOpen(between, first.open), first);
    expect(isOfLast(back)).toEqual([false, true, false]);
    // A version that another design has changed to by now stays the last one.
    const joined = withPair(withOpen(after, two.open), openPair(first));
    expect(isOfLast(takenBack(withOpen(joined, first.open), first))).toEqual([true, true, true]);
  });

  it('shows new words at each design of the same version', () => {
    const designs = changed(withEmpty(start()), 'I_ref * 2');
    const { sheet: own, design } = openPair(designs);
    const params = [{ name: 'I_ref', owner: 'choice' as const, label: 'bias current' }];
    const first = withOpen(designs, designs.list[0].id);
    const labelled = withPair(first, { sheet: { ...sheet('OTA'), params }, design });
    expect(isOfLast(labelled)).toEqual([false, true, false]);
    expect(examplePair(labelled)!.sheet.params).toEqual(params);
    expect(labelled.versions.at(-1)!.sheet).toEqual(own);
  });

  it('gives every version and every design the new title of the sheet', () => {
    const pair = sheetFile.emptyPair(sheet('mine'));
    const designs = changed(withEmpty(designsOf({ pair }, none)), 'I_ref * 2');
    const renamed = withPair(
      designs,
      made(sheetFile.setKey(openPair(designs), ['title'], 'bandgap')),
    );
    expect(renamed.versions.map((v) => v.sheet.title)).toEqual(['bandgap', 'bandgap']);
    expect(renamed.list.map((d) => d.design.sheet)).toEqual(['bandgap', 'bandgap']);
    expect(titles(renamed)).toEqual(['design 1', 'design 2']);
  });
});

describe('the example', () => {
  const open = (): DesignList => withOpen(typed(start(), 2e-5), EXAMPLE);

  it('never changes: a typed number gives a new design, which is open', () => {
    const designs = typed(open(), 3e-5);
    expect(titles(designs)).toEqual(['design 1', 'design 2', 'example']);
    expect(valuesOf(designs)).toEqual([2e-5, 3e-5, 1e-5]);
    expect(openDesign(designs).design.title).toBe('design 2');
  });

  it('never changes: a changed equation gives a new design with that version', () => {
    const designs = changed(open(), 'I_ref * 2');
    expect(titles(designs)).toEqual(['design 1', 'design 2', 'example']);
    expect(isOfLast(designs)).toEqual([false, true, false]);
  });

  it('keeps what the tool found', () => {
    const { sheet: own, design } = openPair(open());
    const found = { for: 'x', values: { L: 1e-6 } };
    const designs = withPair(open(), { sheet: own, design: { ...design, found } });
    expect(titles(designs)).toEqual(['design 1', 'example']);
    expect(openPair(designs).design.found).toEqual(found);
  });
});

describe('a design that is deleted', () => {
  it('opens the one beside it where it was open, and the last design stays', () => {
    const designs = withEmpty(withEmpty(start()));
    const [a, b, c] = ownDesigns(designs).map(({ id }) => id);
    expect(without(designs, a).open).toBe(c);
    expect(without(withOpen(designs, a), a).open).toBe(b);
    const one = designsOf({ pair: sheetFile.emptyPair(sheet('mine')) }, none);
    expect(without(one, one.open)).toBe(one);
  });
});

describe('a design with an earlier version of the sheet', () => {
  /** `design 1` keeps the first version, and `design 2` has a changed equation. */
  const both = (): DesignList => changed(withEmpty(typed(start(), 2e-5)), 'I_ref * 2');
  const opened = (designs: DesignList, title: string): DesignList =>
    withOpen(designs, idOf(designs, title));

  it('has a mark while it is open, and the example has none', () => {
    const designs = both();
    expect(designs.list.map((d) => isOlder(designs, d))).toEqual([true, false, false]);
    expect(openMark(designs)).toBeUndefined();
    expect(openMark(opened(designs, 'design 1'))).toBe('newer version');
    expect(openMark(withOpen(designs, EXAMPLE))).toBeUndefined();
  });

  it('keeps its own version until the sheet changes again', () => {
    const own = withOwnVersion(opened(both(), 'design 1'));
    expect(openMark(own)).toBe('own version');
    expect(isOlder(own, openDesign(own))).toBe(true);
    const numbers = typed(own, 3e-5);
    expect(openMark(numbers)).toBe('own version');

    const next = changed(opened(numbers, 'design 2'), 'I_ref * 3');
    expect(openMark(opened(next, 'design 1'))).toBe('newer version');
    // A change of its own sheet makes that one the newest.
    expect(openMark(changed(numbers, 'I_ref * 4'))).toBeUndefined();
  });

  it('has its mark again after an undo of the update', () => {
    const own = withOwnVersion(opened(both(), 'design 1'));
    const updated = withPair(own, {
      sheet: newestVersion(own).sheet,
      design: openPair(own).design,
    });
    expect(openMark(updated)).toBeUndefined();
    expect(updated.versions).toHaveLength(2);
    const back = takenBack(updated, own);
    expect(openMark(back)).toBe('own version');
    expect(back.list).toEqual(own.list);
  });
});

describe('the stored designs', () => {
  const context = { shelf: { library: new Map() }, exampleOf };
  const reloaded = (designs: unknown, lost?: string[]) =>
    storedDesigns(JSON.parse(JSON.stringify({ designs })), context, 'sheets[0]', lost);

  it('come back with their versions, their order and the open one', () => {
    const report = { removed: [], toSet: [], renamed: [] };
    const designs = withReport(changed(withEmpty(typed(start(), 2e-5)), 'I_ref * 2'), report);
    const lost: string[] = [];
    expect(reloaded(designs, lost)).toEqual(designs);
    expect(lost).toEqual([]);
  });

  it('get the labels that their versions have now', () => {
    const designs = changed(withEmpty(start()), 'I_ref * 2');
    const old = (version: string): string => `old ${version}`;
    const newest = newestVersion(designs).version;
    const stored = (keptAgainst: string) => ({
      versions: designs.versions.map((v) => ({ ...v, version: old(v.version) })),
      list: designs.list.map((d) => ({ ...d, version: old(d.version), keptAgainst })),
      open: designs.open,
    });
    const list = designs.list.map((d) => ({ ...d, keptAgainst: newest }));
    expect(reloaded(stored(old(newest)))).toEqual({ ...designs, list });
    // A declined version that no design has any more says nothing.
    expect(reloaded(stored('gone'))).toEqual(designs);
  });

  it('have one entry for two versions that have one label by now, the one that changed last', () => {
    const { list, open, versions } = changed(withEmpty(start()), 'I_ref * 2');
    const [own] = versions;
    const labelled = { ...own.sheet, metadata: { author: 'last' } };
    const designs = {
      versions: [own, { version: 'old', changed: 7, sheet: labelled }],
      list: [
        { ...list[0], version: own.version },
        { ...list[1], version: 'old' },
      ],
      open,
    };
    expect(reloaded(designs)!.versions).toEqual([
      { version: own.version, changed: 7, sheet: labelled },
    ]);
  });

  it('are named where they can not be read', () => {
    const designs = changed(withEmpty(start()), 'I_ref * 2');
    const [first, second] = designs.list;
    const lost: string[] = [];
    const gone = { ...second, version: 'gone' };
    const back = reloaded({ ...designs, list: [first, gone, { id: 'x' }] }, lost)!;
    expect(titles(back)).toEqual(['design 1']);
    expect(back.open).toBe(first.id);
    expect(lost).toEqual(['the design design 2', 'sheets[0].designs.list[2]']);

    for (const broken of [null, 5, [], {}, { ...designs, list: 'x' }]) {
      const all: string[] = [];
      expect(reloaded(broken, all)).toBeUndefined();
      expect(all).toHaveLength(1);
    }
  });

  it('take the place of the one design and the kept ones of an earlier version', () => {
    const pair = (I_ref: number, over?: object): Pair => ({
      sheet: sheet('OTA', over),
      design: { ...EXAMPLE_PAIR.design, title: 'OTA', values: { I_ref } },
    });
    const at = new Date(2026, 11, 24, 14, 20).getTime();
    const report = { removed: [], toSet: [], renamed: [] };
    const lost: string[] = [];
    const designs = storedDesigns(
      {
        ...{ pair: pair(2e-5), report },
        kept: [
          { at, pair: pair(3e-5, { equations: [{ name: 'P', expr: 'I_ref * 2' }] }) },
          ...[null, { at: 'x', pair: pair(1) }, { at: 3 }, { at: 3, pair: 5 }],
        ],
      },
      context,
      'sheets[0]',
      lost,
    )!;
    expect(titles(designs)).toEqual(['design 1', 'kept 2026-12-24 14:20', 'example']);
    expect(valuesOf(designs)).toEqual([2e-5, 3e-5, 1e-5]);
    expect(openDesign(designs)).toMatchObject({ design: { title: 'design 1' }, report });
    // The open sheet is the one that changed last.
    expect(isOfLast(designs)).toEqual([true, false, true]);
    expect(lost).toEqual([1, 2, 3, 4].map((i) => `sheets[0].kept[${i}]`));
  });
});
