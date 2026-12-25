// A block that declares its channel type and names no device: bound to the one loaded device of
// its type, by runSheet and by the corners path alike, and never over a binding the designer wrote.

import { describe, it, expect } from 'vitest';
import { runSheet } from './index';
import { lineText, verdictText } from './describe';
import { REFS, sheet, table } from './library.fixtures';
import {
  groupDevices,
  pdkOf,
  runCondition,
  runConditions,
  type CharacterizedDevice,
} from '../corners';
import type { DeviceTable } from '../types';
import type { DeviceResolver } from './eval';
import type { SheetDoc } from './types';
import { bindDeclaredPolarity } from './polarity';
import { sizedNetlist, spiceText, type NetlistDevice } from './spice';

const typed = (t: DeviceTable, device: string, p: 'n' | 'p'): DeviceTable => ({
  ...t,
  id: { ...t.id, device },
  meta: { ...t.meta, polarity: { device: p, signedInput: false } },
});
const nmos = typed(table, 'nch', 'n');
const pmos = typed(table, 'pch', 'p');
const pmos2 = typed(table, 'pch_lvt', 'p');
const OTA = sheet('otas/five-transistor-ota.json');

/** A resolver over named tables, saying which are of each type. */
const resolver = (tables: Record<string, DeviceTable>): DeviceResolver =>
  Object.assign((b: string) => tables[b], {
    byPolarity: (p: 'n' | 'p') =>
      Object.keys(tables).filter((b) => tables[b].meta.polarity?.device === p),
    nameOf: (b: string) => `${b} device`,
  });
const notes = (ws: readonly { rule: string; message: string }[]) =>
  ws.filter((w) => w.rule === 'sheet-polarity-bound').map((w) => w.message);
const mismatches = (ws: readonly { rule: string }[]) =>
  ws.filter((w) => w.rule === 'sheet-polarity').length;

