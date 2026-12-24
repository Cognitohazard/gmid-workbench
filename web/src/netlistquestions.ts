// The two questions about the sizes of a netlist, as the comparison with a netlist and the import of one
// ask them: the unit of L and W, and what W is the width of. Each is asked once, and the answer goes to
// every model that asks.

import type { CircuitQuestion, SpiceModelFacts } from '@gmid/mostab-core';

export interface SizeQuestion {
  readonly key: 'unit' | 'width';
  readonly text: string;
  /** The models that ask it. */
  readonly models: readonly string[];
  readonly options: readonly SizeAnswer[];
}

export interface SizeAnswer {
  readonly value: string;
  readonly label: string;
  readonly facts: SpiceModelFacts;
  /** The answer in words. */
  readonly told: string;
}

const UNITS: readonly SizeAnswer[] = [
  { value: 'um', label: 'µm', facts: { unit: 1e-6 }, told: 'L and W are in µm' },
  { value: 'm', label: 'm', facts: { unit: 1 }, told: 'L and W are in m' },
];
const WIDTHS: readonly SizeAnswer[] = [
  {
    value: 'one',
    label: 'one finger',
    facts: { width: 'one-finger' },
    told: 'W is the width of one finger',
  },
  {
    value: 'all',
    label: 'all fingers',
    facts: { width: 'all-fingers' },
    told: 'W is the width of all fingers',
  },
];

/** The questions about sizes among those that a circuit leaves open. */
export function sizeQuestions(questions: readonly CircuitQuestion[]): SizeQuestion[] {
  const of = (ask: CircuitQuestion['ask']): CircuitQuestion[] =>
    questions.filter((q) => q.ask === ask);
  const [unit, width] = [of('unit'), of('width')];
  const example = unit[0]?.example;
  const asked: SizeQuestion[] = [
    {
      key: 'unit',
      text: `In what unit are L and W?${example ? ` The file writes ${example}.` : ''}`,
      models: unit.map((q) => q.model),
      options: UNITS,
    },
    {
      key: 'width',
      text: 'Is W the width of one finger or of all fingers?',
      models: width.map((q) => q.model),
      options: WIDTHS,
    },
  ];
  return asked.filter((q) => q.models.length);
}
