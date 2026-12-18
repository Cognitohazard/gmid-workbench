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
  const base = { to: 'demo_b', mapped: 2, unbound: [], stays: 0, outside: 0, dropped: 0 };
  it('says the switch in one sentence', () => {
    expect(switchSummary(base)).toBe('Switched to demo_b: 2 devices mapped.');
  });
  it('says, beside it, everything that needs the designer', () => {
    expect(
      switchSummary({ ...base, to: 'demo_c', mapped: 1, unbound: ['ldr', 'ld'], outside: 2 }),
    ).toBe(
      'Switched to demo_c: 1 device mapped; ldr, ld left unbound, with no counterpart in demo_c; 2 typed values outside its tables, and what reads them is withheld.',
    );
    expect(switchSummary({ ...base, stays: 1, outside: 1, dropped: 1 })).toBe(
      'Switched to demo_b: 2 devices mapped; 1 block stays where it was bound; 1 typed value outside its tables, and what reads it is withheld; 1 condition no longer checked.',
    );
  });
});
