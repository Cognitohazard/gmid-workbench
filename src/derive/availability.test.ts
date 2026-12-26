// A table that lacks a column says which quantity it costs, which column, and what was used
// instead or that nothing could be drawn: in the viewer, the sizer, its report and at import,
// from one set of sentences.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { SIZER_READOUT, sizeDevice } from '../device';
import { NO_LENGTH_SWEEP } from '../lookup';
import { overlayCurvesXY, plottableQuantities } from '../series';
import { validate } from '../qa';
import type { DeviceTable } from '../types';
import {
  DERIVED_FORMS,
  availabilityOf,
  expressionNeeds,
  metaScalars,
  missingInputNotes,
  missingShort,
  quantityAvailability,
  unavailableText,
  widthHeaderText,
} from './index';
import { columnOf } from '../read';

const demo = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.1 } });

/** The demo device with some columns removed, and its `# W:` header where `noWidth`. */
const without = (cols: readonly string[], noWidth = false): DeviceTable => {
  const q = new Map(demo.grid.quantities);
  for (const c of cols) q.delete(c);
  return {
    ...demo,
    grid: { ...demo.grid, quantities: q },
    meta: noWidth ? { ...demo.meta, W: undefined } : demo.meta,
  };
};

const L = 5e-7;
/** The device the sizer reads: swept over length and gate voltage only. */
const flat = generateDemoDevice();
const sizing = (cols: readonly string[], noWidth = false): DeviceTable => {
  const q = new Map(flat.grid.quantities);
  for (const c of cols) q.delete(c);
  return {
    ...flat,
    grid: { ...flat.grid, quantities: q },
    meta: noWidth ? { ...flat.meta, W: undefined } : flat.meta,
  };
};
const at = { gm_id: 12, id: 1e-5 };

describe('what a table can compute, and what it lacks', () => {
  it('lists every quantity the namespace defines, with its form or what it lacks', () => {
    const keys = quantityAvailability(demo).map((a) => a.key);
    for (const k of DERIVED_FORMS.keys()) expect(keys).toContain(k);
    // The picker's view of it is the same set of computable keys.
    const pq = plottableQuantities(demo.grid, 'vgs', Object.keys(metaScalars(demo.meta)));
    for (const k of pq.derived) expect(availabilityOf(demo, k)?.available).toBe(true);
  });

  const cases: [string, DeviceTable, string, string, string][] = [
    [
      'no cgg column',
      without(['cgg']),
      'ft',
      'ft needs the cgg column, which this table lacks',
      'no cgg column',
    ],
    [
      'no gds column',
      without(['gds']),
      'gm_gds',
      'gm_gds needs the gds column, which this table lacks',
      'no gds column',
    ],
    [
      'no # W: header',
      without([], true),
      'id_w',
      'id_w needs the # W: header, which this file lacks',
      'no # W: header',
    ],
  ];
  for (const [what, t, key, says, short] of cases)
    it(`names the quantity and the input on a table with ${what}`, () => {
      const a = availabilityOf(t, key)!;
      expect(a.available).toBe(false);
      expect(unavailableText(a)).toBe(says);
      expect(missingShort(a)).toBe(short);
      expect(expressionNeeds(t, key)).toBe(says);
    });

  it('names the fallback form a table without gmb is read by', () => {
    const a = availabilityOf(without(['gmb']), 'svth_m')!;
    expect(a.available).toBe(true);
    expect(a.fallback?.missing).toEqual(['gmb']);
  });

  it('names what would restore a quantity with a fallback, not every column its definition reads', () => {
    // gamma's definition reads sth and gmb; its fallback needs sth alone, so sth is what is named.
    const a = availabilityOf(without(['sth', 'sfl', 'gamma', 'gmb']), 'gamma')!;
    expect(a.available).toBe(false);
    expect(a.missing).toEqual(['sth']);
    expect(
      missingInputNotes(without(['sth', 'sfl', 'gamma', 'gmb'])).some(
        (n) => n.missing === 'gmb' && /gamma/.test(n.message),
      ),
    ).toBe(false);
  });

  it('counts a column stored under a derived name as what a chart of it draws', () => {
    const q = new Map(demo.grid.quantities);
    q.set('ft', columnOf(demo.grid, 'gm')!);
    q.delete('cgg');
    const t: DeviceTable = { ...demo, grid: { ...demo.grid, quantities: q } };
    expect(availabilityOf(t, 'ft')).toMatchObject({ available: true, form: 'ft', missing: [] });
  });

  it('says what each missing input takes away, once per input', () => {
    const t = without(['cgg', 'sth', 'sfl', 'gamma'], true);
    const notes = missingInputNotes(t);
    expect(notes.find((n) => n.missing === 'cgg')?.message).toMatch(
      /^No cgg column: ft, .*ft_eff.* cannot be drawn or sized$/,
    );
    expect(notes.find((n) => n.missing === '# W:')?.message).toBe(
      'No # W: header: no device can be sized, and id_w cannot be drawn',
    );
    // Not a QA finding: a valid export may leave an optional column out.
    expect(validate(t).some((w) => /cannot be drawn or sized/.test(w.message))).toBe(false);
  });
});

