import { describe, expect, it } from 'vitest';
import {
  checkDisplayUnit,
  checkLabel,
  checkLabelOf,
  checkSideText,
  checkUnit,
  paramLabel,
  paramLabelOf,
} from './labels';
import { validateSheet } from './validate';
import { loadLibrary } from './library.fixtures';
import { EXAMPLES } from './examples';
import { sanitizeSheet } from './load';
import type { SheetDoc } from './types';

const doc: SheetDoc = {
  title: 'labels',
  polarity: 'n',
  params: [
    { name: 'Av_target', label: 'gain', value: 15, unit: 'V/V', displayUnit: 'dB' },
    { name: 'CL', value: 2e-12, unit: 'F' },
  ],
  equations: [{ name: 'Av', expr: '20', unit: 'V/V' }],
  checks: [
    { id: 'gain-spec', label: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: 'Av_target' },
    { id: 'margin', kind: 'advisory', lhs: 'Av - 1', op: '>=', rhs: '0.1', unit: 'V' },
  ],
};

describe('labels and units of a sheet', () => {
  it('names a parameter and a check in words, else by their scripting names', () => {
    expect(paramLabel(doc.params[0])).toBe('gain');
    expect(paramLabel(doc.params[1])).toBe('CL');
    expect(checkLabel(doc.checks[0])).toBe('gain');
    expect(checkLabel(doc.checks[1])).toBe('margin');
  });

  it('takes a check unit from what it reads, else from the check', () => {
    expect(checkUnit(doc, doc.checks[0])).toBe('V/V');
    expect(checkUnit(doc, doc.checks[1])).toBe('V');
  });

  it('shows a check in the display unit of the parameter it is checked against', () => {
    expect(checkDisplayUnit(doc, doc.checks[0])).toBe('dB');
    expect(checkDisplayUnit(doc, doc.checks[1])).toBeUndefined();
  });

  it('looks a label and a side up by name, a range-end id by its own check', () => {
    expect(paramLabelOf(doc, 'Av_target')).toBe('gain');
    expect(paramLabelOf(doc, 'nope')).toBe('nope');
    expect(checkLabelOf(doc, 'CM_dc=lo@gain-spec')).toBe('gain');
    expect(checkSideText(doc, 'gain-spec', 15)).toBe('23.52\u00a0dB');
    expect(checkSideText(doc, 'margin', 0.1)).toBe('100\u00a0mV');
    expect(checkSideText(doc, 'region', 0.1)).toBe('0.1');
    // A check inside a block is named by its path, and reads in the units of the block's sheet.
    const parent: SheetDoc = {
      title: 'parent',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'amp', doc }],
    };
    expect(checkSideText(parent, 'amp.gain-spec', 15)).toBe('23.52\u00a0dB');
    expect(checkSideText(parent, 'gain-spec', 15)).toBe('15');
  });

  it('warns of a display unit its quantity does not convert to', () => {
    const bad: SheetDoc = {
      ...doc,
      params: [...doc.params, { name: 'VDD', value: 1.8, unit: 'V', displayUnit: 'dB' }],
    };
    const ws = validateSheet(bad).filter((w) => w.rule === 'sheet-display-unit');
    expect(ws).toHaveLength(1);
    expect(ws[0].message).toContain('param "VDD"');
    expect(validateSheet(doc).filter((w) => w.rule === 'sheet-display-unit')).toEqual([]);
  });

  it('keeps labels and display units through the loader', () => {
    const lost: string[] = [];
    const out = sanitizeSheet(JSON.parse(JSON.stringify(doc)), 0, lost);
    expect(lost).toEqual([]);
    expect(out?.params[0]).toMatchObject({ label: 'gain', displayUnit: 'dB' });
    expect(out?.checks[0]).toMatchObject({ label: 'gain' });
    expect(out?.checks[1]).toMatchObject({ unit: 'V' });
  });

  it('names a check inside a block by its path: its label after the block, a region as the region of the block', () => {
    const inner = {
      title: 'inner',
      params: [],
      equations: [],
      checks: [{ id: 'gain-spec', label: 'gain', kind: 'spec', lhs: 'a', op: '>=', rhs: 'b' }],
    };
    const doc = {
      title: 'outer',
      params: [],
      equations: [],
      checks: [],
      blocks: [
        { name: 'amp', doc: inner },
        { name: 'lib', ref: 'x/y' },
      ],
    } as unknown as SheetDoc;
    expect(checkLabelOf(doc, 'amp.gain-spec')).toBe('gain of amp');
    expect(checkLabelOf(doc, 'amp.region')).toBe('region of amp');
    // A block's own check of that name keeps the label its sheet gives it.
    const own = { ...inner, checks: [{ ...inner.checks[0], id: 'region', label: 'overdrive' }] };
    expect(
      checkLabelOf({ ...doc, blocks: [{ name: 'amp', doc: own }] } as never, 'amp.region'),
    ).toBe('overdrive of amp');
    expect(checkLabelOf(doc, 'lib.gain-spec')).toBe('lib.gain-spec');
    expect(checkLabelOf(doc, 'lib.gain-spec', () => inner as unknown as SheetDoc)).toBe(
      'gain of lib',
    );
  });

  it('names the check of a region requirement by the region, with its two voltages in volts', () => {
    const device = (region: string): SheetDoc =>
      ({
        title: 'device',
        params: [],
        givens: { L: '1e-6', id: '1e-5', gm_id: '10', region },
        equations: [],
        checks: [],
      }) as unknown as SheetDoc;
    const outer = {
      title: 'outer',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'tail', doc: device('saturation') }],
    } as unknown as SheetDoc;
    expect(checkLabelOf(device('saturation'), 'region')).toBe('saturation');
    expect(checkLabelOf(device('saturation'), 'CM_dc=lo@region')).toBe('saturation');
    expect(checkLabelOf(device('triode'), 'region')).toBe('triode region');
    expect(checkLabelOf(outer, 'tail.region')).toBe('saturation of tail');
    expect(checkSideText(device('saturation'), 'region', 0.1589)).toBe('158.9\u00a0mV');
    expect(checkSideText(outer, 'tail.region', 0.2695)).toBe('269.5\u00a0mV');
  });

  /** Every shipped sheet — the library's files and the built-in examples — and each sheet a
   *  block of one holds inline, with where it is. */
  const shipped = (): { doc: SheetDoc; where: string }[] => {
    const out: { doc: SheetDoc; where: string }[] = [];
    const walk = (doc: SheetDoc, where: string): void => {
      out.push({ doc, where });
      for (const b of doc.blocks ?? []) if (b.doc) walk(b.doc, `${where} › ${b.name}`);
    };
    for (const { file, doc } of loadLibrary()) walk(doc, file);
    for (const doc of EXAMPLES) walk(doc, `example ${doc.title}`);
    return out;
  };

  it('gives every field and check of every shipped sheet a label, nested blocks included', () => {
    const missing = shipped().flatMap(({ doc, where }) => [
      ...doc.params.filter((p) => !p.label).map((p) => `${where}: param ${p.name}`),
      ...doc.checks.filter((c) => !c.label).map((c) => `${where}: check ${c.id}`),
    ]);
    expect(missing).toEqual([]);
  });

  it('shows a spec noise density and a spec voltage gain of a shipped sheet in its display unit', () => {
    const wrong = shipped().flatMap(({ doc, where }) =>
      doc.params
        .filter(
          (p) =>
            p.role === 'spec' &&
            ((p.unit === 'V/sqrt(Hz)' && p.displayUnit !== 'nV/sqrt(Hz)') ||
              (p.unit === 'V/V' && p.displayUnit !== 'dB')),
        )
        .map((p) => `${where}: ${p.name}`),
    );
    expect(wrong).toEqual([]);
  });
});
