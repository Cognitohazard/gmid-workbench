// The sheets that an earlier version of the app stored: each is listed, and each can be deleted alone.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLIER_LAYOUTS, EARLIER_LIBRARIES, earlierSheets } from './earliersheets';

const slots = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => slots.get(key) ?? null,
  setItem: (key: string, text: string) => slots.set(key, text),
  removeItem: (key: string) => slots.delete(key),
});
beforeEach(() => slots.clear());

const put = (key: string, value: unknown): void => void slots.set(key, JSON.stringify(value));
const get = (key: string): unknown => JSON.parse(slots.get(key) ?? 'null');
const panel = (title: string) => ({ id: title, render: 'sheet', sheet: { title } });
const listed = (): string[] =>
  earlierSheets().map(({ title, wasOpen }) => (wasOpen ? `open ${title}` : title));

describe('the sheets of an earlier version', () => {
  it('are those of My library and those that were open', () => {
    expect(listed()).toEqual([]);
    put(EARLIER_LIBRARIES[0], [
      { name: 'ota', doc: { title: '5T OTA' } },
      { name: 'b', doc: 5 },
    ]);
    put(EARLIER_LAYOUTS[0], { tabs: [], sheets: [panel('LDO'), { id: 'x', render: 'chart' }] });
    expect(listed()).toEqual(['5T OTA', 'b', 'open LDO']);
    expect(earlierSheets()[1].stored).toBe(5);
  });

  it('come from the newest slot that has something, and from the tabs of the oldest layouts', () => {
    put(EARLIER_LIBRARIES[1], { title: 'older' });
    put(EARLIER_LAYOUTS[1], { tabs: [{ panels: [panel('in a tab')] }] });
    expect(listed()).toEqual(['older', 'open in a tab']);
    put(EARLIER_LIBRARIES[0], [{ name: 'newer', doc: {} }]);
    put(EARLIER_LAYOUTS[0], { tabs: [], sheets: [] });
    expect(listed()).toEqual(['newer']);
  });

  it('can be deleted one by one, and the rest of the slot stays', () => {
    const chart = { id: 'c', render: 'chart' };
    put(EARLIER_LIBRARIES[0], [
      { name: 'a', doc: {} },
      { name: 'b', doc: {} },
    ]);
    put(EARLIER_LAYOUTS[0], { tabs: [{ panels: [chart, panel('c')] }], sheets: [panel('d')] });
    earlierSheets()[0].remove();
    expect(listed()).toEqual(['b', 'open d', 'open c']);
    earlierSheets()[0].remove();
    expect(slots.has(EARLIER_LIBRARIES[0])).toBe(false);
    earlierSheets()[1].remove();
    earlierSheets()[0].remove();
    expect(listed()).toEqual([]);
    expect(get(EARLIER_LAYOUTS[0])).toEqual({ tabs: [{ panels: [chart] }], sheets: [] });
  });

  it('are not listed where the slot has something else', () => {
    for (const other of [null, 5, 'x']) {
      for (const key of [...EARLIER_LAYOUTS]) put(key, other);
      expect(listed()).toEqual([]);
    }
    put(EARLIER_LIBRARIES[0], 'x');
    expect(listed()).toEqual(['Sheet without a name']);
  });
});
