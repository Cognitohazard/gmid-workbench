// A declared axis-sign selector is a fact about a table, not a decision: it takes the vgs axis
// direction of the tables its devices are sized on, and the result says so. Where a table records
// no direction the typed value stands and the check holds it; tables of opposite sign are a
// conflict; and a selector its table contradicts is the first thing the verdict names. A sheet file has
// no selector, because the voltages of a transistor follow from its nodes.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { table, twoWayVgs } from './library.fixtures';
import { evaluateSheet } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { describe as describeItem, lineText, verdictText } from './describe';
import type { DeviceTable } from '../types';
import { olderForm } from './lines.fixtures';
import { OLDER_LIBRARY, olderHalfMicron, wholeOlder } from './file/older.fixtures';
import type { SheetDoc } from './types';

const pmos = signedMirrorDemo(table);
const ota = olderHalfMicron('otas/five-transistor-ota');

/** The 5T OTA with its load mirror on `load`, and ld_sign typed as `typed`. */
function otaOn(load: DeviceTable, typed: number) {
  const doc = olderForm<SheetDoc>({
    ...ota,
    params: ota.params.map((q) => (q.name === 'ld_sign' ? { ...q, value: typed } : q)),
    blocks: ota.blocks?.map((b) =>
      b.name === 'ldr' || b.name === 'ld' ? { ...b, device: 'p' } : b,
    ),
  });
  return runSheet(doc, table, (id) => (id === 'p' ? load : undefined));
}

describe('an axis-sign selector read from its table', () => {
  it('reads the 5T OTA on a signed p table at its own sign, whatever the sheet types', () => {
    for (const typed of [1, -1]) {
      const res = otaOn(pmos, typed);
      expect(res.verdict?.verdict, `typed ${typed}`).toBe('non-compliant');
      expect(res.values.ld_sign).toBe(-1);
      // The random offset at one sigma. Three of them exceed the 10 mV that the sheet asks for.
      expect(res.values.vos).toBeCloseTo(11.67e-3, 4);
      expect(res.verdict?.failed.map((f) => f.name)).toEqual(['offset-spec']);
      expect(res.selectors).toEqual([
        {
          name: 'ld_sign',
          from: 'table',
          value: -1,
          declared: typed,
          devices: [{ device: 'ld', table: 'pmos_demo', sign: -1 }],
        },
      ]);
    }
    // One note names the selector, the table and the sign, and what the sheet typed instead.
    expect(otaOn(pmos, 1).warnings.filter((w) => w.rule === 'sheet-selector')).toEqual([
      {
        rule: 'sheet-selector',
        severity: 'info',
        message:
          'ld_sign is −1, the vgs axis sign of the table its devices are sized on: "ld" on table ' +
          'pmos_demo; the sheet types +1',
        location: 'ld_sign',
      },
    ]);
  });

  it('keeps the typed value on a table that records no direction, and the check holds it', () => {
    const twoWay = twoWayVgs(pmos);
    const res = otaOn(twoWay, -1);
    expect(res.selectors?.[0]).toMatchObject({ name: 'ld_sign', from: 'declared', value: -1 });
    expect(res.values.ld_sign).toBe(-1);
    // Said, at the selector: the typed value stands because the table runs both ways.
    expect(res.warnings.filter((w) => w.rule === 'sheet-selector')).toEqual([
      {
        rule: 'sheet-selector',
        severity: 'warning',
        message:
          'ld_sign keeps its typed value −1: the vgs axis of table pmos_demo, which "ld" is sized ' +
          'on, runs both ways, so its sign cannot be read',
        location: 'ld_sign',
      },
    ]);
    expect(
      res.warnings.some(
        (w) =>
          w.severity === 'error' &&
          w.message.startsWith('param "ld_sign" is an axis-sign selector') &&
          w.message.includes('runs both ways'),
      ),
    ).toBe(true);
    const item = res.items?.find((i) => i.kind === 'value' && i.name === 'ld_sign');
    const said = item ? describeItem(item) : undefined;
    expect(said?.lines).toEqual(
      expect.arrayContaining([
        'The axis-sign selector ld_sign cannot be read from the table of transistor ld.',
        'Its gate voltages run both ways.',
      ]),
    );
    expect(said?.fix && lineText(said.fix)).toBe(
      'Load a table of transistor ld whose gate voltages run one way.',
    );
  });
});

