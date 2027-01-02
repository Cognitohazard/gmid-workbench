// Every question that a tab asks of a design is asked here about the lines of a sheet file, each as the
// job that the tab sends.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bytesOfBlock,
  compareNetlist,
  conditionKeyOf,
  conditionOf,
  groupDevices,
  headerOf,
  inBlock,
  readSpice,
  sizedNetlist,
  sourceOf,
  spiceCircuit,
  spiceText,
  tableContentHash,
  DEFAULT_SETTINGS as settings,
  type AnyTable,
  type ConditionRun,
  type DeviceTable,
  type PointTableErrors,
} from '@gmid/mostab-core';
import { generateEkvDevice } from '../../src/demo/ekv';
import { amplifier, linesOfFile, twoFit } from '../../src/sheet/file/file.fixtures';
import { readSheet } from '../../src/sheet/file/read';
import {
  jobRunner,
  runJob,
  type JobKind,
  type JobReply,
  type JobResults,
  type SheetJob,
  type ToWorker,
} from './sheetjobs';

const nmos = generateEkvDevice();
/** The same numbers as a PMOS. */
const asPmos = (t: DeviceTable): DeviceTable => ({
  ...t,
  id: { ...t.id, device: 'pmos' },
  meta: { ...t.meta, polarity: { device: 'p', signedInput: false } },
});
const pmos = asPmos(nmos);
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
) => runJob(job, { primary, deviceOf, runs }) as JobResults[K];

const all = { doc, keys: [at], base: at, settings };
const one = { doc, at, base: at, settings };
const runs = ask<'run'>({ kind: 'run', ...all });
/** The same sheet with one length to find, the shortest that passes. */
const wantsLength = (params = amplifier().params!) =>
  linesOfFile(
    amplifier({
      params: params.map((p) => (p.name === 'L_in' ? { ...p, value: 'find' } : p)),
      goal: { min: 'L_in' },
    }),
  );
const wanted = { ...all, doc: wantsLength() };

