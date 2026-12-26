import { conditionOf } from '../condition';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, it, expect } from 'vitest';
import { parseMostabCsv, parseMostabStart, type Bytes } from './index';
import type { Dataset } from '../types';
import { columnOf } from '../read';

// 2 lengths x 3 vgs = 6 rows. Columns: L, VGS, ID, GM, GDS, CGG, plus an unknown
// passthrough column "foo". Row-major over (l slowest, vgs fastest).
const CSV = `# device: nch_lvt
# corner: ss
# temp: 27
# W: 1e-6
# simulator: ngspice
# avt: 3.5e-3
# abeta: 1.2e-8
# mostab version: 9.9
L,VGS,ID,GM,GDS,CGG,foo
30e-9,0.3,1.0e-6,1.0e-5,1.0e-7,1.0e-15,11
30e-9,0.5,2.0e-6,2.0e-5,2.0e-7,2.0e-15,12
30e-9,0.7,3.0e-6,3.0e-5,3.0e-7,3.0e-15,13
60e-9,0.3,4.0e-6,4.0e-5,4.0e-7,4.0e-15,14
60e-9,0.5,5.0e-6,5.0e-5,5.0e-7,5.0e-15,15
60e-9,0.7,6.0e-6,6.0e-5,6.0e-7,6.0e-15,16
`;

function expectOk(res: ReturnType<typeof parseMostabCsv>): Dataset {
  if (!res.ok) throw new Error('expected ok=true, got: ' + JSON.stringify(res.errors));
  return res.dataset;
}

