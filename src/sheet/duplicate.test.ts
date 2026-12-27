// A name that two params or equations of a sheet have gives the name no one value. Validation
// refuses the sheet, and the structure gate withholds everything that reads the name. Both name it,
// each place that declares it and the fix, in the same words.

import { describe, expect, it } from 'vitest';
import type { FileSheet } from './file';
import { linesOfFile } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { sheet, table, wholeFile } from './library.fixtures';
import { validateSheet, verdictText, lineText, textOf } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { duplicateNames } from './validate';

/** The errors about a name declared twice, in a list of findings. */
const said = (list: readonly { severity: string; message: string }[]): string[] =>
  list.filter((w) => w.severity === 'error' && /declares/.test(w.message)).map((w) => w.message);

const OTA = 'otas/five-transistor-ota.json';
/** The five-transistor OTA with another sheet for its bias block. */
const withBias = (change: (bias: FileSheet) => FileSheet): LinedSheet =>
  sheet(OTA, (f) => {
    const name = f.blocks!.find((b) => b.name === 'bias')!.ref!;
    return { ...f, sheets: [{ name, sheet: change(wholeFile(name)) }] };
  });

describe('a param declared twice', () => {
  const path = 'applications/sc-settling-to-ota-spec.json';
  const doc = sheet(path);
  const at = doc.params.findIndex((p) => p.name === 'CL');
  const twice = sheet(path, (f) => ({
    ...f,
    params: [...f.params!, { ...f.params![at], value: 5e-12 }],
  }));

  it('lists each name declared more than once, with every place', () => {
    expect(duplicateNames(twice)).toEqual([
      { why: 'duplicate', names: ['CL'], relations: [], places: [at + 1, twice.params.length] },
    ]);
    expect(duplicateNames(doc)).toEqual([]);
  });

  it('is refused by validation and by the run in the same words', () => {
    const message = `The params list declares CL twice, at positions ${at + 1} and ${twice.params.length}, so no one value is the value of CL. Keep one declaration of CL, and remove or rename the other.`;
    expect(said(validateSheet(twice))).toContain(message);
    expect(said(runSheet(twice, table).warnings)).toContain(message);
  });

  it('reads undetermined, names the param and the fix, and picks neither value', () => {
    const res = runSheet(twice, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because the statements of the sheet do not determine one design.',
    ]);
    const own = res.items?.find((i) => i.kind === 'sheet' && i.path.length === 0);
    expect(own?.status).toBe('failed');
    const text = own?.status === 'failed' ? textOf(own.cause) : undefined;
    expect(text?.lines?.join(' ')).toMatch(
      /The params list declares CL twice, at positions \d+ and \d+, so no one value is the value of CL\./,
    );
    expect(text?.fixText).toBe('Keep one declaration of CL, and remove or rename the other.');
    // Neither value reaches a result: the param and what reads it have no number.
    expect(res.values.CL).toBeUndefined();
    expect(res.values.CL_eff).toBeUndefined();
    expect(res.items?.find((i) => i.name === 'CL_eff')?.status).toBe('withheld');
    expect(res.items?.find((i) => i.kind === 'transistor' && i.name === 'in')?.status).toBe(
      'withheld',
    );
    // What does not read the param is still evaluated.
    expect(res.values.SR_req).toBeCloseTo(0.5 / ((0.3 * 20e-9) / 2), 0);
  });

  it('leaves a sheet undetermined whose block declares a name twice, and says why', () => {
    const doc = withBias((f) => ({
      ...f,
      params: [...f.params!, { ...f.params!.find((p) => p.name === 'I_ref')!, value: 2e-6 }],
    }));
    const res = runSheet(doc, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.some((w) => /declares I_ref twice, at positions/.test(w.message))).toBe(
      true,
    );
  });
});

