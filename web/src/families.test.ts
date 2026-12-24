// A device that a sheet names, and the loaded device that answers to it.

import { deviceUidFrom, tableAt, type AnyTable, type DeviceTable } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import {
  benchDevices,
  bindingOfDevice,
  deviceEntries,
  deviceLookup,
  deviceOfModel,
  entryTableAt,
  listedBinding,
  modelFactsOf,
  nominalsAfter,
  nominalsOf,
  parseRegistry,
  readable,
  shownAt,
} from './families';
import { joinTableName, tableNames, tableUid } from './dashboard';

function table(device: string, pdk?: string, type?: 'n' | 'p'): DeviceTable {
  return {
    id: { device, corner: 'tt', temp: 27, L: [] },
    meta: { pdk, polarity: type && { device: type }, extra: {} },
    grid: { axes: [], quantities: new Map() },
  } as unknown as DeviceTable;
}
const named = (device: string, pdk = '', polarity: 'n' | 'p' | 'unknown' = 'n'): string =>
  bindingOfDevice(deviceUidFrom({ pdk, device, polarity }));
/** The process of the loaded device that answers to a binding, or undefined for none. */
const found = (binding: string, ...tables: DeviceTable[]): string | undefined => {
  const f = deviceLookup(benchDevices(tables, {}))(binding);
  return f && `${f.device} ${f.conditions[0].meta.pdk ?? ''}`.trim();
};

describe('the device that a sheet names', () => {
  it('is the one with its name, where the sheet does not say the process', () => {
    expect(found(named('nch'), table('nch', 'tsmc28', 'n'))).toBe('nch tsmc28');
    expect(found(named('nch'), table('NCH', 'tsmc28'))).toBe('NCH tsmc28');
    expect(found(named('nch'), table('nch_lvt', 'tsmc28', 'n'))).toBeUndefined();
    expect(found(named('nch'), table('nch', 'tsmc28', 'p'))).toBeUndefined();
  });

  it('is of the process that the sheet says, or of a variant of it', () => {
    const [bare, a, b] = [undefined, 'sky130A', 'sky130B'].map((pdk) => table('nfet', pdk, 'n'));
    expect(found(named('nfet', 'sky130'), a)).toBe('nfet sky130A');
    expect(found(named('nfet', 'sky130'), bare)).toBe('nfet');
    expect(found(named('nfet', 'gf180mcu'), a)).toBeUndefined();
    expect(found(named('nfet', 'sky130b'), a, b)).toBe('nfet sky130B');
  });

  it('is none where several can be it', () => {
    const several = [table('nch', 'fab_a', 'n'), table('nch', 'fab_b', 'n')];
    expect(found(named('nch'), ...several)).toBeUndefined();
    expect(found(named('nch', 'fab_b'), ...several)).toBe('nch fab_b');
  });

  it('is listed in a menu as itself, and a name without a device as it is stored', () => {
    const deviceOf = deviceLookup(benchDevices([table('nch', 'tsmc28', 'n')], {}));
    expect(listedBinding(named('nch'), deviceOf)).toBe(named('nch', 'tsmc28'));
    expect(listedBinding(named('pch'), deviceOf)).toBe(named('pch'));
    expect(listedBinding('', deviceOf)).toBe('');
  });
});

it('is found by the model that one of its tables states for a netlist, and gives its unit', () => {
  const line = 'X1 d g s b nch_lvt_mac l=30n w=1u nf=1 multi=1';
  const [tt, ss] = [table('nch_lvt', 'fab', 'n'), table('nch_lvt', 'fab', 'n')];
  const stated = {
    ...ss,
    id: { device: 'nch_lvt', corner: 'ss', temp: 27 },
    meta: { ...ss.meta, extra: { 'netlist-device': line } },
  };
  const devices = benchDevices([tt, stated], {});
  expect(devices).toHaveLength(1);
  for (const model of ['nch_lvt', 'NCH_lvt_mac'])
    expect(deviceOfModel(devices, model)?.device).toBe('nch_lvt');
  expect(deviceOfModel(devices, 'nch_mac')).toBeUndefined();
  expect(modelFactsOf(devices[0], 'NCH_lvt_mac')).toMatchObject({
    polarity: 'n',
    unit: 1,
    copies: 'multi',
  });
  const other = modelFactsOf(devices[0], 'foo');
  expect(other).toMatchObject({ polarity: 'n' });
  expect([other.unit, other.copies]).toEqual([undefined, undefined]);
});

/** A table of `nfet` at a corner, of a transistor with one finger of `W` [m]. */
const finger = (W: number, corner = 'tt', device = 'nfet'): DeviceTable => {
  const t = table(device, 'fab', 'n');
  return { ...t, id: { device, corner, temp: 27 }, meta: { ...t.meta, W } };
};
const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
const TT = { corner: 'tt', temp: 27 };
const SS = { corner: 'ss', temp: 27 };

