// The values that differ after a conversion: each one that the earlier sheet stated against its circuit.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import { runSheet } from '../index';
import { table } from '../library.fixtures';
import { earlierStage } from './earlier.fixtures';
import { blocksOf, movedValues } from './moved';
import { wholeOlder } from './convert/older.fixtures';
import { openSheet } from './open';
import { readSheet } from './read';

function converted(source: unknown, library = new Map<string, unknown>(), pmos = table) {
  const { pair, report } = openSheet(source, library);
  const { sheet, design } = pair!;
  const devices = Object.assign((id: string) => (id === 'p' ? pmos : undefined), {
    byPolarity: (polarity: 'n' | 'p') => (polarity === 'p' ? ['p'] : []),
  });
  const result = runSheet(readSheet(sheet, design).lines!, table, devices);
  return { sheet, report, moved: movedValues(sheet, report!, result), result };
}

describe('the values that differ after a conversion', () => {
  it('are those that the earlier sheet stated against its circuit', () => {
    const { moved, result } = converted(earlierStage('0.5'));
    expect(moved).toEqual([{ what: 'M1.vds', earlier: 0.5, converted: result.values.V_out }]);
  });

  it('are none where the sheet states what the circuit gives, up to a tenth of a percent', () => {
    for (const same of ['V_out', '0.9', '0.9*(1 + 0.0009)'])
      expect(converted(earlierStage(same)).moved).toEqual([]);
    expect(converted(earlierStage('0.9*(1 + 0.0011)')).moved).toHaveLength(1);
  });

  it('compare a voltage of a p-channel transistor without the sign that its table gives', () => {
    const path = 'stages/cs-amp-current-source-load';
    const pmos = signedMirrorDemo(table);
    const ofLoad = (vds: string) => {
      const older = wholeOlder(path);
      older.blocks!.find((b) => b.name === 'load')!.params!.vds_ld = vds;
      const { sheet, moved } = converted(older, new Map(), pmos);
      expect(sheet.transistors!.map((t) => t.type)).toEqual(['n', 'p']);
      return moved;
    };
    expect(ofLoad('load_sign*(VDD - V_out)')).toEqual([]);
    expect(ofLoad('load_sign*0.5')).toEqual([{ what: 'load.vds', earlier: -0.5, converted: -0.9 }]);
  });

  it('name the sheet of a block, once for all blocks that use it', () => {
    const block = (name: string) => ({
      name,
      ref: 'stage',
      ports: { in: `in_${name}`, 'net-1': name, vdd: 'vdd' },
    });
    const around = {
      formatVersion: 2,
      title: 'two stages',
      params: [],
      equations: [],
      checks: [],
      ports: ['in_a', 'in_b', 'a', 'b', 'vdd'],
      levels: { a: '0.9', b: '0.9', vdd: '1.8' },
      blocks: [block('a'), block('b')],
    };
    const { sheet, moved } = converted(around, new Map([['stage', earlierStage('0.5')]]));
    expect(moved).toEqual([{ sheet: 'stage', what: 'M1.vds', earlier: 0.5, converted: 0.9 }]);
    expect(blocksOf(sheet, 'stage')).toEqual([['a'], ['b']]);
    expect(blocksOf(sheet, 'other')).toEqual([]);
  });
});