describe('an equation declared twice', () => {
  const doc = sheet(OTA);
  const at = doc.equations.findIndex((e) => e.name === 'Rout');
  const twice = sheet(OTA, (f) => ({
    ...f,
    equations: [...f.equations!, { name: 'Rout', expr: '1/in.gds', unit: 'ohm' }],
  }));
  const message = `The equations list declares Rout twice, at positions ${at + 1} and ${twice.equations.length}, so no one value is the value of Rout. Keep one declaration of Rout, and remove or rename the other.`;

  it('is refused by validation in the words of the run, which lists it once', () => {
    expect(said(validateSheet(doc))).toEqual([]);
    expect(said(validateSheet(twice))).toEqual([message]);
    expect(said(runSheet(twice, table).warnings)).toEqual([message]);
  });

  it('gives no number to the equation and to what reads it, and keeps the rest', () => {
    const good = runSheet(doc, table);
    const res = runSheet(twice, table);
    // A requirement fails too, and says nothing about a sheet with a mistake.
    expect(good.verdict?.verdict).toBe('non-compliant');
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(good.values.Av).toBeGreaterThan(0);
    expect(res.values.Rout).toBeUndefined();
    expect(res.values.Av).toBeUndefined();
    expect(res.values.in__gm).toBe(good.values.in__gm);
    const items = res.items?.filter((i) => i.path.length === 0) ?? [];
    expect(items.filter((i) => i.name === 'Rout').map((i) => i.status)).toEqual(['failed']);
    expect(items.find((i) => i.name === 'Av')?.status).toBe('withheld');
  });

  it('reads undetermined where nothing else fails', () => {
    const plain = linesOfFile({
      formatVersion: 3,
      title: 'divider',
      params: [{ name: 'V', owner: 'spec', value: 1 }],
      equations: [
        { name: 'half', expr: 'V/2' },
        { name: 'half', expr: 'V/3' },
      ],
    });
    const res = runSheet(plain, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.half).toBeUndefined();
  });

  it('leaves out entries whose name is empty or no text, which a script can pass', () => {
    const named = (name: unknown): LinedSheet => ({
      ...doc,
      equations: [
        ...doc.equations,
        { name: name as string, expr: '1' },
        { name: name as string, expr: '2' },
      ],
    });
    for (const name of [undefined, '', 7]) {
      expect(duplicateNames(named(name))).toEqual([]);
      expect(() => runSheet(named(name), table)).not.toThrow();
    }
  });

  it('is refused inside a block, under the name of the block', () => {
    const doc = withBias((f) => ({
      ...f,
      equations: [
        { name: 'x', expr: '1' },
        { name: 'x', expr: '2' },
      ],
    }));
    const inBlock =
      'block "bias": The equations list declares x twice, at positions 1 and 2, so no one value is the value of x. Keep one declaration of x, and remove or rename the other.';
    expect(said(validateSheet(doc))).toEqual([inBlock]);
    expect(said(runSheet(doc, table).warnings)).toEqual([inBlock]);
  });
});

describe('a param and an equation of one name', () => {
  const at = sheet(OTA).equations.findIndex((e) => e.name === 'Rout');
  const both = sheet(OTA, (f) => ({
    ...f,
    params: [...f.params!, { name: 'Rout', owner: 'spec', value: 5e5 }],
  }));

  it('is refused with the place of each, and neither value reaches a result', () => {
    const message = `The params list declares Rout at position ${both.params.length} and the equations list declares it at position ${at + 1}, so no one value is the value of Rout. Keep one declaration of Rout, and remove or rename the other.`;
    expect(said(validateSheet(both))).toContain(message);
    const res = runSheet(both, table);
    expect(said(res.warnings)).toContain(message);
    expect(res.values.Rout).toBeUndefined();
    expect(res.values.Av).toBeUndefined();
    const items = res.items?.filter((i) => i.path.length === 0 && i.name === 'Rout');
    expect(items?.map((i) => i.status)).toEqual(['withheld']);
  });
});
