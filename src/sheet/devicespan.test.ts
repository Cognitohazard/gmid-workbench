import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { placingCurve } from './devicespan';

describe('placingCurve', () => {
  const table = generateDemoDevice();
  const of = (...stated: string[]) => {
    const at = placingCurve(table, stated);
    return at && [at.quantity, at.curve, at.beside];
  };

  it('takes the width out of a quantity that grows with it', () => {
    expect(of('gds', 'id')).toEqual(['gds', 'gds/id', 'id']);
    expect(of('id', 'gm')).toEqual(['gm', 'gm/id', 'id']);
  });

  it('is the curve of the one quantity that the width does not change', () => {
    expect(of('gm_id')).toEqual(['gm_id', 'gm/id', undefined]);
    expect(of('ft', 'id')).toEqual(['ft', 'gm/cgg', undefined]);
  });

  it('is none where a column of the table places the transistor', () => {
    expect(of('id', 'W')).toBeUndefined();
    expect(of('vgs')).toBeUndefined();
  });
});
