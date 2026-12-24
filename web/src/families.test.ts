// A device that a sheet names, and the loaded device that answers to it.

import { deviceUidFrom, type DeviceTable } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import {
  benchDevices,
  bindingOfDevice,
  deviceLookup,
  deviceOfModel,
  listedBinding,
  modelFactsOf,
} from './families';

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
