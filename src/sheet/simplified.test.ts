// A declared simplification: the sheet is solved on its simplified circuit beside the full one, and
// reported apart. The full circuit lands where it lands with nothing declared, starting from the
// simplified values where that circuit found them all; the simplified circuit's values, and what
// they cost on the full circuit, are read on both test devices: the simple one of the library
// goldens and the realistic one (src/demo/ekv.ts).

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import {
  firstSimplification,
  lineText,
  simplifiedText,
  standardProblems,
  verdictReason,
  sampleReason,
  stopOf,
  withParams,
  type SheetResult,
  type SheetSimplification,
} from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { loadLibrary, sheet, table } from './library.fixtures';
import { type LinedSheet } from './lines';
import type { FileParam, FileSheet } from './file';
import { cutTable } from './tables.fixtures';
import { linesOfFile, oneTransistor, sought } from './file/file.fixtures';

const BARE: SheetSimplification[] = ['no-channel-length-modulation'];

/** A result as the full circuit gives it, with the simplified circuit's report left out, and what
 *  a declaration adds to the full circuit's result: the record on each finding of the
 *  simplifications its sheet declares (what a fix must not ask to declare again), and how the
 *  simplified circuit reads each block's device. */
const bare = (x: unknown): string =>
  JSON.stringify(x, (k, v: unknown) =>
    (k === 'declared' && Array.isArray(v)) || k === 'simplification' ? undefined : v,
  );
const fullOf = (r: SheetResult): string => bare({ ...r, simplified: undefined });

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
];

describe.each(DEVICES)('a declared simplification, on %s', (_device, tableOf) => {
  it('changes no result where nothing is declared, on every library sheet', () => {
    for (const { file, doc } of loadLibrary()) {
      const r = runSheet(doc, tableOf());
      expect(r.simplified, file).toBeUndefined();
      // An empty list declares nothing.
      const empty = runSheet({ ...doc, simplifications: [] }, tableOf());
      expect(JSON.stringify(empty), file).toBe(JSON.stringify(r));
    }
  });
});

describe('a full circuit with no solution found beside a simplified one that is proved to have none', () => {
  /** The degenerated pair with its inputs too low for the current sources below it. */
  const low = withParams(sheet('otas/degenerated-differential-pair.json'), {
    ...{ CM_dc: 0.3, V_out_dc: 1.8 },
  });
  // The pair has a larger V_DS than this table, except in the simplified circuit, where it is at V_GS.
  const short = cutTable(table, 'vds', (v) => v < 1.01);
  const run = (d: LinedSheet): SheetResult => runSheet(d, short);
  const ignored = (d: LinedSheet): LinedSheet => ({ ...d, simplifications: BARE });

  it('has no operating point, and the result says which circuit is proved', () => {
    const plain = run(low);
    expect(plain.verdict?.verdict).toBe('undetermined');
    const r = run(ignored(low));
    expect(r.verdict).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
    expect(r.designPoint).toMatchObject({ verdict: 'no-operating-point', circuit: 'simplified' });
    const lines = verdictReason(r.verdict!, r.items);
    expect(lineText(lines[0]).replaceAll('\u00a0', ' ')).toBe(
      'With drain effects ignored, a higher V(sp) leaves less V_GS for in, so no value fits.',
    );
    expect(lines.slice(-2).map(lineText)).toEqual([
      'Drain effects are ignored here.',
      'With them, the tool found no design and no proof.',
    ]);
    for (const l of lines) expect(standardProblems(l), lineText(l)).toEqual([]);
    // A sweep names the reason in one sentence.
    const { reason } = sampleReason({ checks: [], failed: [], stops: [stopOf(r.verdict)!] }, 0);
    expect(lineText(reason!)).toBe(
      'With drain effects ignored, no V(sp) gives in the V_GS that it needs.',
    );
    // The search of the full circuit keeps its own cause, which is no proof.
    const apart = (x: SheetResult): string =>
      fullOf({ ...x, verdict: undefined, designPoint: undefined });
    expect(apart(r)).toBe(apart(plain));
  });

  it('is non-compliant where a critical requirement fails, because that speaks of the full circuit', () => {
    const least = { id: 'least', kind: 'spec', lhs: 'CM_dc', op: '>=', rhs: '0.5' } as const;
    const r = run(ignored({ ...low, checks: [...low.checks, least] }));
    expect(r.verdict).toMatchObject({ verdict: 'non-compliant', failed: [{ name: 'least' }] });
    expect(r.verdict?.circuit).toBeUndefined();
  });

  it.each<[string, (f: FileSheet) => FileSheet]>([
    [
      'a mistake in another line',
      (f) => ({ ...f, equations: [...f.equations!, { name: 'extra', expr: '2*(3' }] }),
    ],
    [
      'an unknown name',
      (f) => ({ ...f, equations: [...f.equations!, { name: 'extra', expr: '2*nowhere' }] }),
    ],
    [
      'a value left to set',
      (f) => ({
        ...f,
        params: f.params!.map((p) => {
          const { value, ...rest } = p;
          return p.name === 'CL' ? rest : { ...rest, value };
        }) as FileParam[],
      }),
    ],
  ])('stays undetermined with %s', (_what, change) => {
    const changed = sheet('otas/degenerated-differential-pair.json', change);
    const r = run(ignored(withParams(changed, { CM_dc: 0.3 })));
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.verdict?.circuit).toBeUndefined();
  });
});

