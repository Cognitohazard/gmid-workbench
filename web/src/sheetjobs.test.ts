// Every question that a tab asks of a design is asked here about the lines of a sheet file, each as the
// job that the tab sends.

import { describe, expect, it } from 'vitest';
import {
  compareNetlist,
  conditionKeyOf,
  groupDevices,
  readSpice,
  sizedNetlist,
  spiceCircuit,
  spiceText,
  withPreferred,
  DEFAULT_SETTINGS as settings,
  type ConditionRun,
  type DeviceTable,
  type PointTableErrors,
} from '@gmid/mostab-core';
import { generateEkvDevice } from '../../src/demo/ekv';
import { amplifier } from '../../src/sheet/file/file.fixtures';
import { readSheet } from '../../src/sheet/file/read';
import { runJob, type JobKind, type JobResults, type SheetJob } from './sheetjobs';

const nmos = generateEkvDevice();
const pmos: DeviceTable = { ...nmos, id: { ...nmos.id, device: 'pmos' } };
const [primary, load] = [nmos, pmos].map((t) => groupDevices([t])[0]);
const at = conditionKeyOf(nmos.id);
const deviceOf = Object.assign((name: string) => (name === 'pmos' ? load : undefined), {
  byPolarity: (p: 'n' | 'p') => (p === 'p' ? ['pmos'] : []),
});
const { lines } = readSheet(amplifier());
if (!lines) throw new Error('the sheet has no lines');
const doc = lines;

const ask = <K extends JobKind>(
  job: Extract<SheetJob, { kind: K }>,
  runs?: readonly ConditionRun[],
) => runJob(job, { primary, deviceOf, refs: new Map(), runs }) as JobResults[K];

const all = { doc, keys: [at], base: at, settings };
const one = { doc, at, base: at, settings };
const runs = ask<'run'>({ kind: 'run', ...all });
const wanted = { ...all, doc: withPreferred(doc, 'L_in', 'min') };

/** What each job answers, as far as it shows that the lines were read. */
const ANSWERS: Record<JobKind, () => void> = {
  run: () => {
    expect(runs.map((r) => r.result?.verdict?.verdict)).toEqual(['feasible']);
    expect(runs[0].result?.blocks?.map((b) => [b.name, b.sizing?.ok])).toEqual([
      ['M1', true],
      ['M2', true],
    ]);
  },
  find: () => {
    const { lengths } = ask<'find'>({ kind: 'find', ...wanted });
    expect(lengths.map((l) => l.name)).toEqual(['L_in']);
    expect(lengths[0].value).toBeLessThan(5e-7);
  },
  findwhy: () => {
    const [length] = ask<'findwhy'>({ kind: 'findwhy', ...wanted }).lengths;
    expect(length.by).toMatchObject({ id: 'gain' });
  },
  searched: () => {
    const ranges = ask<'searched'>({ kind: 'searched', ...all });
    expect([...ranges.keys()]).toEqual(['I1', 'gm_id_in', 'L_in']);
    expect(ranges.get('gm_id_in')).toMatchObject({ lo: 6, hi: 18 });
  },
  feasible: () => {
    const range = ask<'feasible'>({ kind: 'feasible', ...all, param: 'gm_id_in' });
    expect(range.ends?.[0]).toMatchObject({ by: { id: 'gain' } });
    expect(range.ends?.[1].at).toBe(18);
  },
  worksover: () => {
    // The supply of this amplifier can fall until the p-channel transistor has too little voltage.
    const { ends } = ask<'worksover'>({ kind: 'worksover', ...all, param: 'VDD' });
    expect(ends?.[0].at).toBeLessThan(1.8);
    expect(ends?.[0].by).toBeDefined();
  },
  map: () => {
    const map = ask<'map'>({ kind: 'map', ...all, param: 'gm_id_in', param2: 'L_in' });
    expect(map.rows.length).toBeGreaterThan(5);
    expect(map.rows.some((r) => r.pieces.length)).toBe(true);
  },
  place: () =>
    expect(ask<'place'>({ kind: 'place', ...all })[0].result?.values).toEqual(
      runs[0].result?.values,
    ),
  sweep: () => {
    const sweep = ask<'sweep'>({
      ...{ kind: 'sweep', ...one, param: 'gm_id_in', points: 3, range: 'checked' },
    });
    expect(sweep?.x).toEqual([6, 12, 18]);
    expect(sweep?.complete).toEqual([true, true, true]);
  },
  sens: () => {
    const moved = ask<'sens'>({ kind: 'sens', doc, at, settings });
    expect(moved?.map((s) => s.param)).toEqual(['I1', 'gm_id_in', 'L_in']);
  },
  props: () => {
    const props = ask<'props'>({ kind: 'props', doc, at, settings });
    const gm = props?.columns.find((c) => c.device === 'M1' && c.key === 'gm');
    expect(gm?.results.find((r) => r.name === 'A0')?.relPerPct).toBeCloseTo(1, 6);
  },
  errors: () => {
    const [error] = ask<'errors'>({ kind: 'errors', ...one, points: 'centre' }, runs);
    expect(error.values.A0.error).toBeGreaterThanOrEqual(0);
  },
  errordevice: () => {
    const [errors] = ask<'errors'>({ kind: 'errors', ...one, points: 'centre' }, runs);
    const job = { kind: 'errordevice', ...one, errors: errors as PointTableErrors } as const;
    // Every value is at a stored point of the table, so no transistor causes an error.
    expect(ask<'errordevice'>({ ...job, of: { value: 'A0' } }, runs)).toBeUndefined();
  },
  // The input of this amplifier is no voltage of the sheet, so there is no range of it.
  inputrange: () => expect(ask<'inputrange'>({ kind: 'inputrange', ...one }, runs)).toEqual([]),
};

describe('a sheet file in the tabs', () => {
  it.each(Object.entries(ANSWERS))('gets the answer of the job "%s"', (_, answer) => answer());

  it('is exported as a netlist, which gives the same circuit when it is read again', () => {
    const net = sizedNetlist(doc, runs[0].result!);
    expect(net.devices.map((d) => [d.path, d.polarity])).toEqual([
      ['M1', 'n'],
      ['M2', 'p'],
    ]);
    const file = readSpice(spiceText(net));
    const circuit = spiceCircuit(file, file.circuits[0].name, (model) => ({
      polarity: model === 'pmos' ? 'p' : 'n',
    }))!;
    const compared = compareNetlist(doc, net, circuit);
    expect(compared.pairs).toHaveLength(2);
    expect(compared.sizeDifferences).toEqual([]);
    expect(compared.onlySheet).toEqual([]);
    expect(compared.onlyNetlist).toEqual([]);
  });
});
