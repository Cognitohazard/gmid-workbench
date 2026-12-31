// What the side `This topology` of a sheet shows: the choices with their ranges, what stops the question, and
// the reason of the verdict in words.
//
// It is data, so a test reads it without a browser. A text whose name ends in `Html` is safe for {@html}.

import { formatDisplay, isInRange, sheetFile, shortList, verdictClause } from '@gmid/mostab-core';
import type { SheetSide } from './dashboard';
import { Fields, idOf, type FieldView, type Message, type Item } from './filefields';
import { openEntries, type CountedFile, type FileRows, type OpenEntries } from './filerows';
import { escapeHtml, qLabel } from './labels';
import { areaText } from './mapwords';
import type { ShownVerdict } from './verdict';
import { limitNames, voltagesOf } from './outsidevoltages';
import type { RequirementRow } from './requirementrows';
import { andWords } from './words';

export interface ChoiceRow {
  readonly choice: sheetFile.Choice;
  readonly nameHtml: string;
  /** What the author of the sheet calls it. */
  readonly label?: string;
  /** The unit beside its fields. A gm/ID has none, as in the Design tab. */
  readonly unit: string;
  /** What ends its values below and above where its range has no end. Absent where only the range does. */
  readonly endedBy?: readonly [low: string, high: string];
  /** What is wrong with its range, for its two ends. */
  readonly fault?: Message;
  /** The field of its number. It is the one that `This design` has. */
  readonly value: FieldView;
  /** The fields of the two ends of its range. */
  readonly min: FieldView;
  readonly max: FieldView;
}

/** The choices of a sheet, each with its fields: those of the transistors in the order of their rows, the length
 *  before the gm/ID, and then the others. */
export function choiceRowsOf(counted: CountedFile): ChoiceRow[] {
  const { pair, lines, count } = counted;
  const fields = new Fields(pair);
  const labels = new Map(lines.params.map(({ name, label }) => [name, label]));
  const order = [...lines.transistors, ...lines.blocks].map(({ name }) => name);
  const placeOf = ({ of }: sheetFile.Choice): number => {
    if (!of) return 2 * order.length;
    const first = Math.min(...of.transistors.map((name) => order.indexOf(name.split('.')[0])));
    return 2 * first + (of.quantity === 'L' ? 0 : 1);
  };
  // A wrong operating range has its message at its own field.
  const faults = new Map(
    sheetFile
      .rangeFaults(pair)
      .flatMap(({ path, message }) =>
        path.at(-2) === 'range'
          ? [[idOf(path.slice(0, -2)), { html: escapeHtml(message), fixes: [] }]]
          : [],
      ),
  );
  const choices = sheetFile.choicesOf(pair, lines, count);
  const supplies = limitNames(
    counted,
    voltagesOf(counted, () => undefined),
  ) ?? ['supply', 'supply'];
  return choices
    .sort((a, b) => placeOf(a) - placeOf(b))
    .map((choice): ChoiceRow => {
      const { address, name, path, of, noEnd, isEndless } = choice;
      const nameHtml = of
        ? `${qLabel(of.quantity)} of ${of.transistors.map(escapeHtml).join(', ')}`
        : qLabel(address);
      const entry = path[0] === 'params' ? path.slice(0, 2) : path;
      const end = (key: 'min' | 'max', word: string): FieldView => ({
        ...fields.add([...entry, 'range', key], `${word} ${nameHtml}`),
        isLeft: noEnd.includes(key),
      });
      const value = {
        ...fields.add(path, nameHtml),
        isLeft: choice.isHeld && choice.value === undefined,
      };
      return {
        choice,
        nameHtml,
        label: labels.get(name),
        unit: of?.quantity === 'gm_id' ? '' : value.unit,
        ...(isEndless ? {} : { endedBy: value.units.unit === 'V' ? supplies : ['table', 'table'] }),
        fault: faults.get(idOf(entry)),
        value,
        min: end('min', 'Lowest'),
        max: end('max', 'Highest'),
      };
    });
}

/** The requirements that the question about the topology asks for: each critical one. An advisory one is no part
 *  of it, and neither is a relation that the sheet states with an expression, because no design gives it up. */
export const targetsOf = ({ requirements }: FileRows): RequirementRow[] =>
  requirements.filter(({ kind, field }) =>
    kind ? kind.isCritical : field.state === 'empty' || field.number !== undefined,
  );

/** The ranges that lack an end, each with its first empty field. */
export const withoutEnd = (choices: readonly ChoiceRow[]): Item[] =>
  choices.flatMap(({ nameHtml, min, max }) => {
    const empty = [min, max].find((view) => view.isLeft);
    return empty ? [{ nameHtml, to: empty.id }] : [];
  });

/** The names of the choices. */
export const choiceNames = (choices: readonly ChoiceRow[]): ReadonlySet<string> =>
  new Set(choices.map(({ choice }) => choice.name));

/** The number of each choice in a design, by its name. `values` has those that the tool found. */
export const numbersOf = (
  choices: readonly ChoiceRow[],
  values: Readonly<Record<string, number>> = {},
): ReadonlyMap<string, number> =>
  new Map(
    choices.map(({ choice: { name, value } }) => [
      name,
      typeof value === 'number' ? value : values[name],
    ]),
  );

/** Whether a design with these numbers is one that the question asks for: each number is in the range of its
 *  choice, and a choice that is held has the same number. */