describe('a block that declares its channel type and names no device', () => {
  it('is bound to the one loaded device of its type, and the result says so', () => {
    const res = runSheet(OTA, nmos, resolver({ nch: nmos, pch: pmos }), REFS);
    expect(notes(res.warnings)).toEqual([
      'block "ldr" names no device and declares polarity p; it is sized on "pch device", the one p-channel device loaded',
      'block "ld" names no device and declares polarity p; it is sized on "pch device", the one p-channel device loaded',
    ]);
    expect(mismatches(res.warnings)).toBe(0);
  });

  it('is withheld where no device of its type is loaded, naming the fix', () => {
    const res = runSheet(OTA, nmos, resolver({ nch: nmos }), REFS);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(notes(res.warnings)).toEqual([]);
    expect(mismatches(res.warnings)).toBe(0);
    expect(verdictText(res.verdict!).map(lineText)).toContain(
      'The verdict is undetermined, because no p-channel device is loaded, and blocks ldr and ld declare that type. Load a p-channel table.',
    );
  });

  it('is withheld where several devices of its type are loaded, naming each to bind it to', () => {
    const res = runSheet(OTA, nmos, resolver({ nch: nmos, pch: pmos, pch_lvt: pmos2 }), REFS);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(mismatches(res.warnings)).toBe(0);
    expect(verdictText(res.verdict!).map(lineText)).toContain(
      'The verdict is undetermined, because more than one p-channel device is loaded, and blocks ldr and ld declare that type. Bind them to one of: pch device and pch_lvt device.',
    );
  });

  it('is withheld with what is inside it, and only the block is named', () => {
    // Each cascode of this amplifier is a block with a bias transistor of its own type in it.
    const amp = sheet('multistage/fd-telescopic-ota.json');
    const several: Record<string, DeviceTable> = { nch: nmos, pch: pmos, pch_lvt: pmos2 };
    for (const tables of [{ nch: nmos }, several]) {
      const res = runSheet(amp, nmos, resolver(tables), REFS);
      expect(res.blocks?.find((b) => b.name === 'cbp')).toMatchObject({ provides: {}, checks: [] });
      expect(mismatches(res.warnings)).toBe(0);
    }
  });

  it('is sized on its parent’s table, as before, where the caller does not say which devices are loaded', () => {
    // A script that passes no byPolarity, the goldens' runs among them, keeps today's behaviour.
    const plain = Object.assign((b: string) => ({ nch: nmos, pch: pmos })[b], {}) as DeviceResolver;
    for (const r of [plain, undefined]) {
      const res = runSheet(OTA, nmos, r, REFS);
      expect(notes(res.warnings)).toEqual([]);
      expect(mismatches(res.warnings)).toBe(2);
    }
  });

  it('never replaces a binding the designer wrote', () => {
    const bound: SheetDoc = {
      ...OTA,
      blocks: OTA.blocks!.map((b) => (b.name === 'ldr' ? { ...b, device: 'pch_lvt' } : b)),
    };
    const res = runSheet(bound, nmos, resolver({ nch: nmos, pch: pmos, pch_lvt: pmos2 }), REFS);
    expect(notes(res.warnings)).toEqual([]);
    const one = runSheet(bound, nmos, resolver({ nch: nmos, pch: pmos }), REFS);
    // ld is bound; ldr keeps the device it names (here not loaded), never the one candidate.
    expect(notes(one.warnings)).toEqual([
      'block "ld" names no device and declares polarity p; it is sized on "pch device", the one p-channel device loaded',
    ]);
  });

  it('is withheld the same way by the corners path where several or none are loaded', () => {
    for (const [tables, fix] of [
      [[nmos, pmos, pmos2], 'Bind them to one of: pch device and pch_lvt device.'],
      [[nmos], 'Load a p-channel table.'],
    ] as const) {
      const devices = groupDevices([...tables]);
      const named = Object.fromEntries(tables.map((t) => [t.id.device, t]));
      const lookup = Object.assign(
        (b: string): CharacterizedDevice | undefined => devices.find((d) => d.device === b),
        {
          byPolarity: (p: 'n' | 'p') =>
            devices.filter((d) => d.conditions[0].meta.polarity?.device === p).map((d) => d.device),
          nameOf: (b: string) => `${b} device`,
        },
      );
      const primary = devices.find((d) => d.device === 'nch')!;
      const run = runCondition(OTA, primary, { corner: 'tt', temp: 27 }, lookup, REFS);
      const script = runSheet(OTA, nmos, resolver(named), REFS);
      expect(run.result?.verdict).toEqual(script.verdict);
      expect(run.result?.items).toEqual(script.items);
      expect(verdictText(script.verdict!).map(lineText).join(' ')).toContain(fix);
    }
  });

  it('is bound at a checked condition as where the design is sized', () => {
    const at = (t: DeviceTable, corner: string, temp: number): DeviceTable => ({
      ...t,
      id: { device: t.id.device, condition: { corner, temp } },
    });
    const devices = groupDevices([
      at(nmos, 'tt', 27),
      at(nmos, 'ss', -40),
      at(pmos, 'tt', 27),
      at(pmos, 'ss', -40),
    ]);
    const lookup = Object.assign(
      (b: string): CharacterizedDevice | undefined => devices.find((d) => d.device === b),
      {
        byPolarity: (p: 'n' | 'p') => (p === 'p' ? ['pch'] : ['nch']),
        nameOf: (b: string) => `${b} device`,
      },
    );
    const nch = devices.find((d) => d.device === 'nch')!;
    const tt = { corner: 'tt', temp: 27 };
    const ss = { corner: 'ss', temp: -40 };
    const runs = runConditions(OTA, nch, [tt, ss], lookup, REFS, tt);
    for (const run of runs) {
      const ws = run.result?.warnings ?? [];
      // Bound, said once, and never also "sized on its parent's table".
      expect(notes(ws)).toHaveLength(2);
      expect(mismatches(ws)).toBe(0);
    }
    expect(runs.map((r) => r.design)).toEqual(['sized', 'checked']);
  });

  it('is bound the same way by the corners path', () => {
    const devices = groupDevices([nmos, pmos]);
    const byName = (n: string) => devices.find((d) => d.device === n)!;
    const lookup = Object.assign(
      (b: string): CharacterizedDevice | undefined =>
        b === 'nch' ? byName('nch') : b === 'pch' ? byName('pch') : undefined,
      {
        byPolarity: (p: 'n' | 'p', process: string) =>
          process === pdkOf(nmos) ? (p === 'p' ? ['pch'] : ['nch']) : [],
        nameOf: (b: string) => `${b} device`,
      },
    );
    const run = runCondition(OTA, byName('nch'), { corner: 'tt', temp: 27 }, lookup, REFS);
    const script = runSheet(OTA, nmos, resolver({ nch: nmos, pch: pmos }), REFS);
    const ws = run.result?.warnings ?? [];
    expect(notes(ws)).toEqual(notes(script.warnings));
    expect(run.result?.verdict).toEqual(script.verdict);
  });
});