describe('the finger widths of a device in the header', () => {
  const two = [finger(4e-6), finger(4e-6, 'ss'), finger(1e-6)];

  it('has an entry for each one, and names the width only where there are several', () => {
    const [one] = deviceEntries(benchDevices([finger(4e-6), finger(4e-6, 'ss')], {}));
    expect([one.name, one.label]).toEqual(['nfet', 'nfet · fab · 2 conditions']);
    const entries = deviceEntries(benchDevices([...two, finger(2e-6, 'tt', 'pfet')], {}));
    expect(entries.map((e) => plain(e.label))).toEqual([
      'nfet · 1 µm finger · fab',
      'nfet · 4 µm finger · fab · 2 conditions',
      'pfet · fab',
    ]);
    expect(entries.map((e) => e.tables)).toMatchObject([[two[2]], [two[0], two[1]], [{}]]);
    expect(entryTableAt(entries[0], SS)).toBeUndefined();
    expect(entryTableAt(entries[1], SS)).toBe(two[1]);
  });

  it('shows the finger width nearest to the one on screen', () => {
    const [nfet] = benchDevices(two, {});
    expect(shownAt(nfet, TT, 1e-6)).toBe(two[2]);
    expect(shownAt(nfet, TT, 5e-6)).toBe(two[0]);
    // Only one of the two has a table at this condition.
    expect(shownAt(nfet, SS, 1e-6)).toBe(two[1]);
    expect(shownAt(nfet, undefined, 1e-6)).toBeUndefined();
  });

  it('is in the name of a table only where the tables around it have several', () => {
    const names = (ts: readonly AnyTable[]) => tableNames(ts).map((n) => plain(joinTableName(n)));
    expect(names(two)).toEqual([
      'nfet · 4 µm finger · fab · tt',
      'nfet · 4 µm finger · fab · ss',
      'nfet · 1 µm finger · fab · tt',
    ]);
    expect(names(two.slice(0, 2))).toEqual(['nfet · fab · tt', 'nfet · fab · ss']);
  });

  it('is still there where the values of its tables cannot be read', () => {
    const [nfet] = benchDevices(two, {});
    const left = readable(nfet, new Set([tableUid(two[2])]))!;
    expect(tableAt(left, TT, 1e-6)).toBeUndefined();
    // No other width is read in its place.
    expect(tableAt(left, TT, undefined)).toBeUndefined();
    expect(tableAt(left, TT, 4e-6)).toBe(two[0]);
  });
});

describe('the nominal condition of a device', () => {
  const uid = (device: string): string => deviceUidFrom({ pdk: 'fab', device, polarity: 'n' });
  const nfet = uid('nfet');

  it('holds for every finger width', () => {
    const [device] = benchDevices([finger(4e-6), finger(4e-6, 'ss'), finger(1e-6, 'ss')], {
      [nfet]: SS,
    });
    expect(device.nominal).toEqual(SS);
  });

  it('is read from a stored bench, also where an earlier build stored a table for it', () => {
    const stored = parseRegistry({ order: [], active: 0, nominalByFamily: { a: SS, b: 'uid-1' } })!;
    expect(stored.nominalByFamily).toEqual({ a: SS });
    expect(stored.nominalTables).toEqual({ b: 'uid-1' });
    expect(nominalsOf(stored.nominalTables, new Map([['uid-1', finger(1e-6)]]))).toEqual({ b: TT });
    // A table that did not come back is at no condition, so the device says that it is unresolved.
    const [device] = benchDevices([finger(1e-6)], {
      [nfet]: nominalsOf({ [nfet]: 'uid-2' }, new Map())[nfet],
    });
    expect([device.nominal, device.unresolvedNominal]).toEqual([undefined, 'absent']);
  });

  it('follows the only tables that had it, and stays while another finger width has it', () => {
    const lv = { corner: 'tt_lv', temp: 27 };
    const move = { was: nfet, now: nfet, from: TT, to: lv };
    const after = (...tables: DeviceTable[]) =>
      nominalsAfter({ [nfet]: TT }, [move], benchDevices(tables, {}));
    expect(after(finger(1e-6, 'tt_lv'))).toEqual({ nominals: { [nfet]: lv }, left: [] });
    expect(after(finger(1e-6, 'tt_lv'), finger(4e-6)).nominals).toEqual({ [nfet]: TT });
  });

  it('goes with a table to another device, and what is left of the first one is unresolved', () => {
    const move = (was: string, now: string, at: typeof TT) => ({ was, now, from: at, to: at });
    const lvt = uid('lvt');
    expect(
      nominalsAfter(
        { [nfet]: SS },
        [move(nfet, lvt, SS)],
        benchDevices([finger(1e-6), finger(1e-6, 'ss', 'lvt')], {}),
      ),
    ).toEqual({ nominals: { [nfet]: SS, [lvt]: SS }, left: [nfet] });
    // Two tables that trade their devices trade the nominal conditions.
    expect(
      nominalsAfter(
        { [nfet]: SS, [lvt]: TT },
        [move(nfet, lvt, SS), move(lvt, nfet, TT)],
        benchDevices([finger(1e-6), finger(1e-6, 'ss', 'lvt')], {}),
      ),
    ).toEqual({ nominals: { [nfet]: TT, [lvt]: SS }, left: [] });
  });
});