describe('parseMostabCsv', () => {
  it('parses a small mostab CSV onto a 2x3 grid', () => {
    const ds = expectOk(parseMostabCsv(CSV));
    expect(ds.tables).toHaveLength(1);
    const t = ds.tables[0];

    // identity from metadata
    expect(t.id.device).toBe('nch_lvt');
    expect(conditionOf(t.id).corner).toBe('ss');
    expect(conditionOf(t.id).temp).toBe(27);

    // grid shape: l (2) x vgs (3)
    expect(t.grid.shape).toEqual([2, 3]);
    expect(t.grid.axes.map((a) => a.name)).toEqual(['l', 'vgs']);
    expect([...t.grid.axes[0].values]).toEqual([30e-9, 60e-9]);
    expect([...t.grid.axes[1].values]).toEqual([0.3, 0.5, 0.7]);

    // a quantity value: id at (l=60e-9 idx1, vgs=0.5 idx1) -> flat 1*3+1 = 4 -> 5.0e-6
    const id = columnOf(t.grid, 'id')!;
    expect(id).toBeInstanceOf(Float64Array);
    expect(id).toHaveLength(6);
    expect(id[4]).toBeCloseTo(5.0e-6, 18);
    // gm at flat 0 (l idx0, vgs idx0)
    expect(columnOf(t.grid, 'gm')![0]).toBeCloseTo(1.0e-5, 18);
    // gds and cgg present
    expect(t.grid.quantities.has('gds')).toBe(true);
    expect(t.grid.quantities.has('cgg')).toBe(true);

    // metadata W carried through
    expect(t.meta.W).toBe(1e-6);
    expect(t.meta.AVT).toBe(3.5e-3);
    expect(t.meta.ABETA).toBe(1.2e-8);
    expect(t.meta.simulator).toBe('ngspice');

    // unknown column landed in passthrough (and as a quantity column)
    expect(t.passthrough).toBeDefined();
    expect(t.passthrough!.has('foo')).toBe(true);
    expect(t.grid.quantities.has('foo')).toBe(true);
    expect(columnOf(t.grid, 'foo')![5]).toBe(16);

    // axis columns are NOT passthrough; canonical id is not passthrough
    expect(t.passthrough!.has('l')).toBe(false);
    expect(t.passthrough!.has('id')).toBe(false);
  });

  it('preserves unrecognized metadata scalars in meta.extra (strict-superset)', () => {
    const csv = `# device: d
# mostab: 0.1
# license: Apache-2.0
# Source: SomePDK
L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    // Original-case keys preserved (verbatim), so `Source` doesn't collapse into `source`.
    expect(t.meta.extra).toEqual({ mostab: '0.1', license: 'Apache-2.0', Source: 'SomePDK' });
  });

  it('promotes the pdk header to a first-class field, leaving the rest passing through', () => {
    // The process namespace decides whether two files that both call their device `nch` are
    // one device, so it is read rather than preserved as opaque text.
    const csv = `# device: nch
# PDK: sky130A
# license: Apache-2.0
L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    expect(t.meta.pdk).toBe('sky130A');
    expect(t.meta.extra).toEqual({ license: 'Apache-2.0' });
  });

  it('honors hints over metadata for device/corner', () => {
    const ds = expectOk(parseMostabCsv(CSV, { device: 'override', corner: 'ff' }));
    expect(ds.tables[0].id.device).toBe('override');
    expect(conditionOf(ds.tables[0].id).corner).toBe('ff');
  });

  it('falls back to defaults when no device/corner present', () => {
    const csv = `L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const ds = expectOk(parseMostabCsv(csv));
    expect(ds.tables[0].id.device).toBe('dev0');
    expect(conditionOf(ds.tables[0].id).corner).toBe('tt');
    expect(conditionOf(ds.tables[0].id).temp).toBe(27);
    // ...and records that all three were filled in, not declared.
    expect(ds.tables[0].meta.filled).toEqual(['device', 'corner', 'temp']);
    expect(ds.tables[0].meta.temp).toBeUndefined();
    // no passthrough columns -> undefined
    expect(ds.tables[0].passthrough).toBeUndefined();
  });

  it('records no filled-in identity on a file that declares device, corner and temperature', () => {
    expect(expectOk(parseMostabCsv(CSV)).tables[0].meta.filled).toBeUndefined();
  });

  it('records each identity field it fills in, and only those', () => {
    const body = 'L,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n1e-8,0.5,2e-6,2e-5\n';
    const filledOf = (head: string, hints?: Parameters<typeof parseMostabCsv>[1]) =>
      expectOk(parseMostabCsv(head + body, hints)).tables[0].meta.filled;
    // A name taken from the file is filled in; one the caller passes is declared.
    expect(filledOf('# corner: ss\n# temp: 85\n', { filename: 'nch.csv' })).toEqual(['device']);
    expect(filledOf('# corner: ss\n# temp: 85\n', { device: 'nch' })).toBeUndefined();
    // A corner hint declares the corner as surely as the header does.
    expect(filledOf('# device: nch\n# temp: 85\n', { corner: 'ff' })).toBeUndefined();
    expect(filledOf('# device: nch\n# temp: 85\n')).toEqual(['corner']);
    expect(filledOf('# device: nch\n# corner: ss\n')).toEqual(['temp']);
  });

  it('reads the slope of the flicker noise, and keeps one that is not above zero unread', () => {
    const of = (ef: string) =>
      expectOk(
        parseMostabCsv(
          `# device: nch\n# EF: ${ef}\nL,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n1e-8,0.5,2e-6,2e-5\n`,
        ),
      ).tables[0].meta;
    expect(of('0.86').EF).toBe(0.86);
    for (const bad of ['0', '-1', 'one']) {
      expect(of(bad).EF).toBeUndefined();
      expect(of(bad).extra).toEqual({ EF: bad });
    }
  });

  it('reads the smallest width of the device, and keeps one that is not above zero unread', () => {
    const of = (width: string) =>
      expectOk(
        parseMostabCsv(
          `# device: nch\n# min_width: ${width}\nL,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n1e-8,0.5,2e-6,2e-5\n`,
        ),
      ).tables[0].meta;
    expect(of('4.2e-7').minWidth).toBe(4.2e-7);
    expect(of('4.2e-7').extra).toBeUndefined();
    for (const bad of ['0', '-4.2e-7', '0.42u']) {
      expect(of(bad).minWidth).toBeUndefined();
      expect(of(bad).extra).toEqual({ min_width: bad });
    }
  });

  it('keeps a recognized header whose value it cannot read, as written, and applies none of it', () => {
    const csv = `# device: nch
# corner: tt
# temp: 27C
# W: 1u
# AVT: 5m
# ABETA: 1%um
# FCO: 2meg
# polarity: pmos4
L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    expect(t.meta.extra).toEqual({
      temp: '27C',
      W: '1u',
      AVT: '5m',
      ABETA: '1%um',
      FCO: '2meg',
      polarity: 'pmos4',
    });
    for (const k of ['temp', 'W', 'AVT', 'ABETA', 'FCO', 'polarity'] as const)
      expect(t.meta[k]).toBeUndefined();
    // The temperature it could not read is the default, filled in like a missing one.
    expect(conditionOf(t.id).temp).toBe(27);
    expect(t.meta.filled).toEqual(['temp']);
  });

  it('derives device from filename hint when metadata absent', () => {
    const csv = `L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const ds = expectOk(parseMostabCsv(csv, { filename: '/data/nmos_x.csv' }));
    expect(ds.tables[0].id.device).toBe('nmos_x');
    // The format's own double extension comes off whole.
    const both = expectOk(parseMostabCsv(csv, { filename: 'C:\\data\\nmos_x.mostab.csv' }));
    expect(both.tables[0].id.device).toBe('nmos_x');
  });

  it('auto-detects a semicolon delimiter', () => {
    const csv = `L;VGS;ID;GM
1e-8;0.3;1e-6;1e-5
1e-8;0.5;2e-6;2e-5
`;
    const ds = expectOk(parseMostabCsv(csv));
    expect(ds.tables[0].grid.shape).toEqual([1, 2]);
    expect(columnOf(ds.tables[0].grid, 'id')![1]).toBeCloseTo(2e-6, 18);
  });

  it('auto-detects a tab delimiter', () => {
    const csv = 'L\tVGS\tID\tGM\n1e-8\t0.3\t1e-6\t1e-5\n1e-8\t0.5\t2e-6\t2e-5\n';
    const ds = expectOk(parseMostabCsv(csv));
    expect(ds.tables[0].grid.shape).toEqual([1, 2]);
  });

  it('maps aliased headers to canonical keys', () => {
    const csv = `length,vgs,ids,gm,gout
1e-8,0.3,1e-6,1e-5,1e-7
1e-8,0.5,2e-6,2e-5,2e-7
`;
    const ds = expectOk(parseMostabCsv(csv));
    const q = ds.tables[0].grid.quantities;
    expect(q.has('id')).toBe(true); // ids -> id
    expect(q.has('gds')).toBe(true); // gout -> gds
    expect(ds.tables[0].grid.axes.map((a) => a.name)).toEqual(['l', 'vgs']);
  });

  it('carries a header spelled like an Object.prototype member through under its own name', () => {
    // `constructor` and `toString` are inherited by every plain object, so a bare map lookup would
    // hand back a function as the column's key; they are unknown headers like any other.
    const csv = `L,VGS,ID,GM,constructor,toString
1e-8,0.3,1e-6,1e-5,1,3
1e-8,0.5,2e-6,2e-5,2,4
`;
    const ds = expectOk(parseMostabCsv(csv));
    const q = ds.tables[0].grid.quantities;
    expect([...q.keys()].every((k) => typeof k === 'string')).toBe(true);
    expect([...columnOf(ds.tables[0].grid, 'constructor')!]).toEqual([1, 2]);
    expect([...columnOf(ds.tables[0].grid, 'tostring')!]).toEqual([3, 4]);
  });

  it('sorts axis values ascending regardless of row order', () => {
    const csv = `L,VGS,ID,GM
6e-8,0.5,9,9
3e-8,0.5,1,1
3e-8,0.3,2,2
6e-8,0.3,8,8
`;
    const ds = expectOk(parseMostabCsv(csv));
    const t = ds.tables[0];
    expect([...t.grid.axes[0].values]).toEqual([3e-8, 6e-8]);
    expect([...t.grid.axes[1].values]).toEqual([0.3, 0.5]);
    // id at (l=3e-8 idx0, vgs=0.5 idx1) -> flat 1 -> 1
    expect(columnOf(t.grid, 'id')![1]).toBe(1);
    // id at (l=6e-8 idx1, vgs=0.3 idx0) -> flat 2 -> 8
    expect(columnOf(t.grid, 'id')![2]).toBe(8);
  });

  it('decodes Uint8Array input as UTF-8', () => {
    const bytes = new TextEncoder().encode(CSV);
    const ds = expectOk(parseMostabCsv(bytes));
    expect(ds.tables[0].grid.shape).toEqual([2, 3]);
  });

  it('fails with ok:false on an incomplete grid', () => {
    // 2 lengths x 2 vgs = 4 expected, but a cell is missing (only 3 rows).
    const csv = `L,VGS,ID,GM
3e-8,0.3,1,1
3e-8,0.5,2,2
6e-8,0.3,3,3
`;
    const res = parseMostabCsv(csv);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0].kind).toBe('incomplete-grid');
      expect(res.errors[0].message).toBe(
        'The file has no line at L = 60\u00a0nm and VGS = 500\u00a0mV. A table needs one line for ' +
          'each combination of its L and VGS values. Add the missing line.',
      );
    }
  });

  it('names the two lines of a repeated point, counting comments and blank lines', () => {
    const at = (rows: string) => {
      const res = parseMostabCsv(`# device: n\n\nL,VGS,VBS,ID,GM\n${rows}`);
      return res.ok ? undefined : res.errors[0];
    };
    const twice = at('3e-8,0.3,-0.1,1,1\n# note\n3e-8,0.3,-0.1,2,2\n');
    expect(twice?.kind).toBe('duplicate-grid-point');
    expect(twice?.location).toBe('line 6');
    // A vbs column is read as vsb with its sign turned, and named as the file holds it.
    expect(twice?.message).toContain(
      'Lines 4 and 6 are both at L = 30\u00a0nm, VBS = \u2212100\u00a0mV and VGS = 300\u00a0mV.',
    );
    // A repeated line can fill the count of a grid with a missing one, and comes first.
    expect(
      at('3e-8,0.3,0,1,1\n3e-8,0.5,0,1,1\n6e-8,0.3,0,1,1\n6e-8,0.3,0,1,1\n')?.message,
    ).toContain('Lines 6 and 7 are both at');
  });

  it('names an axis value written two ways, rather than the grid point it leaves empty', () => {
    const res = parseMostabCsv(
      'L,VGS,ID\n3e-8,0.3,1\n3e-8,0.5,1\n6e-8,0.30000000000000004,1\n6e-8,0.5,1\n',
    );
    expect(res.ok).toBe(false);
    if (!res.ok)
      expect(res.errors[0].message).toContain(
        'The column VGS holds 0.3 and 0.30000000000000004, which are almost equal.',
      );
  });

  it('tells a value rounded two ways from a fine sweep with a line missing', () => {
    const message = (rows: string) => {
      const res = parseMostabCsv(`L,VGS,ID\n${rows}`);
      return res.ok ? undefined : res.errors[0].message;
    };
    // The two values read alike at four digits, and no length holds both.
    expect(
      message('3e-8,0,1\n3e-8,0.33333,1\n3e-8,1.8,1\n6e-8,0,1\n6e-8,0.333333,1\n6e-8,1.8,1\n'),
    ).toContain('The column VGS holds 0.33333 and 0.333333, which are almost equal.');
    // One length holds both, so they are two points, and the missing one is told apart.
    expect(message('3e-8,0,1\n3e-8,1.0001,1\n3e-8,1.0002,1\n6e-8,0,1\n6e-8,1.0001,1\n')).toContain(
      'The file has no line at L = 60\u00a0nm and VGS = 1.0002\u00a0V.',
    );
  });

  it('names both headers of a column given twice', () => {
    const res = parseMostabCsv('L,VGS,VSB,VBS,ID\n1,1,1,1,1\n');
    expect(res.ok).toBe(false);
    if (!res.ok)
      expect(res.errors[0].message).toContain('The columns VSB and VBS are both read as vsb.');
  });

  it('fails on a header with no axis columns', () => {
    const res = parseMostabCsv('ID,GM\n1,2\n');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0].kind).toBe('no-axes');
  });

  it('fails on a ragged data row', () => {
    const res = parseMostabCsv('L,VGS,ID\n1e-8,0.3,1\n1e-8,0.5\n');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0].kind).toBe('ragged-row');
      expect(res.errors[0].message).toContain('Line 3 has 2 cells, and the header has 3 columns.');
    }
  });

  it('fails on empty input (no header)', () => {
    const res = parseMostabCsv('# only: metadata\n');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0].kind).toBe('empty');
  });

  it('strips a UTF-8 BOM before the metadata block', () => {
    const ds = expectOk(parseMostabCsv('\ufeff' + CSV));
    expect(ds.tables[0].id.device).toBe('nch_lvt');
  });

  it('flips the sign of a vbs column to vsb (vsb = -vbs)', () => {
    const csv = `L,VGS,VBS,ID,GM
1e-8,0.3,0,1e-6,1e-5
1e-8,0.3,-0.6,1.1e-6,1.0e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    const vsb = t.grid.axes.find((a) => a.name === 'vsb')!;
    expect(vsb).toBeDefined();
    expect([...vsb.values]).toEqual([0, 0.6]); // {0, -0.6} -> {0, 0.6}
  });

  it('records a declared `# polarity: p` as signed PMOS for the fold', () => {
    const csv = `# device: pch_lvt
# polarity: p
L,VGS,ID,GM
1e-8,-0.3,-1e-6,-1e-5
1e-8,-0.5,-2e-6,-2e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    expect(t.meta.polarity).toEqual({ device: 'p', signedInput: true });
  });

  it('accepts polarity aliases (pmos, pch) and the `type:` key', () => {
    const mk = (kv: string) =>
      expectOk(parseMostabCsv(`${kv}\nL,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n1e-8,0.5,2e-6,2e-5\n`))
        .tables[0].meta.polarity;
    expect(mk('# polarity: pmos')).toEqual({ device: 'p', signedInput: true });
    expect(mk('# polarity: PCH')).toEqual({ device: 'p', signedInput: true });
    expect(mk('# type: p')).toEqual({ device: 'p', signedInput: true });
    expect(mk('# type: nmos')).toEqual({ device: 'n', signedInput: false });
  });

  it('records a declared `# polarity: n` with nothing to fold', () => {
    const csv = `# polarity: n
L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const t = expectOk(parseMostabCsv(csv)).tables[0];
    expect(t.meta.polarity).toEqual({ device: 'n', signedInput: false });
  });

  it('leaves polarity undefined when absent and when the value is unrecognized', () => {
    // No polarity line (the device NAME is never sniffed for type).
    const absent = expectOk(parseMostabCsv(CSV)).tables[0];
    expect(absent.meta.polarity).toBeUndefined();
    // An unrecognized value declares no polarity; the header is kept as written.
    const bad = `# polarity: depletion
L,VGS,ID,GM
1e-8,0.3,1e-6,1e-5
1e-8,0.5,2e-6,2e-5
`;
    const t = expectOk(parseMostabCsv(bad)).tables[0];
    expect(t.meta.polarity).toBeUndefined();
    expect(t.meta.extra).toEqual({ polarity: 'depletion' });
  });

  it('rejects a blank or non-numeric quantity cell', () => {
    const blank = parseMostabCsv('L,VGS,ID,GM\n1e-8,0.3,,1e-5\n1e-8,0.5,2e-6,2e-5\n');
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors[0].kind).toBe('bad-cell');
    const nan = parseMostabCsv('L,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n1e-8,0.5,2e-6,abc\n');
    expect(nan.ok).toBe(false);
    if (!nan.ok) expect(nan.errors[0].kind).toBe('bad-cell');
  });
});

describe('parseMostabStart', () => {
  const enc = new TextEncoder();
  /** The columns that the start of a file names, the axes first. */
  const columnsIn = (input: string | Bytes): string[] => {
    const start = parseMostabStart(input);
    if (!start.ok) return [...start.keys];
    const { axes, quantities } = start.table.grid;
    return [...axes.map((a) => a.name), ...quantities.keys()];
  };

  it('reads a large file only up to its first data line', () => {
    const bytes = enc.encode('L,VGS,ID,GM\n' + '1e-8,0.3,1e-6,1e-5\n'.repeat(200_000));
    const asked: number[] = [];
    const file: Bytes = {
      length: bytes.length,
      subarray: (from, to) => (asked.push(to), bytes.subarray(from, to)),
    };
    expect(columnsIn(file)).toEqual(['l', 'vgs', 'id', 'gm']);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeLessThan(bytes.length / 3);
  });

  it('finds a header behind a long block of metadata', () => {
    const body = '# note: x\n'.repeat(300_000) + 'L,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n';
    expect(columnsIn(enc.encode(body))).toEqual(['l', 'vgs', 'id', 'gm']);
  });

  it('handles CR-only line endings and empty input', () => {
    expect(columnsIn('# meta: 1\rVGS,ID,GM\r1,2,3\r')).toEqual(['vgs', 'id', 'gm']);
    expect(columnsIn('')).toEqual([]);
    expect(columnsIn('# only comments\n')).toEqual([]);
  });

  it('gives a table the identity and the metadata that the whole file gives it', () => {
    const body =
      '# device: nch\n# pdk: demo\n# corner: ss\n# temp: 125\nL,VGS,ID,GM\n1e-8,0.3,1e-6,1e-5\n';
    const start = parseMostabStart(body);
    const [whole] = expectOk(parseMostabCsv(body)).tables;
    expect(start.ok && [start.table.id, start.table.meta]).toEqual([whole.id, whole.meta]);
  });

  it('says when the input ends before the first data line', () => {
    const cut = parseMostabStart('# device: nch\nL,VGS,ID,GM\n');
    expect(cut).toMatchObject({ ok: false, isCut: true, keys: ['l', 'vgs', 'id', 'gm'] });
    const refused = parseMostabStart('L,VGS,ID,ID\n1,2,3,4\n');
    expect(refused).toMatchObject({ ok: false, isCut: false });
  });
});

describe('a file that is longer than what is read at a time', () => {
  const enc = new TextEncoder();
  const PIECE = 2 ** 20;
  const lines = ['# source: 0.13 µm “x”', 'VGS,ID,GM', '0,1e-6,2e-5', '', '0.1,3e-6,4e-5'];

  /** The lines after one long comment, which ends `before` bytes ahead of the first cut. */
  const file = (lineBreak: string, before: number, more: readonly string[]): string =>
    [`# ${'x'.repeat(PIECE - before - 2)}`, ...more].join(lineBreak);

  it.each([
    ['LF', '\n'],
    ['CR LF', '\r\n'],
    ['CR', '\r'],
  ])('gives the same table and the same line numbers for a cut at each place, with %s', (_, nl) => {
    const tail = enc.encode(['', ...lines, ''].join(nl)).length;
    for (let before = 0; before <= tail; before++) {
      const text = file(nl, before, lines);
      for (const input of [text, enc.encode(text)]) {
        const { grid, meta } = expectOk(parseMostabCsv(input)).tables[0];
        expect(meta.extra, `${before} before the cut`).toEqual({ source: '0.13 µm “x”' });
        expect([...grid.axes[0].values]).toEqual([0, 0.1]);
        expect([...columnOf(grid, 'gm')!]).toEqual([2e-5, 4e-5]);
      }
      const bad = parseMostabCsv(enc.encode(file(nl, before, [...lines, '0.2,x,1'])));
      expect(bad.ok || bad.errors[0].location, `${before} before the cut`).toBe('line 7');
    }
  });

  it('never asks for more than a small part of the file', () => {
    const bytes = enc.encode(file('\n', 0, lines) + '\n'.repeat(2 * PIECE));
    let most = 0;
    const input: Bytes = {
      length: bytes.length,
      subarray(from, to) {
        most = Math.max(most, to - from);
        return bytes.slice(from, to);
      },
    };
    expect(expectOk(parseMostabCsv(input)).tables[0].grid.shape).toEqual([2]);
    expect(most).toBe(PIECE);
  });
});