describe('a typed selector its device cannot be sized at', () => {
  it('says why, at the selector, though the device is never sized and the walk never runs', () => {
    // Typed +1 puts ld past its table, so no check of the walk reaches it: the warning that the
    // typed value stands is what names the cause.
    const res = otaOn(twoWayVgs(pmos), 1);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.find((w) => w.rule === 'sheet-selector')).toMatchObject({
      severity: 'warning',
      location: 'ld_sign',
      message: expect.stringMatching(/^ld_sign keeps its typed value \+1: .* runs both ways/),
    });
  });
});

describe('every library sheet with a selector, its p devices on a signed table', () => {
  it('gives the same result whatever the sheet types, since the table sets the selector', () => {
    // The table's sign reaches what is read before the evaluation as well (the wiring's search
    // ranges), not only the evaluation's own values.
    const withSelectors = [...OLDER_LIBRARY.keys()]
      .map((path) => ({ file: path, doc: wholeOlder(path) }))
      .filter(({ doc }) => doc.params.some((p) => p.convention === 'axis-sign'));
    expect(withSelectors.length).toBeGreaterThan(5);
    for (const { file, doc } of withSelectors) {
      const at = (v: number) => {
        const typed = olderForm<SheetDoc>({
          ...doc,
          params: doc.params.map((p) => (p.convention === 'axis-sign' ? { ...p, value: v } : p)),
          blocks: doc.blocks?.map((b) => (b.doc?.polarity === 'p' ? { ...b, device: 'p' } : b)),
        });
        const res = runSheet(typed, table, (id) => (id === 'p' ? pmos : undefined));
        return { verdict: res.verdict?.verdict, values: res.values, ranges: res.ranges };
      };
      expect(at(-1), file).toEqual(at(1));
    }
  });
});