describe('the sizer, on a table that lacks a column', () => {
  it('reports each readout figure it cannot compute in the words the app shows', () => {
    const t = sizing(['cgg', 'gds']);
    const res = sizeDevice({ table: t, L, ...at });
    for (const k of SIZER_READOUT) {
      expect(res.quantities[k]).toBeUndefined();
      expect(res.warnings).toContain(unavailableText(availabilityOf(t, k)!));
    }
  });

  it('refuses to size on a file that declares no width, and says what to do instead', () => {
    expect(() => sizeDevice({ table: sizing([], true), L, ...at })).toThrow(
      widthHeaderText(undefined),
    );
  });

  it('refuses a bound quantity the table cannot compute, naming the column and the alternative', () => {
    expect(() => sizeDevice({ table: sizing(['cgg']), L, ft: 1e9, id: 1e-5 })).toThrow(
      'ft cannot be bound on this table: it has no cgg column. Bind gm/ID, gm or ID instead.',
    );
  });

  it('says a table without a length sweep sizes nothing, and what to load', () => {
    const one = generateDemoDevice({ lengths: [5e-7] });
    const flat: DeviceTable = {
      ...one,
      grid: {
        ...one.grid,
        axes: one.grid.axes.filter((a) => a.name !== 'l'),
        shape: one.grid.shape.filter((_, i) => one.grid.axes[i].name !== 'l'),
      },
    };
    expect(() => sizeDevice({ table: flat, L, ...at })).toThrow(NO_LENGTH_SWEEP);
  });
});

describe('the viewer, on a table that lacks a column or gives no number', () => {
  it('says which column a chart of a quantity needs, not that a name is unknown', () => {
    // One table throws, as a chart of one table always has; beside another, it is that table's note.
    expect(() => overlayCurvesXY([without(['cgg'])], 'gm_id', 'ft')).toThrow(
      'ft needs the cgg column, which this table lacks',
    );
    const ov = overlayCurvesXY([without(['cgg']), demo], 'gm_id', 'ft');
    expect(ov.notes[0]).toBe('ft needs the cgg column, which this table lacks');
  });

  it('says an X that does not move draws nothing, and what to choose instead', () => {
    const ov = overlayCurvesXY([demo], 'gm*0 + 1', 'gm');
    expect(ov.notes[0]).toBe(
      'X (gm*0 + 1) does not vary with vgs, so nothing is drawn. Choose an X that does.',
    );
  });

  it('names no column for a side that is not a number for another reason', () => {
    const ov = overlayCurvesXY([demo], 'vgs', 'sqrt(vgs - 0.6)', 'vgs', null);
    expect(ov.warning).toMatch(
      /^\d+ of \d+ points are not drawn: sqrt\(vgs - 0\.6\) has no value there( · |$)/,
    );
  });

  it('counts the points it does not draw, and names the column that is zero there', () => {
    const q = new Map(demo.grid.quantities);
    const gds = Float64Array.from(columnOf(demo.grid, 'gds')!);
    gds[0] = 0;
    q.set('gds', gds);
    const t: DeviceTable = { ...demo, grid: { ...demo.grid, quantities: q } };
    const ov = overlayCurvesXY([t], 'vgs', 'gm/gds', 'vgs', null);
    expect(ov.warning).toMatch(
      /^1 of \d+ points are not drawn: gm\/gds has no value there \(gds is 0\)( · |$)/,
    );
  });

  it('never says undefined or NaN in any of these sentences', () => {
    const t = without(['cgg', 'gds', 'sth', 'sfl', 'gamma'], true);
    const all = [
      ...quantityAvailability(t).flatMap((a) => [
        unavailableText(a) ?? '',
        a.available ? '' : missingShort(a),
      ]),
      ...missingInputNotes(t).map((n) => n.message),
    ];
    expect(all.filter((s) => /undefined|NaN/.test(s))).toEqual([]);
  });
});
