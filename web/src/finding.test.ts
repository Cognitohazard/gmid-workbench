import { describe, expect, it } from 'vitest';
import { lineText, type Cause, type Line, type Why } from '@gmid/mostab-core';
import { clauseOf, markOf, warningList, whyLabel, whyList } from './finding';

const text = (words: string) => ({ kind: 'text', text: words }) as const;
const name = (words: string) => ({ kind: 'name', text: words }) as const;

describe('a finding on the screen', () => {
  it('has the mark of a miss only where a proof shows it', () => {
    const cause = (kind: string, data: object): Cause => ({ kind, data }) as unknown as Cause;
    expect(markOf(cause('no-solution', { direction: { shown: true } }))[1]).toBe('✗');
    const open = (kind: string) => ({ direction: { shown: false, reason: { kind } } });
    expect(markOf(cause('no-crossing', open('not-monotonic')))[1]).toBe('?');
    expect(markOf(cause('no-crossing', open('table-error')))[1]).toBe('◐');
  });

  it('gives its hint as a part of the line', () => {
    const hint: Line = [text('Raise '), name('V(in)'), text(' or W of '), name('M1'), text('.')];
    expect(lineText(clauseOf(hint))).toBe('raise V(in) or W of M1');
    expect(lineText(clauseOf([text('Raise '), name('V(in)')]))).toBe('raise V(in)');
  });

  it('has the link of a warning on the name in its sentence', () => {
    const ref = { kind: 'requirement', path: [], name: 'gain-spec' } as const;
    const line: Line = [
      text('The left side of '),
      { ...name('gain-spec'), ref },
      text(' reads '),
      name('Av'),
      text('.'),
    ];
    const links = {
      labelOf: (part: Line[number]) => (part.ref?.kind === 'requirement' ? 'gain' : undefined),
      openItem: () => () => {},
    };
    const warning = { rule: 'sheet-check', severity: 'error', message: '' } as const;
    const said = { name: '', segments: [line], lines: [''], body: [line], bodyLines: [''] };
    const { rows } = warningList([{ warning, items: [ref], text: said }], links, []);
    expect(rows).toMatchObject([
      [{ beforeHtml: 'The left side of ', html: 'gain', restHtml: ' reads Av.' }, ''],
    ]);
  });

  it('opens a list with its sentence, its equation and its numbers', () => {
    const why: Why = {
      name: [name('V(s)')],
      words: 'no value fits',
      sentence: [text('A higher V(s) leaves less V_GS for M1.')],
      equation: ['V(s)', 'V(in) - M1.vgs'],
      rows: [{ name: [name('V(in)')], value: '300 mV' }],
      notes: [[text('Above 1 V, < M1 is outside its table.')]],
    };
    const list = whyList(why, { labelOf: () => undefined });
    expect(list).toMatchObject({
      nameHtml: 'V(s)',
      wordsHtml: 'no value fits',
      rows: [['V(in)', '', '300 mV']],
      notes: [{ html: 'Above 1 V, &lt; M1 is outside its table.' }],
    });
    expect(list.equations).toHaveLength(1);
    expect(whyLabel(why)).toBe('why: A higher V(s) leaves less V_GS for M1.');
  });
});
