// Where a box of the top layer stands beside what it explains.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeUnder } from './popover';

/** The place of a box with this height for a number of 20 px that starts 100 px from the left. */
function placed(height: number, top: number, left?: number) {
  const style: Partial<CSSStyleDeclaration> = {};
  const box = { offsetWidth: 200, offsetHeight: height, clientHeight: height - 2, style };
  const rect = { left: 100, top, bottom: top + 20 };
  placeUnder(
    { ...box, scrollHeight: height - 2 } as unknown as HTMLElement,
    { getBoundingClientRect: () => rect } as unknown as Element,
    left,
  );
  return style;
}

describe('the place of a box', () => {
  beforeEach(() => void vi.stubGlobal('window', { innerWidth: 400, innerHeight: 600 }));
  afterEach(() => void vi.unstubAllGlobals());

  it('is under the number, or above it where the room below is too small', () => {
    expect(placed(300, 100)).toEqual({ left: '100px', top: '124px', maxHeight: '' });
    expect(placed(300, 400)).toEqual({ left: '100px', top: '96px', maxHeight: '' });
  });

  it('is the larger room where none holds it, and the box scrolls', () => {
    expect(placed(500, 200)).toEqual({ left: '100px', top: '224px', maxHeight: '372px' });
    expect(placed(500, 400)).toEqual({ left: '100px', top: '4px', maxHeight: '392px' });
  });

  it('stays inside the window', () => {
    expect(placed(300, 100, 380).left).toBe('196px');
    expect(placed(300, 100, -20).left).toBe('4px');
  });
});
