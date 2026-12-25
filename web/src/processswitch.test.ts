import { describe, it, expect } from 'vitest';
import {
  deviceUidFrom,
  type CharacterizedDevice,
  type ConditionKey,
  type DeviceLookup,
} from '@gmid/mostab-core';
import {
  asks,
  conditionAsks,
  conditionPickKey,
  matchCondition,
  pickText,
  planSwitch,
  processDeviceChips,
  slotName,
  type Slot,
} from './processswitch';

/** A device as the bench groups one, with only what the header's chips read. */
const dev = (pdk: string, device: string, polarity: 'n' | 'p'): CharacterizedDevice =>
  ({
    deviceUid: deviceUidFrom({ pdk, device, polarity }),
    device,
    conditions: [{ id: { device }, meta: { pdk } }],
  }) as unknown as CharacterizedDevice;

describe('processDeviceChips', () => {
  it('names every finger width of a device, each unit once', () => {
    const label = (...widths: number[]): string => {
      const device = {
        ...dev('a', 'nch', 'n'),
        conditions: widths.map((W) => ({ id: { device: 'nch' }, meta: { pdk: 'a', W } })),
      } as unknown as CharacterizedDevice;
      return processDeviceChips([device], device)[0].label.replaceAll('\u00a0', ' ');
    };
    expect(label(4e-6)).toBe('nch');
    expect(label(4e-6, 1e-6)).toBe('nch · 1, 4 µm finger');
    expect(label(1e-6, 5e-7)).toBe('nch · 500 nm, 1 µm finger');
    expect(label(1e-6, 2.5e-7, 4e-6, 5e-7)).toBe('nch · 250, 500 nm, 1, 4 µm finger');
  });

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

/** A device with the conditions given, as the switch reads one. */
const held = (
  pdk: string,
  device: string,
  polarity: 'n' | 'p',
  keys: ConditionKey[],
): CharacterizedDevice =>
  ({
    deviceUid: deviceUidFrom({ pdk, device, polarity }),
    device,
    keys,
    conditions: keys.map((k) => ({ id: { device, condition: k }, meta: { pdk } })),
    duplicates: [],
  }) as unknown as CharacterizedDevice;

const tt27 = { corner: 'tt', temp: 27 };
const ss40 = { corner: 'ss', temp: -40 };
const typ27 = { corner: 'typical', temp: 27 };
const slow40 = { corner: 'slow', temp: -40 };

describe('matchCondition', () => {
  it('matches a condition whose every dimension matches', () => {
    const target = held('b', 'n1', 'n', [tt27, ss40]);
    expect(matchCondition(tt27, target, {})).toEqual(tt27);
    expect(matchCondition(ss40, target, {})).toEqual(ss40);
  });

  it('matches a number only to the same number', () => {
    const target = held('b', 'n1', 'n', [tt27]);
    expect(matchCondition({ corner: 'tt', temp: 85 }, target, {})).toBeUndefined();
    // A dimension the target lacks is never filled in.
    expect(matchCondition({ corner: 'tt', temp: 27, vdd: 1.8 }, target, {})).toBeUndefined();
  });

  it('matches a text value the target does not name only through a pick', () => {
    const target = held('b', 'n1', 'n', [typ27, slow40]);
    expect(matchCondition(tt27, target, {})).toBeUndefined();
    const picks = { [conditionPickKey('corner', 'tt')]: 'typical' };
    expect(matchCondition(tt27, target, picks)).toEqual(typ27);
    // A pick of no match leaves the condition unmatched.
    expect(matchCondition(tt27, target, { [conditionPickKey('corner', 'tt')]: '' })).toBe(
      undefined,
    );
    // A pick renames text only: the temperature must still match.
    expect(matchCondition({ corner: 'tt', temp: -40 }, target, picks)).toBeUndefined();
  });

  it('never renames a value the target names, whatever is remembered', () => {
    const target = held('b', 'n1', 'n', [tt27, typ27]);
    const picks = { [conditionPickKey('corner', 'tt')]: 'typical' };
    expect(matchCondition(tt27, target, picks)).toEqual(tt27);
  });
});

describe('conditionAsks', () => {
  it('asks once for each text value the target does not name, offering what can match', () => {
    const target = held('b', 'n1', 'n', [typ27, slow40]);
    expect(conditionAsks([tt27, ss40, { corner: 'tt', temp: -40 }], target)).toEqual([
      { dimension: 'corner', value: 'tt', options: ['typical', 'slow'] },
      { dimension: 'corner', value: 'ss', options: ['slow'] },
    ]);
  });

  it('offers a value that matches one key, though another key with it has no match', () => {
    const target = held('b', 'n1', 'n', [typ27]);
    const asked = conditionAsks([tt27, { corner: 'tt', temp: 125 }], target);
    expect(asked).toEqual([{ dimension: 'corner', value: 'tt', options: ['typical'] }]);
    const picks = { [conditionPickKey('corner', 'tt')]: 'typical' };
    expect(matchCondition({ corner: 'tt', temp: 125 }, target, picks)).toBeUndefined();
  });

  it('asks nothing when a name is held, or when no rename can match a number', () => {
    expect(conditionAsks([tt27], held('b', 'n1', 'n', [tt27]))).toEqual([]);
    expect(conditionAsks([ss40], held('b', 'n1', 'n', [tt27]))).toEqual([]);
    expect(conditionAsks([tt27], undefined)).toEqual([]);
  });
});

describe('planSwitch', () => {
  const a = held('demo_a', 'nmos_demo', 'n', [tt27]);
  const ap = held('demo_a', 'pmos_demo', 'p', [tt27]);
  const b = held('demo_b', 'nmos_demo', 'n', [tt27]);
  const bp = held('demo_b', 'pmos_demo', 'p', [tt27]);
  const cp = held('demo_c', 'pmos_demo', 'p', [tt27]);
  const from = { key: 'demo_a', label: 'demo_a' };
  const to = { key: 'demo_b', label: 'demo_b' };
  const slot = (name: string, binding: string): Slot => ({
    panelId: 'p',
    sheet: 'S',
    path: [name],
    kind: 'block',
    binding,
  });
  // A binding to one table names its device, as the bench's lookup reads it.
  const byBinding: Record<string, CharacterizedDevice> = {
    'table:pmos_demo@tt': ap,
    'family:a-p': ap,
    'family:c-p': cp,
  };
  const deviceOf = Object.assign((x: string) => byBinding[x], {}) as DeviceLookup;

  it('moves a block bound to one table with its device', () => {
    const plan = planSwitch(
      [a, ap, b, bp, cp],
      deviceOf,
      a,
      [slot('ld', 'table:pmos_demo@tt')],
      from,
      to,
      {},
      [tt27],
    );
    const row = plan.rows.find((r) => r.source === ap);
    expect(row?.slots.map(slotName)).toEqual(['ld']);
    expect(row?.pick).toBe(bp);
    expect(plan.stays).toEqual([]);
  });

  it('leaves a block bound to a device of a third process where it is', () => {
    const plan = planSwitch(
      [a, ap, b, bp, cp],
      deviceOf,
      a,
      [slot('ld', 'family:c-p')],
      from,
      to,
      {},
      [tt27],
    );
    expect(plan.stays.map((s) => [slotName(s.slot), s.on, s.warns])).toEqual([
      ['ld', 'demo_c', true],
    ]);
  });

  it('does not claim a warning for a device whose tables declare no process', () => {
    const blank = held('', 'pmos_demo', 'p', [tt27]);
    const lookup = Object.assign((x: string) => (x === 'family:blank' ? blank : undefined), {});
    const plan = planSwitch([a, b, blank], lookup, a, [slot('ld', 'family:blank')], from, to, {}, [
      tt27,
    ]);
    expect(plan.stays.map((s) => s.warns)).toEqual([false]);
  });

  it('asks about a condition the target does not name, until a pick is remembered', () => {
    const d = held('demo_d', 'nmos_demo', 'n', [typ27]);
    const toD = { key: 'demo_d', label: 'demo_d' };
    expect(asks(planSwitch([a, d], deviceOf, a, [], from, toD, {}, [tt27]))).toBe(true);
    const kept = { [conditionPickKey('corner', 'tt')]: 'typical' };
    expect(asks(planSwitch([a, d], deviceOf, a, [], from, toD, kept, [tt27]))).toBe(false);
    expect(pickText(conditionPickKey('corner', 'tt'), 'typical')).toBe('corner tt → typical');
    expect(pickText(conditionPickKey('corner', 'tt'), '')).toBe('corner tt → no match');
  });
});