export const isAskedFor = (
  numbers: ReadonlyMap<string, number>,
  choices: readonly ChoiceRow[],
): boolean =>
  choices.every(({ choice: { name, value, range, isHeld } }) => {
    const number = numbers.get(name);
    if (number === undefined) return false;
    return isHeld ? number === value : isInRange(number, range);
  });

/** What is still open in a sheet, as the question about the topology sees it. */
export interface StillOpen {
  /** What stops the question: a mistake, or a supply, a load or a target without a number. */
  readonly stops?: OpenEntries;
  /** How many choices have no number and nothing that sets them. */
  readonly choices: number;
}

/** What is to correct in a sheet. A range that is wrong has its fields here, so its name is that of its row and
 *  leads to them, in place of the row in `This design`. */
function toCorrect(rows: FileRows, choices: readonly ChoiceRow[]): Item[] {
  const wrong = choices.filter(({ fault }) => fault);
  const isSaidHere = ({ to }: Item): boolean =>
    !!rows.messages.get(to)?.isOfRange &&
    wrong.some(({ min, choice: { path } }) => [min.id, idOf(path.slice(0, 2))].includes(to));
  return [
    ...rows.toCorrect.filter((item) => !isSaidHere(item)),
    ...wrong.map(({ choice, nameHtml, value, min }) => ({
      nameHtml,
      to: (choice.isHeld ? value : min).id,
    })),
  ];
}

/** What is still open in a sheet. A choice without a number doesn't stop the question, unless it is held: the
 *  question keeps its number, so it has to have one. */
export function stillOpen(rows: FileRows, choices: readonly ChoiceRow[]): StillOpen {
  const entries = openEntries({ ...rows, toCorrect: toCorrect(rows, choices) });
  if (!entries) return { choices: 0 };
  if (entries.kind === 'choice open') return { choices: rows.choices.count };
  const rowOf = ({ to }: Item): ChoiceRow | undefined =>
    choices.find(({ choice: { address }, value, min, max }) =>
      [rows.fieldFor(address) ?? value, min, max].some(({ id }) => id === to),
    );
  const items = entries.items.flatMap((item): Item[] => {
    const row = entries.kind === 'to correct' ? undefined : rowOf(item);
    if (!row) return [item];
    return row.choice.isHeld ? [{ nameHtml: row.nameHtml, to: row.value.id }] : [];
  });
  return {
    ...(items.length ? { stops: { items, kind: entries.kind } } : {}),
    choices: entries.items.length - items.length,
  };
}

/** The side that a sheet opens on. With only choices open, the question is what the topology can do. A sheet
 *  without a target doesn't ask it yet, and its requirements are written on the side of the design. */
export const sideOf = ({ stops, choices }: StillOpen, hasTarget: boolean): SheetSide =>
  !stops && choices && hasTarget ? 'topology' : 'design';

/** A design that met every target of the present question. */
export interface EarlierDesign {
  /** The numbers of its choices (numbersOf). */
  readonly numbers: ReadonlyMap<string, number>;
  /** What it takes from its supplies, and the gate area of its transistors. */
  readonly current?: number;
  readonly area?: number;
}

/** What the reason of a verdict comes from. */
export interface TriedNow {
  /** The verdict of the open design. */
  readonly design: ShownVerdict;
  /** The critical requirements that it misses, and the choices that lie outside their ranges. */
  readonly missedHtml: readonly string[];
  readonly outsideHtml: readonly string[];
  /** How many choices are open, so that there is no design. */
  readonly open: number;
  /** Whether the sheet has a critical requirement. */
  readonly hasTarget: boolean;
  readonly earlier?: Pick<EarlierDesign, 'current' | 'area'>;
}

const listed = (names: readonly string[]): string => {
  const { shown, more } = shortList(names);
  return andWords([...shown, ...(more ? [`${more} more`] : [])]);
};

/** Why a topology has its verdict, as the line under the tabs says it after the verdict. */
export function topologyReason({
  design,
  missedHtml,
  outsideHtml,
  open,
  hasTarget,
  earlier,
}: TriedNow): string {
  const outside = `${listed(outsideHtml)} ${outsideHtml.length > 1 ? 'are outside their ranges' : 'is outside its range'}`;
  const isMet = hasTarget ? 'this design meets every target' : 'the sheet has no target';
  if (design === 'compliant' && !outsideHtml.length) return isMet;
  if (earlier && !hasTarget) return isMet;
  if (earlier) {
    const { current, area } = earlier;
    const sizes = [
      ...(current === undefined ? [] : [formatDisplay(current, 'A', undefined)]),
      ...(area === undefined ? [] : [areaText(area)]),
    ];
    return `an earlier design ${sizes.length ? `with ${andWords(sizes.map(escapeHtml))} ` : ''}meets every target`;
  }
  if (open)
    return `${open} ${open > 1 ? 'choices are' : 'choice is'} open, and no values were tried`;
  // Without a verdict of the design, there is nothing to say yet.
  if (design === 'calculating' || design === 'not-calculated') return '';
  if (design === 'compliant') return `${isMet}, but ${outside}`;
  const { verb, word } = verdictClause(design);
  const misses = missedHtml.length ? `misses ${listed(missedHtml)}` : undefined;
  if (design === 'borderline') {
    const near = misses ? `${misses} by less than the table error` : `${verb} ${word}`;
    return `this design ${near}${outsideHtml.length ? `, and ${outside}` : ''}`;
  }
  const what = (design === 'non-compliant' && misses) || `${verb} ${word}`;
  return `this design ${what}, and other values were not tried`;
}
