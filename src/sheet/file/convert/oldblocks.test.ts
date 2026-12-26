// The sheets that the blocks of an earlier sheet name.

import { describe, expect, it } from 'vitest';
import { MAX_BLOCK_DEPTH } from '../../types';
import { MAX_SHEETS, pathOf, withBlockSheets, type OldLibrary } from './oldblocks';
import type { OldBlock, OldSheet } from './oldsheet';

const sheet = (title: string, ...blocks: OldBlock[]): OldSheet => ({
  ...{ title, params: [], equations: [], checks: [] },
  ...(blocks.length ? { blocks } : {}),
});
const named = (name: string, ref: string): OldBlock => ({ name, ref });
const library = (all: Record<string, OldSheet>): OldLibrary => new Map(Object.entries(all));
const LEAF = sheet('Leaf');

describe('the path of a named sheet', () => {
  it('is a whole path, or the last part of the only one that ends so', () => {
    const all = library({
      'a/leaf': LEAF,
      'b/leaf': LEAF,
      'b/mid': LEAF,
      mid: LEAF,
      'c/top': LEAF,
    });
    expect(pathOf(all, 'b/leaf')).toBe('b/leaf');
    expect(pathOf(all, 'top')).toBe('c/top');
    expect(pathOf(all, 'mid')).toBe('mid');
    // Two sheets have this name, and none has the next one.
    expect(pathOf(all, 'leaf')).toBeUndefined();
    expect(pathOf(all, 'nope')).toBeUndefined();
  });
});

describe('a sheet with the sheets of its blocks', () => {
  /** The titles of the sheets in a sheet, and the names of the blocks without one. */
  const inside = (doc: OldSheet): unknown[] =>
    (doc.blocks ?? []).map((b) => (b.doc ? [b.doc.title, ...inside(b.doc)] : b.name));

  it('has each of them at every depth, and leaves the given sheet as it is', () => {
    const all = library({ 'x/leaf': LEAF, 'x/mid': sheet('Mid', named('i', 'leaf')) });
    const own = { name: 'own', ref: 'x/leaf', doc: sheet('Own', named('i', 'x/leaf')) };
    const top = sheet('Top', named('m', 'x/mid'), own, named('n', 'nope'));
    expect(inside(withBlockSheets(top, all))).toEqual([['Mid', ['Leaf']], ['Own', ['Leaf']], 'n']);
    expect(top.blocks![0].doc).toBeUndefined();
  });

  it('leaves a sheet out that is around its block', () => {
    const all = library({ a: sheet('A', named('u', 'b')), b: sheet('B', named('v', 'a')) });
    expect(inside(withBlockSheets(sheet('Top', named('t', 'a')), all))).toEqual([
      ['A', ['B', 'v']],
    ]);
  });

  it('ends for sheets that name one another in a long row or many times', () => {
    const row = Array.from({ length: MAX_BLOCK_DEPTH + 2 }, (_, i) => i);
    const deep = library(
      Object.fromEntries(row.map((i) => [`s${i}`, sheet(`${i}`, named('u', `s${i + 1}`))])),
    );
    const depth = (doc: OldSheet): number =>
      1 + Math.max(0, ...(doc.blocks ?? []).map((b) => (b.doc ? depth(b.doc) : 0)));
    expect(depth(withBlockSheets(deep.get('s0') as OldSheet, deep))).toBe(MAX_BLOCK_DEPTH + 1);

    const wide = library(
      Object.fromEntries(
        row.map((i) => [`s${i}`, sheet(`${i}`, ...row.map((j) => named(`u${j}`, `s${i + 1}`)))]),
      ),
    );
    const count = (doc: OldSheet): number =>
      (doc.blocks ?? []).reduce((n, b) => n + (b.doc ? 1 + count(b.doc) : 0), 0);
    expect(count(withBlockSheets(wide.get('s0') as OldSheet, wide))).toBe(MAX_SHEETS);
  });
});
