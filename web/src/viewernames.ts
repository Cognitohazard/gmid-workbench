// The names that an expression of a chart can read on one table, for the field in which the designer
// types it.
import {
  BASE_QUANTITIES,
  CONSTANTS,
  CONSTANT_LABELS,
  CONSTANT_UNITS,
  DERIVED_FORMS,
  derivedForm,
  isPassthroughKey,
  metaScalars,
  passthroughName,
  quantityAvailability,
  quantityLabel,
  quantitiesOf,
  spellUnit,
  unavailableText,
  type DeviceTable,
} from '@gmid/mostab-core';
import { quantityUnit } from './labels';
import { FUNCTIONS } from './typingwords';
import type { TypedName } from './ExpressionField.svelte';

/** A label inside a list, where only a name starts with a capital. */
export const inList = (label: string | undefined): string | undefined =>
  label && label.charAt(0).toLowerCase() + label.slice(1);

/**
 * Every name that a chart of `table` along `sweep` can read, and each quantity that it can't read,
 * with the reason. A chart holds every other axis at one value for each curve, so its expression
 * reads the sweep alone of the axes.
 */
export function viewerNames(table: DeviceTable, sweep: string): TypedName[] {
  const { grid, meta } = table;
  const axes = new Set(grid.axes.map((a) => a.name));
  const columns = quantitiesOf(grid).filter((k) => k === sweep || !axes.has(k));
  const scalars = metaScalars(meta);
  const has = (n: string): boolean => columns.includes(n) || Object.hasOwn(scalars, n);
  const quantity = (name: string): TypedName => ({
    name,
    meaning: inList(quantityLabel(name)),
    detail: quantityUnit(name),
  });

  const out = new Map<string, TypedName>();
  for (const { key } of BASE_QUANTITIES) if (has(key)) out.set(key, quantity(key));
  for (const key of DERIVED_FORMS.keys())
    if (!out.has(key) && (has(key) || derivedForm(key, has))) out.set(key, quantity(key));
  for (const key of columns.filter(isPassthroughKey)) {
    const name = passthroughName(key);
    if (!out.has(name)) out.set(name, { name, meaning: 'column of the table' });
  }
  for (const key of Object.keys({ ...CONSTANTS, ...scalars }))
    if (!out.has(key))
      out.set(key, {
        name: key,
        meaning: CONSTANT_LABELS[key],
        detail: spellUnit(CONSTANT_UNITS[key] ?? ''),
      });

  for (const a of quantityAvailability(table))
    if (!out.has(a.key)) out.set(a.key, { name: a.key, unavailable: unavailableText(a) });
  if (!out.has('gm2'))
    out.set('gm2', {
      name: 'gm2',
      unavailable: 'gm2 is not defined. The slope of gm along V_GS is dgm',
    });
  for (const name of axes)
    if (!out.has(name))
      out.set(name, { name, unavailable: `${name} has one value on each curve of a chart` });
  return [...out.values(), ...FUNCTIONS];
}
