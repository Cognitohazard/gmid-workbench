// The names that a line of a sheet file can read, for the list under the line: each with its meaning and
// its value in the design.
import {
  CONSTANT_LABELS,
  CONSTANT_UNITS,
  nodeOfCapacitance,
  quantityLabel,
  sheetFile,
  spellUnit,
} from '@gmid/mostab-core';
import { valueText } from './eng';
import type { TypedName } from './ExpressionField.svelte';
import { ELEMENT_WORDS, nodeName, type ShownValue } from './filerows';
import { escapeHtml, qLabel } from './labels';
import { FUNCTIONS } from './typingwords';
import { inList } from './viewernames';

const { at, entryOf, fieldAt, listOf, unitsIn } = sheetFile;

/** The value of a name in the design, or what it waits for. Undefined where it is not calculated. */
export type ValueFor = (name: string) => ShownValue | undefined;

/** The number of a name in the design, as text with its unit. Undefined where it has none. */
export type NumberFor = (name: string) => string | undefined;

/** What a value or an equation is: its label, its expression or the kind of its component. */
function meaningOfValue(file: sheetFile.FileSheet, name: string): string {
  const entry = at(file, entryOf(file, 'value', name) ?? []) as {
    label?: string;
    expr?: string;
  };
  // A component without a name for its value is read by its own name.
  const element = listOf(file, 'elements').find(
    (e) => e.name === name || at(e, ['value']) === name,
  );
  const kind = ELEMENT_WORDS.find(([key]) => key === element?.kind)?.[1];
  return entry.label ?? entry.expr ?? kind ?? 'value';
}

const headroomHtml = (of: string): string =>
  `${qLabel('vds')} − ${qLabel('vdsat')} of ${escapeHtml(of)}`;

/** Every name that a line of this kind can read, with the functions at the end. */
export function sheetNames(
  file: sheetFile.FileSheet,
  reader: sheetFile.LineReader,
  kind: sheetFile.LineKind,
  numberFor: NumberFor,
): TypedName[] {
  /** The number that a designer typed for a value, which needs no calculation. */
  const typedNumber = (name: string): string | undefined => {
    const definition = entryOf(file, 'value', name);
    const path = [...(definition ?? entryOf(file, 'part', name) ?? []), 'value'];
    const value = at(file, path);
    const { unit, displayUnit } = definition
      ? unitsIn(at(file, definition))
      : (fieldAt(file, path) ?? {});
    return typeof value === 'number' ? valueText(value, unit, displayUnit) : undefined;
  };
  const names = reader.names(kind).map(({ name, of }): TypedName => {
    if (of === 'constant')
      return {
        name,
        meaning: CONSTANT_LABELS[name],
        detail: spellUnit(CONSTANT_UNITS[name] ?? ''),
      };
    const detail = numberFor(name) ?? typedNumber(name);
    const shown = { name, detail, isOpen: detail === undefined };
    if (of === 'value') return { ...shown, meaning: meaningOfValue(file, name) };
    if (of === 'node')
      return { ...shown, meaning: `voltage of ${nodeName(sheetFile.nodeOfVoltage(name)!)}` };
    if (of === 'capacitance')
      return { ...shown, meaning: `capacitance of ${nodeName(nodeOfCapacitance(name)!)}` };
    const [part, quantity] = [
      name.slice(0, Math.max(0, name.lastIndexOf('.'))),
      name.slice(name.lastIndexOf('.') + 1),
    ];
    return quantity === 'headroom' && kind === 'requirement'
      ? { ...shown, meaningHtml: headroomHtml(part || 'every transistor in saturation') }
      : {
          ...shown,
          // A design writes the width that it finds as `W`.
          meaning: inList(quantityLabel(quantity === 'W' ? 'w' : quantity)),
          meaningHtml: qLabel(quantity),
        };
  });
  return [...names, ...FUNCTIONS];
}
