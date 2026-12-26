// Reading the data of a file in an earlier format: the earlier names of its keys, why a file is refused,
// and the parts that are left out.

import { describe, expect, it } from 'vitest';
import { inLaterNames, readOld, refusalOf } from './oldfile';

describe('the earlier names of the keys', () => {
  const earlier = {
    title: 't',
    params: [{ name: 'x', value: 1, min: 0, max: 2, pin: { lhs: 'y', rhs: '1' } }],
    bind: { L: 'L', id: 'I', gm_id: '10' },
    rows: [{ name: 'y', expr: '2*x' }],
    rules: [
      { id: 'a', kind: 'invariant', lhs: 'y', op: '>=', rhs: '0' },
      { id: 'b', kind: 'requirement', lhs: 'y', op: '>=', rhs: '0' },
      { id: 'c', kind: 'guardrail', lhs: 'y', op: '>=', rhs: '0' },
    ],
    uses: [{ name: 'k', doc: { title: 'k', rows: [{ name: 'z', expr: '1' }] } }],
    provide: ['y'],
    edges: [{ name: 'lo', set: { x: '0' } }],
  };

  it('are read as the later ones, at every depth', () => {
    const lost: string[] = [];
    expect(readOld(earlier, lost)).toEqual({
      title: 't',
      params: [{ name: 'x', value: 1, min: 0, max: 2, designConstraint: { lhs: 'y', rhs: '1' } }],
      givens: earlier.bind,
      equations: earlier.rows,
      checks: [
        { id: 'a', kind: 'physical', lhs: 'y', op: '>=', rhs: '0' },
        { id: 'b', kind: 'spec', lhs: 'y', op: '>=', rhs: '0' },
        { id: 'c', kind: 'advisory', lhs: 'y', op: '>=', rhs: '0' },
      ],
      blocks: [
        {
          name: 'k',
          doc: { title: 'k', params: [], equations: [{ name: 'z', expr: '1' }], checks: [] },
        },
      ],
      provides: ['y'],
      operatingRange: earlier.edges,
    });
    expect(lost).toEqual([]);
  });

  it('leave a sheet with the later ones as it is', () => {
    const { sheet } = inLaterNames(earlier);
    expect(inLaterNames(sheet)).toEqual({ sheet, both: [] });
  });

  it('are named where a sheet has a key under both, and neither replaces the other', () => {
    const param = { name: 'x', value: 1, pin: {}, designConstraint: { lhs: 'c', rhs: 'd' } };
    const { sheet, both } = inLaterNames({ ...earlier, equations: [], params: [param] });
    expect(both.sort()).toEqual(['params[0].pin and designConstraint', 'rows and equations']);
    expect(sheet.equations).toEqual([]);
  });

  it('keep a key with the name __proto__ as a key', () => {
    const raw = JSON.parse('{"title":"t","rules":[],"__proto__":{"equations":[{"name":"y"}]}}');
    const { sheet } = inLaterNames(raw);
    expect(Object.keys(sheet).sort()).toEqual(['__proto__', 'checks', 'title']);
    expect(sheet.equations).toBeUndefined();
    const lost: string[] = [];
    expect(readOld(raw, lost)?.equations).toEqual([]);
    expect(lost).toEqual(['__proto__']);
  });
});

describe('a file that is not opened', () => {
  const later = (version: number, reads: string): string =>
    `has format version ${version}. This app reads format version ${reads} and sheets with no ` +
    `version. Save the sheet in format version ${reads}, or use a version of the app that reads it.`;

  it('has nothing that a sheet has', () => {
    for (const raw of [[1, 2], 'text', null, {}, { name: 'web', version: '1.0.0' }])
      expect(refusalOf(raw)).toBe('The file is not a sheet. Load a sheet file.');
    for (const raw of [{ params: [] }, { rows: [] }, { blocks: [{ name: 'a', ref: 'x' }] }])
      expect(refusalOf(raw)).toBeUndefined();
  });

  it('is in a format that the app does not read, or a block is, at any depth', () => {
    expect(refusalOf({ formatVersion: 4, params: [] })).toBe(`The sheet ${later(4, '2 or 3')}`);
    // A sheet file is no block of an earlier sheet.
    const doc = { formatVersion: 3, params: [] };
    expect(refusalOf(doc)).toBe(`The sheet ${later(3, '2')}`);
    const inner = { params: [], uses: [{ name: 'b', doc }] };
    expect(refusalOf({ params: [], blocks: [{ name: 'a', doc: inner }] })).toBe(
      `Block a.b ${later(3, '2')}`,
    );
  });

  it('has a key under both of its names, or a block has', () => {
    const twice = { rows: [], equations: [] };
    const why = 'has both rows and equations, which are two names of one key. Keep one of them.';
    expect(refusalOf(twice)).toBe(`The sheet ${why}`);
    expect(refusalOf({ params: [], blocks: [{ name: 'a', doc: twice }] })).toBe(`Block a ${why}`);
  });
});

describe('a damaged part', () => {
  const lostOf = (raw: object): string[] => {
    const lost: string[] = [];
    readOld({ formatVersion: 2, params: [], ...raw }, lost);
    return lost;
  };
  const nodes = { d: 'out', g: 'in', s: 'gnd', b: 'gnd' };
  const block = (more: object) => ({ blocks: [{ name: 'M1', ref: 'x', ...more }] });

  it.each<[string[], object]>([
    [['colour'], { colour: 'red' }],
    [['title'], { title: 3 }],
    [['params[0]'], { params: [{ name: 'x' }] }],
    [
      ['params[0].min', 'params[0].range.max'],
      { params: [{ name: 'x', value: 1, min: null, range: { max: 'a' } }] },
    ],
    [['equations[1]'], { equations: [{ name: 'y', expr: '1' }, { name: 'z' }] }],
    [
      ['checks[0].tolPct'],
      { checks: [{ kind: 'spec', lhs: 'y', op: '<=', rhs: '1', tolPct: 'a' }] },
    ],
    [['givens'], { givens: { id: '1e-5' } }],
    [['givens.vgs'], { givens: { L: '1e-6', vgs: 0.5 } }],
    [['nodes.b'], { nodes: { ...nodes, b: undefined } }],
    [['blocks[0].nodes[1].g'], block({ nodes: [nodes, { ...nodes, g: undefined }] })],
    [['blocks[0].nodes'], block({ nodes: 'none' })],
    [['blocks[0].ports.a'], block({ ports: { a: 3, b: null } })],
    [['blocks[0].doc.levels.out'], block({ doc: { params: [], levels: { out: 1 } } })],
    [['blocks[0]'], { blocks: [{ ref: 'x' }] }],
    [['levels'], { levels: ['out'] }],
    [['ports[1]'], { ports: ['a', 2] }],
    [['simplifications[0]'], { simplifications: [{ vds: 1 }] }],
    // Nothing calculates an analysis.
    [[], { analyses: [{ name: 3 }] }],
  ])('is left out and named as %s', (lost, raw) => {
    expect(lostOf(raw)).toEqual(lost);
  });
});