/** What each job answers, as far as it shows that the lines were read. */
const ANSWERS: Record<JobKind, () => void> = {
  run: () => {
    expect(runs.map((r) => r.result?.verdict?.verdict)).toEqual(['compliant']);
    expect(runs[0].result?.transistors?.map((t) => [t.name, t.sizing?.ok])).toEqual([
      ['M1', true],
      ['M2', true],
    ]);
  },
  find: () => {
    const { length } = ask<'find'>({ kind: 'find', ...wanted });
    // At 180 nm, the next length in the table, the gain fails.
    expect(length).toMatchObject({ name: 'L_in', value: 5e-7, by: { id: 'gain' } });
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
    // A row for each length in the table.
    expect(map.rowsOf).toBe('y');
    expect(map.rows.map((r) => r.at)).toEqual(map.y.searched?.lengths);
    expect(map.rows.some((r) => r.pieces.length)).toBe(true);
  },
  place: () =>
    expect(ask<'place'>({ kind: 'place', ...all })[0].result?.values).toEqual(
      runs[0].result?.values,
    ),
  sweep: () => {
    const sweep = ask<'sweep'>({
      ...{ kind: 'sweep', ...one, param: 'gm_id_in', points: 3, range: 'checked' },
      ends: { min: 6, max: 18 },
    });
    expect(sweep?.x).toEqual([6, 12, 18]);
    expect(sweep?.complete).toEqual([true, true, true]);
  },
  sens: () => {
    const moved = ask<'sens'>({ kind: 'sens', doc, at, points: [], settings });
    expect(moved?.map((s) => s.param)).toEqual(['I1', 'gm_id_in', 'L_in']);
  },
  reason: () => {
    const asked = { param: 'L_in', side: 'less', of: { result: 'A0' } } as const;
    const job = { doc, at, points: [], settings };
    const reason = ask<'reason'>({ kind: 'reason', asked, ...job });
    // The next shorter length in the table, as in the job `sens`.
    const row = ask<'sens'>({ kind: 'sens', ...job })?.find((s) => s.param === 'L_in');
    const { value, change } = reason!.result;
    expect(row?.less?.to).toBeCloseTo(reason!.choice.value + reason!.choice.change, 15);
    expect((100 * change) / value).toBeCloseTo(
      row!.results.find((r) => r.name === 'A0')!.less.changePct!,
      9,
    );
    expect(reason!.parts[0].of[0].name).toBe('M1.gds');
  },
  props: () => {
    const props = ask<'props'>({ kind: 'props', doc, at, settings });
    const gm = props?.columns.find((c) => c.device === 'M1' && c.key === 'gm');
    expect(gm?.results.find((r) => r.name === 'A0')?.changePct).toBeCloseTo(1, 6);
  },
  errors: () => {
    const [error] = ask<'errors'>({ kind: 'errors', ...one, points: 'centre' }, runs);
    expect(error.values.A0.error).toBeGreaterThanOrEqual(0);
  },
  nearest: () => {
    // One transistor whose gate needs more than the supply, with a current and a width.
    const doc = linesOfFile(
      {
        ...{ formatVersion: 3, title: 'one transistor', supplies: ['vdd'] },
        imposed: { vdd: null, in: 'find' },
        transistors: [{ name: 'M1', type: 'n', d: 'vdd', g: 'in', s: 'gnd', b: 'gnd' }],
      },
      {
        ...{ formatVersion: 3, title: 'weak', sheet: 'one transistor' },
        values: { 'V(vdd)': 0.6, 'M1.id': 2e-5, 'M1.L': 5e-7, 'M1.W': 1e-6 },
      },
    );
    const [{ name, by }] = ask<'nearest'>({ kind: 'nearest', doc, keys: [at], settings });
    expect(name).toBe('V(in)');
    expect(by.find(({ typed }) => typed === 'M1.W')?.value).toBeGreaterThan(1e-6);
  },
  errordevice: () => {
    const [errors] = ask<'errors'>({ kind: 'errors', ...one, points: 'centre' }, runs);
    const job = { kind: 'errordevice', ...one, errors: errors as PointTableErrors } as const;
    // Every value is at a stored point of the table, so no transistor causes an error.
    expect(ask<'errordevice'>({ ...job, of: { value: 'A0' } }, runs)).toBeUndefined();
  },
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

// The typed values of a sheet can fit two designs, and only the requirements tell which one a run takes.
describe('a job about the design of a run', () => {
  const [sheet, saturated] = [twoFit(), twoFit('saturated')];
  const sized = ask<'run'>({ kind: 'run', ...all, doc: saturated });
  const here = { doc: sheet, at, settings };
  const asked = { param: 'I1', side: 'more', of: { result: 'A' } } as const;
  const range = { doc: sheet, keys: [at], base: at, settings };
  it.each<SheetJob>([
    { kind: 'sens', ...here, points: [] },
    { kind: 'reason', ...here, asked, points: [] },
    { kind: 'props', ...here },
    { kind: 'worksover', ...range, param: 'VD' },
  ])('takes it from the run that is given: $kind', (job) => {
    const [ofRun, ofSheet] = [sized, undefined].map((runs) => ask(job, runs));
    expect(ofRun).toBeTruthy();
    expect(ofRun).not.toEqual(ofSheet);
  });
});

describe('jobRunner', () => {
  const ss = (t: DeviceTable): DeviceTable => ({
    ...t,
    id: { device: t.id.device, condition: { ...conditionOf(t.id), corner: 'ss' } },
  });
  /** With fewer voltages, because each test hands the tables over. */
  const few = generateEkvDevice({
    vds: { min: 0, max: 1.8, step: 0.3 },
    vsb: { min: 0, max: 0.6, step: 0.3 },
  });
  const tables = [few, asPmos(few), ss(few), ss(asPmos(few))];
  const [n, p] = groupDevices(tables);
  const uid = (t: AnyTable): string => tableContentHash(t);
  /** Each table as the page hands it over, with its values as one block. */
  const handed = tables.map((t) => {
    const packed = inBlock(t);
    return [uid(t), headerOf(packed), bytesOfBlock(sourceOf(packed.grid)!.block)] as const;
  });
  const keyAt = (corner: string) => ({ ...at, corner });
  const job = (...corners: string[]): SheetJob => ({
    ...{ kind: 'run', doc, settings, base: at },
    keys: corners.map(keyAt),
  });
  const bench = {
    primary: n,
    deviceOf: Object.assign((name: string) => (name === 'pmos' ? p : undefined), {
      byPolarity: deviceOf.byPolarity,
    }),
  };
  /** The request for `job`, with what the tables `without` their values say. */
  const request = (id: number, job: SheetJob, without: readonly DeviceTable[]): ToWorker => ({
    id,
    job,
    headers: without.map((t) => [uid(t), headerOf(t)]),
    devices: [n, p].map((d) => ({
      ...d,
      conditions: d.conditions.map(uid),
    })),
    primary: n.deviceUid,
    bindings: [['pmos', p.deviceUid]],
    byPolarity: [['p', ['pmos']]],
  });

  it('evaluates on the tables that it holds, and reads the others only as headers', () => {
    const replies: unknown[] = [];
    const send = jobRunner((m) => replies.push(m));
    const last = () => replies.at(-1) as JobReply;

    for (const table of handed.slice(0, 2)) send({ table: [...table] });
    send(request(1, job('tt'), tables.slice(2)));
    expect(last()).toEqual({ id: 1, ok: true, result: runJob(job('tt'), bench) });

    // A second condition: the two tables that it does not hold yet are enough.
    for (const table of handed.slice(2)) send({ table: [...table] });
    send(request(2, job('tt', 'ss'), []));
    expect(last()).toEqual({ id: 2, ok: true, result: runJob(job('tt', 'ss'), bench) });

    // A table that it was told to drop is not evaluated from its header.
    send({ keep: tables.slice(2).map(uid) });
    send(request(3, job('tt'), tables.slice(0, 2)));
    expect(last()).toMatchObject({ id: 3, ok: false, error: expect.stringMatching(/not read/) });
  });

  // Several places in the core catch an error and go on, for example the size at one length. So a failed read
  // must end the calculation from outside.
  describe('on tables whose parts are read from a file', () => {
    /** A file in memory, which this environment can read at once as a worker does. */
    class File {
      constructor(readonly bytes: Uint8Array) {}
      slice = (from: number, to: number) => new File(this.bytes.slice(from, to));
    }
    let reads = 0;
    let broken = Infinity;
    beforeEach(() => {
      vi.stubGlobal(
        'Blob',
        class {
          constructor() {
            return new File(new Uint8Array(1));
          }
        },
      );
      vi.stubGlobal(
        'FileReaderSync',
        class {
          readAsArrayBuffer({ bytes }: File) {
            if (bytes.length > 1 && reads++ === broken) throw new Error('The disk is gone.');
            return bytes.buffer;
          }
        },
      );
    });
    afterEach(() => void vi.unstubAllGlobals());

    const JOBS: Record<string, SheetJob> = {
      'a run': job('tt', 'ss'),
      'a search for a length': { kind: 'find', ...wanted, keys: [keyAt('tt')], base: at },
      'the errors of a run': { kind: 'errors', ...one, points: 'centre' },
    };
    const answered = runJob(job('tt'), bench) as ConditionRun[];
    /** What the runner says of `asked` on tables that it gets now, where the read `failing` fails. */
    const answersOf = (asked: SheetJob, failing = Infinity) => {
      const said: unknown[] = [];
      const send = jobRunner((m) => said.push(m));
      [reads, broken] = [0, failing];
      for (const [uid, header, bytes] of handed)
        send({ table: [uid, header, new File(bytes) as unknown as Blob] });
      send({ ...request(1, asked, []), runs: answered });
      return said;
    };

    it.each(Object.entries(JOBS))('gives no result of %s where any read fails', (_, asked) => {
      expect(answersOf(asked).at(-1)).toMatchObject({ ok: true });
      const all = reads;
      expect(all).toBeGreaterThan(10);
      for (let failing = 0; failing < all; failing++) {
        expect(answersOf(asked, failing).at(-1)).toMatchObject({
          ok: false,
          unread: expect.stringMatching(/./),
        });
        // No part is read after that.
        expect(reads).toBe(failing + 1);
      }
    });

    it('keeps nothing of a search that a failed read ended', () => {
      const asked = JOBS['a search for a length'];
      const whole = answersOf(asked).at(-1);
      const all = reads;
      for (let failing = 0; failing < all; failing += 5) {
        answersOf(asked, failing);
        expect(answersOf(asked).at(-1)).toEqual(whole);
      }
    });
  });
});