describe('the memory of a parsed table', () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  /** The memory that strings and objects take, without the values of the tables. */
  const held = async (): Promise<number> => {
    /a/.test('a'); // the last match of a regular expression keeps the string that it searched
    // Node frees the text of a dead string in a task after the collection.
    for (let i = 0; i < 3; i++) {
      gc();
      await new Promise((done) => setImmediate(done));
    }
    const { heapUsed, external, arrayBuffers } = process.memoryUsage();
    return heapUsed + external - arrayBuffers;
  };

  // A short piece is copied when it is cut from a string, so each of these is long. The name of the
  // column is no literal, because the look-up of a name swaps the piece for a literal that equals it.
  const column = 'q'.repeat(60);
  it.each([
    ['a line of metadata', '# source: a process with a long name', 'x0'],
    ['the name of a column', '# W: 1e-6', column],
  ])('does not hold the text of the file for %s', async (_, line, first) => {
    const names = [first, ...Array.from({ length: 19 }, (_, k) => `y${k}`)];
    const rows = Array.from(
      { length: 40_000 },
      (_, i) => `${i / 1000},1e-6${`,${i + 1}e-9`.repeat(20)}`,
    );
    const bytes = new TextEncoder().encode(`${line}\nvgs,id,${names.join()}\n${rows.join('\n')}\n`);
    const before = await held();
    const { tables } = expectOk(parseMostabCsv(bytes));
    const more = (await held()) - before;
    expect(tables[0].grid.quantities.has(first)).toBe(true);
    expect(more).toBeLessThan(bytes.length / 10);
  });
});