describe('a solved value near zero on the simplified circuit', () => {
  /** One device, its current solved so that its transconductance is `gm`, over a current range
   *  wide enough that 1e-6 of its span (1 nA) is larger than the root. */
  const current = (gm: number) =>
    linesOfFile(
      oneTransistor(
        { L: 1e-6, gm_id: 12, id: 'I', vds: 0.9 },
        {
          simplifications: BARE,
          params: [sought('I', 1e-12, 1e-3, 'A')],
          required: { '2*M1.gm': 2 * gm },
          equations: [{ name: 'inv', expr: '1/I' }],
        },
      ),
    );

  it('is shown as found where zero lies outside the range searched, and the full circuit starts there', () => {
    const r = runSheet(current(6e-9), table);
    const s = r.simplified!;
    expect(s.outcome).toBe('found');
    const item = s.items.find((i) => i.kind === 'search' && i.name === 'I')!;
    const landed =
      item.status === 'ok' && item.attributes?.kind === 'search' && item.attributes.value;
    // The root is 6e-9 / 12 = 500 pA, below 1e-6 of the span of the range. The range stays clear
    // of zero, so the search resolves the root to 1e-6 of its own value.
    expect(Math.abs((landed as number) / 5e-10 - 1)).toBeLessThanOrEqual(1e-6);
    expect(landed).toBeLessThan(1e-6 * (1e-3 - 1e-12));
    // Zero is no current the range holds, so the report shows the root as found.
    expect(s.values.I).toBe(landed);
    expect(simplifiedText(s).lines).toContain('The simplified circuit has I = 500\u00a0pA.');
    // The full circuit starts from that root and sizes the device there; every relation holds.
    expect(s.start?.from).toEqual(['I']);
    expect(s.unread).toBeUndefined();
    expect(simplifiedText(s).lines).toContain(
      'The full circuit meets its equations at these values too.',
    );
    expect(r.values.I).toBeCloseTo(5e-10, 11);
    expect((r.values.inv as number) * (r.values.I as number)).toBeCloseTo(1, 9);
  });
});

describe('the simplification a declaration list declares', () => {
  it('is its first one the engine evaluates, bare or typed', () => {
    expect(firstSimplification(undefined)).toBeUndefined();
    expect(firstSimplification([])).toBeUndefined();
    expect(firstSimplification(['not-evaluated'])).toBeUndefined();
    expect(firstSimplification(['not-evaluated', 'no-channel-length-modulation'])).toEqual({
      name: 'no-channel-length-modulation',
      form: 'bare',
    });
    expect(
      firstSimplification([{ name: 'no-channel-length-modulation', vds: '0.9' }, ...BARE]),
    ).toEqual({ name: 'no-channel-length-modulation', form: 'typed', vds: '0.9' });
  });
});