describe('a selector whose devices are sized on tables of opposite sign', () => {
  /** Two devices whose drain voltages one selector signs, each on its own table. */
  const pair = (a: DeviceTable, b: DeviceTable) => {
    const leaf = (polarity: 'n' | 'p'): SheetDoc => ({
      title: polarity,
      polarity,
      params: [{ name: 'vd', value: 0.5 }],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 'vd' },
      equations: [],
      checks: [],
      provides: ['gm'],
    });
    const doc = olderForm<SheetDoc>({
      title: 'one selector, two conventions',
      polarity: 'n',
      formatVersion: 2,
      params: [{ name: 's', value: 1, convention: 'axis-sign' }],
      blocks: [
        { name: 'a', device: 'a', doc: leaf('n'), params: { vd: 's*0.5' } },
        { name: 'b', device: 'b', doc: leaf('p'), params: { vd: 's*0.5' } },
      ],
      equations: [],
      checks: [],
    });
    const resolve = (id: string) => (id === 'a' ? a : id === 'b' ? b : undefined);
    return { run: runSheet(doc, table, resolve), bare: evaluateSheet(doc, table, resolve) };
  };

  it('is undetermined, names both tables, and names the conflict first', () => {
    const { run, bare } = pair(table, pmos);
    for (const res of [run, bare]) {
      expect(res.selectors?.[0]).toMatchObject({ name: 's', from: 'conflict', declared: 1 });
      const conflict = res.warnings.find(
        (w) => w.severity === 'error' && w.message.startsWith('param "s" is an axis-sign selector'),
      );
      expect(conflict?.message).toBe(
        'param "s" is an axis-sign selector, and the devices that read it are sized on tables ' +
          'whose vgs axes run opposite ways: "a" on table nmos_demo (+1), "b" on table ' +
          'pmos_demo (−1) — size them on tables of one convention, or give each its own selector',
      );
    }
    expect(run.verdict?.verdict).toBe('undetermined');
    // The selector is the root: what failed because of it comes after.
    expect(run.verdict?.failed[0]).toMatchObject({ kind: 'value', name: 's' });
    expect(lineText(verdictText(run.verdict!)[0])).toBe(
      'The verdict is undetermined, because the devices that read the axis-sign selector s are ' +
        'sized on tables of opposite sign.',
    );
    // Its item names both tables and the change.
    const item = run.items?.find((i) => i.kind === 'value' && i.name === 's');
    const said = item ? describeItem(item) : undefined;
    // The one problem of its item, it opens the item's text: the verdict's lead.
    expect(said?.lines).toEqual([
      's has no one value; transistor a is on nmos_demo at +1 and transistor b is on pmos_demo at −1.',
    ]);
    expect(said?.fix && lineText(said.fix)).toBe(
      'Size the devices that read s on tables of one convention, or give each its own selector.',
    );
    // What reads it waits on it: part b is never asked for a drain voltage the typed sign gives.
    expect(run.verdict?.failed.map((f) => f.kind)).not.toContain('device');
  });

  it('gives the selector no value, so what reads it waits on it', () => {
    const { run } = pair(table, pmos);
    expect(run.values.s).toBeUndefined();
    // Block a reads s and sits on a table it fits: still not evaluated at a value that is wrong
    // for b.
    expect(run.values.a__gm).toBeUndefined();
    expect(run.withheld?.a__gm).toBe('s');
  });

  it('counts only devices the evaluation sizes, not one below a block whose table is missing', () => {
    // The top's own device reads s on an N-style table; block m names a device with no table, so
    // nothing in it is sized, and its child's signed table is no conflict.
    const leaf: SheetDoc = {
      title: 'g',
      polarity: 'p',
      params: [{ name: 'vd', value: 0.5 }],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 'vd' },
      equations: [],
      checks: [],
      provides: ['gm'],
    };
    const doc = olderForm<SheetDoc>({
      title: 'missing in between',
      polarity: 'n',
      formatVersion: 2,
      params: [
        { name: 's', value: 1, convention: 'axis-sign' },
        { name: 'vd', value: 0.5 },
      ],
      givens: { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 's*vd' },
      blocks: [
        {
          name: 'm',
          device: 'missing',
          doc: {
            title: 'm',
            polarity: 'n',
            params: [{ name: 'x', value: 1 }],
            blocks: [{ name: 'g', device: 'b', doc: leaf, params: { vd: 'x*0.5' } }],
            equations: [],
            checks: [],
          },
          params: { x: 's' },
        },
      ],
      equations: [],
      checks: [],
    });
    const res = evaluateSheet(doc, table, (id) => (id === 'b' ? pmos : undefined));
    expect(res.selectors?.[0]).toMatchObject({ name: 's', from: 'table', value: 1 });
  });

  it('counts no transistor whose channel type has no loaded table', () => {
    // Only the n-channel table is loaded, so the load mirror is not sized and ld_sign keeps the value
    // that the sheet types.
    const resolve = Object.assign((id: string) => (id === 'n' ? table : undefined), {
      byPolarity: (p: 'n' | 'p') => (p === 'n' ? ['n'] : []),
      nameOf: (id: string) => id,
    });
    const res = runSheet(ota, table, resolve);
    expect(res.warnings.map((w) => w.message)).toContain(
      'Block ld is not calculated, because no p-channel device is loaded. Load a p-channel table.',
    );
    expect(res.selectors).toEqual([{ name: 'ld_sign', from: 'declared', value: 1, devices: [] }]);
    expect(res.warnings.filter((w) => w.rule === 'sheet-selector')).toEqual([]);
  });

  it('reads one value where both tables run one way', () => {
    const { run } = pair(pmos, pmos);
    expect(run.selectors?.[0]).toMatchObject({ name: 's', from: 'table', value: -1 });
    expect(run.warnings.some((w) => w.message.includes('opposite ways'))).toBe(false);
  });
});
