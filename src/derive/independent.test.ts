import { describe, expect, it } from 'vitest';
import { independentOf } from './index';
import { SIZING_QUANTITIES } from '../sheet';

const AXES = ['l', 'vds', 'vsb'];
const followed = (q: string, typed: string[], axes = AXES): boolean =>
  independentOf([...typed, q], axes).length === independentOf(typed, axes).length;

describe('the quantities of a transistor that follow from others', () => {
  it('counts a gm, a current and their gm/ID as two', () => {
    expect(independentOf(['gm', 'id', 'gm_id'], AXES)).toEqual(['gm', 'id']);
    expect(independentOf(['id', 'gm_id', 'gm', 'W'], AXES)).toEqual(['id', 'gm_id', 'W']);
    expect(independentOf(['W', 'id_w', 'id'], AXES)).toEqual(['W', 'id_w']);
    expect(independentOf(['gm_gds', 'gm', 'ro'], AXES)).toEqual(['gm_gds', 'gm']);
    expect(independentOf(['vstar', 'gm_id', 'av0', 'gm_gds'], AXES)).toEqual(['vstar', 'av0']);
  });

  it('knows every ratio at a fixed length, voltages and gm/ID, and no quantity that grows with W', () => {
    const typed = ['l', 'vds', 'vsb', 'gm_id'];
    for (const q of ['vgs', 'ft', 'gm_gds', 'id_w', 'vdsat', 'gamma', 'fco'])
      expect(followed(q, typed), q).toBe(true);
    for (const q of ['W', 'id', 'gm', 'cgg', 'ro']) expect(followed(q, typed), q).toBe(false);
  });

  it('fixes a transistor with five values, and with less on a table that has less axes', () => {
    const all = (typed: string[], axes?: string[]): boolean =>
      SIZING_QUANTITIES.every((q) => followed(q, typed, axes));
    expect(all(['l', 'vds', 'vsb', 'gm_id', 'id'])).toBe(true);
    expect(all(['l', 'vsb', 'gm_id', 'id', 'gm_gds'])).toBe(true);
    expect(all(['gm_id', 'id', 'gm_gds', 'ft', 'vgs'])).toBe(true);
    expect(all(['l', 'vsb', 'gm_id', 'id'])).toBe(false);
    expect(all(['l', 'gm_id', 'id'], ['l'])).toBe(true);
    // Only a quantity that grows with the width gives one.
    expect(all(['l', 'vds', 'vsb', 'gm_id', 'ft'])).toBe(false);
  });
});
