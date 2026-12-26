// What the app opens, and what it refuses with a reason.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { MAX_SHEET_BYTES, opened, storedReport, type Shelf } from './opensheet';

const NONE: Shelf = { library: new Map() };
/** A sheet in an earlier format. */
const earlier = (over: object = {}) => ({
  title: 'diode',
  polarity: 'n',
  params: [{ name: 'I_ref', value: 1e-5, unit: 'A', role: 'choice', min: 1e-6, max: 1e-4 }],
  equations: [],
  givens: { L: '5e-7', id: 'I_ref', gm_id: '12', vds: 'vgs' },
  checks: [{ id: 'low', label: 'low', lhs: 'vgs', op: '<=', rhs: '0.9', kind: 'spec' }],
  ...over,
});
const refused = (source: unknown): string | undefined => {
  const sheet = opened(source, NONE);
  return 'refused' in sheet ? sheet.refused : undefined;
};

describe('a sheet', () => {
  it('opens in either format, from its text or its data', () => {
    const formatVersion = sheetFile.FILE_VERSION;
    const file: sheetFile.FileSheet = { formatVersion, title: 'diode' };
    const pair = { sheet: file, design: { formatVersion, title: 'diode', sheet: 'diode' } };
    for (const source of [file, JSON.stringify(file)])
      expect(opened(source, NONE)).toEqual({ pair });
    for (const source of [earlier(), JSON.stringify(earlier())])
      expect(opened(source, NONE)).toMatchObject({ pair, report: { toSet: [] } });
  });

  it('is refused with the reason where nothing can be read, or where it is too long', () => {
    for (const source of ['', '{', '[]', 'null', 5, null]) expect(refused(source)).toMatch(/\.$/);
    expect(refused(' '.repeat(MAX_SHEET_BYTES + 1))).toMatch(
      /^The file is larger than 2\sMB, the limit/,
    );
  });

  it('in an earlier format is refused where a damaged part can change its verdict', () => {
    const check = { ...earlier().checks[0], op: 'about' };
    expect(refused(earlier({ checks: [check] }))).toBe(
      "The tool can't read checks[0]. A sheet has no such key, or its value is of the wrong kind. Correct or remove it.",
    );
    expect(refused(earlier({ checks: [check, check, check] }))).toMatch(
      / The tool can't read 2 other keys either\.$/,
    );
    const sheet = opened(earlier({ description: 5 }), NONE);
    expect(sheet).toMatchObject({ report: { toSet: [{ what: 'description', why: 'damaged' }] } });
  });
});

describe('a stored report', () => {
  it('comes back as it was, and anything else is no report', () => {
    const { report } = opened(earlier(), NONE) as { report: sheetFile.ConversionReport };
    expect(storedReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    for (const broken of [
      undefined,
      null,
      5,
      {},
      { ...report, toSet: 5 },
      { ...report, removed: [5] },
    ])
      expect(storedReport(broken)).toBeUndefined();
  });
});
