import { describe, it, expect } from 'vitest';
import { deviceUidFrom, type CharacterizedDevice } from '@gmid/mostab-core';
import { processDeviceChips, switchSummary } from './processswitch';

/** A device as the bench groups one, with only what the header's chips read. */
const dev = (pdk: string, device: string, polarity: 'n' | 'p'): CharacterizedDevice =>
  ({ deviceUid: deviceUidFrom({ pdk, device, polarity }), device }) as CharacterizedDevice;

describe('processDeviceChips', () => {
  it("names the active process's devices by name, and no other process's", () => {
    const a = [dev('demo_a', 'nmos_demo', 'n'), dev('demo_a', 'pmos_demo', 'p')];
    const b = [dev('demo_b', 'nmos_demo_hv', 'n')];
    expect(processDeviceChips([...a, ...b], a[0]).map((c) => c.label)).toEqual([
      'nmos_demo',
      'pmos_demo',
    ]);
    expect(processDeviceChips([...a, ...b], b[0]).map((c) => c.label)).toEqual(['nmos_demo_hv']);
    expect(processDeviceChips(a, undefined)).toEqual([]);
  });

  it('adds the polarity where two devices of one process share a name', () => {
    const lvt = [dev('p1', 'lvt', 'n'), dev('p1', 'lvt', 'p'), dev('p1', 'hvt', 'n')];
    expect(processDeviceChips(lvt, lvt[0]).map((c) => c.label)).toEqual([
      'lvt · n',
      'lvt · p',
      'hvt',
    ]);
  });
});

describe('switchSummary', () => {
  it('says the switch in one sentence, and only what needs the designer beyond it', () => {
    expect(switchSummary('demo_b', 2, 0, 0)).toBe(
      'Switched to demo_b: 2 devices mapped by polarity.',
    );
    expect(switchSummary('demo_b', 1, 1, 1)).toBe(
      'Switched to demo_b: 1 device mapped by polarity; 1 typed value outside its tables; 1 condition no longer checked.',
    );
    expect(switchSummary('demo_lv', 2, 3, 0)).toBe(
      'Switched to demo_lv: 2 devices mapped by polarity; 3 typed values outside its tables.',
    );
  });
});
