// The mark of a block whose copy differs from the library's sheet, and the time of a save.

import { describe, expect, it } from 'vitest';
import { amplifier } from './file.fixtures';
import type { FileCopy, FileSheet } from './form';
import { asImported, asSaved, copyOf, keptAgainst, markOf, savedOf } from './library';

const day = (n: number): Date => new Date(Date.UTC(2026, 11, n, 10));

/** The common-source stage with a gm/ID of its input transistor. */
const stage = (gmId: number, from: FileSheet = amplifier()): FileSheet => ({
  ...from,
  params: from.params!.map((p) =>
    p.name === 'gm_id_in' ? ({ ...p, value: gmId } as typeof p) : p,
  ),
});
const take = (library: FileSheet): FileCopy => copyOf('stage', library);
const edit = (copy: FileCopy, gmId: number): FileCopy => ({
  ...copy,
  sheet: stage(gmId, copy.sheet),
});

// The library's sheet on three days.
const first = asSaved(stage(12), undefined, day(1));
const second = asSaved(stage(9, first), first, day(5));
const third = asSaved(stage(8, second), second, day(12));

const untimed = stage(12);
const NEWER = 'newer version';
const OWN = 'own version';

describe('markOf', () => {
  it.each<[string, FileCopy, FileSheet | undefined, string | undefined]>([
    ['nothing changed', take(first), first, undefined],
    ['the library changed twice', take(first), third, NEWER],
    [
      'only words of the library changed',
      take(third),
      asSaved({ ...third, description: 'x' }, third, day(13)),
      undefined,
    ],
    ['the designer changed the copy', edit(take(second), 11), second, OWN],
    ['the designer and then the library changed it', edit(take(second), 11), third, NEWER],
    ['the designer kept the copy', keptAgainst(take(first), third), third, OWN],
    ['the library changed after that', keptAgainst(take(first), second), third, NEWER],
    ['the copy is from a library that is ahead', take(third), first, OWN],
    [
      'this library changed after the one that was ahead',
      take(third),
      asSaved(stage(7, first), first, day(14)),
      NEWER,
    ],
    [
      'two designers changed the block, and the other one saved later',
      take(asSaved(stage(7, first), first, day(6))),
      second,
      OWN,
    ],
    [
      'two designers changed the block, and the other one saved earlier',
      take(asSaved(stage(7, first), first, day(4))),
      second,
      NEWER,
    ],
    [
      'two designers made the same change',
      take(second),
      asSaved(stage(9, first), first, day(7)),
      undefined,
    ],
    [
      'the library went back to the first content',
      take(second),
      asSaved(stage(12, second), second, day(14)),
      NEWER,
    ],
    [
      'the library went back to the content of the copy',
      take(first),
      asSaved(stage(12, second), second, day(14)),
      undefined,
    ],
    [
      'an older file was imported into the library',
      take(third),
      asImported(first, third, day(15)),
      NEWER,
    ],
    [
      'a newer file was imported into the library',
      take(first),
      asImported(third, first, day(15)),
      NEWER,
    ],
    ['the library was changed in a text editor', take(second), stage(6, second), NEWER],
    ['git brought back an older library', take(third), first, OWN],
    [
      'the clock was a year behind at the save',
      take(third),
      asSaved(stage(5, third), third, new Date(Date.UTC(2025, 11, 20))),
      NEWER,
    ],
    ['no sheet has a time, and the library changed', take(untimed), stage(9), NEWER],
    [
      'no sheet has a time, and nothing says what was taken',
      { name: 'stage', sheet: untimed },
      stage(9),
      OWN,
    ],
    ['the library has no sheet of that name', take(first), undefined, OWN],
    [
      'the time of the copy is not a time',
      take({ ...first, metadata: { saved: 'yesterday' } }),
      second,
      NEWER,
    ],
  ])('%s', (_, copy, library, mark) => {
    expect(markOf(copy, library)).toBe(mark);
  });
});

describe('the time of a save', () => {
  it('is in UTC with seconds, and leaves the rest of the metadata', () => {
    const sheet = amplifier({ metadata: { canvas: { parts: {} } } });
    const saved = asSaved(sheet, undefined, new Date('2026-12-24T07:15:29.480Z'));
    expect(saved.metadata).toEqual({ canvas: { parts: {} }, saved: '2026-12-24T07:15:29Z' });
    expect(savedOf(saved)).toBe('2026-12-24T07:15:29Z');
    expect(savedOf(sheet)).toBeUndefined();
  });

  it('is later than the time of the sheet that it replaces, whatever the clock says', () => {
    expect(savedOf(asSaved(stage(7), third, day(12)))).toBe('2026-12-12T10:00:01Z');
    expect(savedOf(asSaved(stage(7), third, day(2)))).toBe('2026-12-12T10:00:01Z');
    // The copy that the designer changed came from a library whose clock is ahead.
    expect(savedOf(asSaved(stage(7, third), first, day(2)))).toBe('2026-12-12T10:00:01Z');
  });

  it('stays where a save changes only words', () => {
    const words = { ...stage(9), title: 'another title' };
    expect(savedOf(asSaved(words, second, day(20)))).toBe(savedOf(second));
    expect(savedOf(asSaved(words, stage(9), day(20)))).toBe('2026-12-20T10:00:00Z');
  });

  it('is that of an imported file where that is later, and else the time of the import', () => {
    expect(asImported(third, first, day(20))).toBe(third);
    expect(asImported(first, undefined, day(20))).toBe(first);
    expect(savedOf(asImported(first, third, day(20)))).toBe('2026-12-20T10:00:00Z');
    expect(savedOf(asImported(stage(7), undefined, day(20)))).toBe('2026-12-20T10:00:00Z');
  });
});