describe('the netlist export of a sheet whose p-channel blocks were bound by their type', () => {
  it('names the p-channel table and writes its process, read through the bound device', () => {
    const inPdk = (t: DeviceTable): DeviceTable => ({ ...t, meta: { ...t.meta, pdk: 'sky130A' } });
    const tables = { nch: inPdk(nmos), pch: inPdk(pmos) };
    const resolve = resolver(tables);
    const res = runSheet(OTA, tables.nch, resolve, REFS);
    // The netlist is written from the document the run sized: the blocks bound as it bound them.
    const bound = bindDeclaredPolarity(OTA, 'n', {
      byPolarity: (p) => resolve.byPolarity!(p, 'sky130A'),
      polarityOf: (b) => tables[b as keyof typeof tables]?.meta.polarity?.device,
    });
    const net = sizedNetlist(bound.doc, res);
    const byPath = Object.fromEntries(net.devices.map((d) => [d.path, d]));
    expect(byPath.ldr.device).toBe('pch');
    expect(byPath.ld.device).toBe('pch');
    const tableOf = (d: NetlistDevice) => (d.device ? d.device : 'nch');
    const text = spiceText(net, {
      model: tableOf,
      table: tableOf,
      pdk: (d) => tables[tableOf(d) as keyof typeof tables].meta.pdk,
    });
    expect(text).toMatch(/^\* tables: nch \([^)]*\); pch \(ldr, ld\)$/m);
    expect(text).not.toMatch(/generic M card/);
    expect(text).toMatch(/sky130/);
  });
});

describe('a design that reads devices of two processes', () => {
  const of = (t: DeviceTable, pdk: string | undefined): DeviceTable => ({
    ...t,
    meta: { ...t.meta, pdk },
  });
  /** The OTA with its two p-channel loads bound to `binding` by their own entries. */
  const bound = (binding: string): SheetDoc => ({
    ...OTA,
    blocks: (OTA.blocks ?? []).map((b) =>
      b.name === 'ldr' || b.name === 'ld' ? { ...b, device: binding } : b,
    ),
  });
  const mixed = (ws: readonly { rule: string; message: string }[]) =>
    ws.filter((w) => w.rule === 'sheet-mixed-process').map((w) => w.message);

  it('warns once for each block bound to a device of another process, naming the fix', () => {
    const res = runSheet(
      bound('pch'),
      of(nmos, 'demo_a'),
      resolver({ pch: of(pmos, 'demo_c') }),
      REFS,
    );
    expect(mixed(res.warnings)).toEqual([
      'block "ldr" reads pch of process demo_c, and the sheet\'s device is of process demo_a, so the design mixes two processes; bind the block to a device of demo_a',
      'block "ld" reads pch of process demo_c, and the sheet\'s device is of process demo_a, so the design mixes two processes; bind the block to a device of demo_a',
    ]);
  });

  it('warns the same in a run at one condition, as the app runs a sheet', () => {
    const [own, other] = groupDevices([of(nmos, 'demo_a'), of(pmos, 'demo_c')]);
    const deviceOf = Object.assign((b: string) => (b === 'pch' ? other : undefined), {});
    const run = runCondition(bound('pch'), own, own.keys[0], deviceOf, REFS);
    expect(mixed(run.result?.warnings ?? [])).toHaveLength(2);
  });

  it('says nothing when the processes match, or when a table declares none', () => {
    for (const [own, other] of [
      ['demo_a', 'demo_a'],
      ['demo_a', 'DEMO_A'],
      ['demo_a', undefined],
      [undefined, 'demo_c'],
    ] as const) {
      const res = runSheet(bound('pch'), of(nmos, own), resolver({ pch: of(pmos, other) }), REFS);
      expect(mixed(res.warnings)).toEqual([]);
    }
  });
});
