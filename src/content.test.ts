import { describe, expect, it } from 'vitest';
import { contentText, textHash } from './content';

describe('textHash', () => {
  // The published test vectors of the 64-bit FNV-1a hash.
  it.each([
    ['', 'cbf29ce484222325'],
    ['a', 'af63dc4c8601ec8c'],
    ['foobar', '85944171f73967e8'],
  ])('gives the FNV-1a hash of "%s"', (text, hash) => {
    expect(textHash(text)).toBe(hash);
  });
});

describe('contentText', () => {
  it('is the same for every order of the keys, and not for every order of a list', () => {
    expect(contentText({ b: [1, 'x'], a: undefined, c: null })).toBe('{"b":[1,"x"],"c":null}');
    expect(contentText({ c: null, b: [1, 'x'] })).toBe('{"b":[1,"x"],"c":null}');
    expect(contentText(['x', 1])).not.toBe(contentText([1, 'x']));
  });
});
