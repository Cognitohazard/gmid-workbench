// The LDO of the netlist tests with its requirements and equations, and fixed numbers for them. The
// numbers are only an example for the screen: no calculation gives them.
import { sheetFile } from '@gmid/mostab-core';
import { ldoPair } from '../../../src/sheet/file/fromnetlist.fixtures';
import type { RequirementPoint, RequirementResult, ShownValue } from '../../src/filerows';

type Pair = sheetFile.Pair;

const LINES = [
  'T0 >= 45 dB',
  'PM >= 45 deg',
  'err <= 15 mV',
  'I_q <= 80 uA',
  'T0 = beta*A_ea*A_pass',
  'beta = R2/(R1 + R2)',
  'A_ea = 2*M1.gm*R_ea',
  'R_ea = M5.ro || M8.ro',
  'A_pass = MP.gm*R_out',
  'R_out = MP.ro || (R1 + R2)',
  'PM = 180 - deg(atan(f_u/p_out) + atan(f_u/p_gate) - atan(f_u/z_esr))',
  'f_u = T0*p_out',
  'p_out = 1/(2*pi*R_out*C1)',
  'p_gate = 1/(2*pi*R_ea*MP.cgg)',
  'z_esr = 1/(2*pi*R1_tb*C1)',
  'err = V(VOUT) - 1.5',
  'I_q = M0.id + M9.id + M5.id + M6.id + V(VFB)/R2',
];

/** The sheet with everything typed. */
export function finished(): Pair {
  const R1: sheetFile.EntryPath = ['elements', 0, 'value'];
  const R2: sheetFile.EntryPath = ['elements', 1, 'value'];
  const changes: ((pair: Pair) => sheetFile.Change)[] = [
    (pair) => sheetFile.typeValue(pair, R1, '120k'),
    (pair) => sheetFile.typeValue(pair, R2, '180k'),
    ...[0, 2, 4, 8, 10].map(
      (i) => (pair: Pair) => sheetFile.typeValue(pair, ['transistors', i, 'gm_id'], '12'),
    ),
    ...LINES.map(
      (line) => (pair: Pair) =>
        (/[<>]/.test(line) ? sheetFile.typeRequirement : sheetFile.typeEquation)(pair, line),
    ),
  ];
  return changes.reduce((pair, make) => {
    const change = make(pair);
    if ('refused' in change) throw new Error(change.refused);
    return change.pair;
  }, ldoPair());
}

const html = (number: string): string => number.replace(' ', '\u00a0');
const shown = (numbers: Readonly<Record<string, string>>): Record<string, ShownValue> =>
  Object.fromEntries(Object.entries(numbers).map(([name, n]) => [name, { html: html(n) }]));

export const NUMBERS: Readonly<Record<string, ShownValue>> = shown({
  T0: '339 V/V',
  beta: '0.6',
  A_ea: '82.26 V/V',
  R_ea: '316.7 kΩ',
  A_pass: '6.87 V/V',
  R_out: '68.66 Ω',
  PM: '57.47 °',
  f_u: '167.2 kHz',
  p_out: '493.2 Hz',
  p_gate: '211.4 kHz',
  z_esr: '1.693 MHz',
  err: '3.125 mV',
  I_q: '60.84 µA',
  'V(VOUT)': '1.503 V',
  'M8.ro': '566.8 kΩ',
  'M8.gds': '1.764 µS',
  'M8.gm': '169.6 µS',
  'M8.gm_id': '9.97 S/A',
  'M8.id': '17.01 µA',
  'M8.cgg': '5.694 fF',
});

const point = (value: string, margin: string, isMet = true): RequirementPoint => ({
  valueHtml: html(value),
  marginHtml: html(margin),
  status: isMet ? 'pass' : 'fail',
});
export const RESULTS: Readonly<Record<string, RequirementResult>> = {
  T0: {
    atDesign: point('50.61 dB', '+91 %'),
    worst: { ...point('36.72 dB', '−61 %', false), whereHtml: 'supply 1.62 V, load current 10 mA' },
    withoutHtml: [],
  },
  PM: { atDesign: point('57.47 °', '+28 %'), withoutHtml: [] },
  err: {
    atDesign: point('3.125 mV', '+79 %'),
    worst: { ...point('10.35 mV', '+31 %'), whereHtml: 'load current 100 µA' },
    withoutHtml: [],
  },
  I_q: {
    atDesign: point('60.84 µA', '+24 %'),
    withoutHtml: ['supply 1.62 V', 'supply 1.98 V', 'load current 100 µA'],
  },
  headroom: {
    atDesign: { ...point('3.859 mV', '−46 mV', false), partHtml: 'M9' },
    withoutHtml: [],
  },
};
