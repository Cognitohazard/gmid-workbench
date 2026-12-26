// What a design holds at each address: a number, a limit, a table, or what holds for a part. Each function
// that changes something gives a new design.
//
// A design can write an entry short, as a number alone, or as an object. Here it is always read as an object,
// and an entry with one key is written short again.
//
// Pure; zero DOM.

import { FINGER } from '../lines';
import { PATH_SEP, isObject } from '../types';
import { isLimit, limitOf } from './address';
import { keysOf, stated } from './entries';
import {
  FIND,
  isByAddress,
  type ByAddress,
  type DesignRequirement,
  type DesignValue,
  type FileDesign,
  type FileHeadroom,
  type FileRange,
  type FileSimplification,
} from './form';

// ---------------------------------------------------------------------------------------------
// The short and the long form
// ---------------------------------------------------------------------------------------------

/** An entry with one key as that key alone, where a design can write it so. */
export const short = (held: object, ...keys: readonly string[]): unknown => {
  const [key, ...others] = Object.keys(held);
  return !others.length && keys.includes(key) ? (held as Record<string, unknown>)[key] : held;
};

export const asValue = (held: number | string | DesignValue | undefined): DesignValue =>
  isObject(held) ? held : held === undefined ? {} : { value: held as DesignValue['value'] };

export const asRequirement = (
  held: number | string | DesignRequirement | undefined,
): DesignRequirement =>
  isObject(held)
    ? held
    : typeof held === 'number'
      ? { limit: held }
      : held === undefined
        ? {}
        : { kind: held as DesignRequirement['kind'] };

/** What holds for the parts, by their addresses. An empty address is the whole design. */
export const asByAddress = <T>(held: ByAddress<T> | undefined): Record<string, T> =>
  held === undefined ? {} : isByAddress(held) ? held : { '': held };

/** A value as the calculation reads it from its sheet and its design. */
export interface Joined {
  /** A number, `find`, or what the sheet has there. Absent where nothing gives the value. */
  readonly value?: string | number;
  readonly range?: FileRange<string | number>;
  readonly operatingRange?: FileRange<string | number>;
}

/** What a value of a sheet is with what its design holds for it. What the sheet says itself goes first. It can
 *  give one end of an operating range and leave the other one to the design. */
export function joined(own: Joined, held: DesignValue): Joined {
  const ends = { ...held.operatingRange, ...own.operatingRange };
  return {
    value: own.value ?? held.value,
    range: own.range ?? held.range,
    operatingRange: keysOf(ends).length ? ends : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// One entry
// ---------------------------------------------------------------------------------------------

/** The object without the entries that hold nothing, or undefined where none is left. */
const orNone = (held: object): object | undefined => {
  const left = stated(Object.entries(held));
  return keysOf(left).length ? left : undefined;
};

/** The design with another entry in one of its keys, or without the entry. */
const withIn = (
  design: FileDesign,
  key: 'values' | 'requirements' | 'tables' | 'headroom' | 'simplifications',
  address: string,
  held: unknown,
): FileDesign => {
  const all =
    key === 'headroom' || key === 'simplifications'
      ? asByAddress<unknown>(design[key] as ByAddress<unknown>)
      : design[key];
  const next = orNone({ ...all, [address]: held });
  const isPart = key === 'headroom' || key === 'simplifications';
  const { [key]: _, ...others } = design;
  return (next ? { ...others, [key]: isPart ? short(next, '') : next } : others) as FileDesign;
};

/** What a design holds for the number at an address. */
export function heldAt(design: FileDesign, address: string): DesignValue {
  if (address === FINGER) return stated([['value', design.Wf]]);
  if (!isLimit(address)) return asValue(ownIn(design.values, address));
  return stated([['value', requirementAt(design, idOf(address)).limit]]);
}

/** The design with something else for the number at an address. Without a key, it holds nothing there. A
 *  limit and the finger width of the sheet are a number alone. The mark that keeps a number (`held`) waits for
 *  the next number in an empty value, and it goes where the tool finds the value. */
export function withHeld(design: FileDesign, address: string, held: DesignValue): FileDesign {
  if (address === FINGER) {
    const { Wf: _, ...others } = design;
    return held.value === undefined ? others : { ...others, Wf: held.value };
  }
  if (isLimit(address))
    return withRequirement(design, idOf(address), { limit: held.value as number | undefined });
  const next = orNone(held.value === FIND ? { ...held, held: undefined } : held);
  return withIn(design, 'values', address, next && short(next, 'value'));
}

/** What a design says of the requirement with an id. */
export const requirementAt = (design: FileDesign, id: string): DesignRequirement =>
  asRequirement(ownIn(design.requirements, id));

/** The design with other keys for a requirement. */
export function withRequirement(
  design: FileDesign,
  id: string,
  over: DesignRequirement,
): FileDesign {
  const next = orNone({ ...requirementAt(design, id), ...over });
  return withIn(design, 'requirements', id, next && short(next, 'limit', 'kind'));
}

/** The design with another table for a transistor. */
export const withTable = (
  design: FileDesign,
  address: string,
  table: string | undefined,
): FileDesign => withIn(design, 'tables', address, table);

/** What holds for a part, or for the whole design at an empty address. */
export interface OfPart {
  readonly headroom: FileHeadroom;
  readonly simplifications: FileSimplification[];
}

/** The design with another headroom or other simplifications for a part. */
export const withOfPart = <K extends keyof OfPart>(
  design: FileDesign,
  key: K,
  address: string,
  held: OfPart[K] | undefined,
): FileDesign => withIn(design, key, address, held);

const ownIn = <T>(held: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  held && Object.hasOwn(held, key) ? held[key] : undefined;

const idOf = (limit: string): string => limit.slice(0, limit.length - limitOf('').length);

// ---------------------------------------------------------------------------------------------
// Every entry
// ---------------------------------------------------------------------------------------------

/**
 * The design with other addresses. `to` gives the new one, or undefined for something that is no longer in
 * the sheet. It also gets the one of the limit of each requirement that the design has an entry for. With
 * `isPart`, the address is that of a part that has a table, a headroom or a simplification, because a value
 * can have the same name.
 */
export function readdressed(
  design: FileDesign,
  to: (address: string, isPart: boolean) => string | undefined,
): FileDesign {
  const ofValue = (address: string): string | undefined => to(address, false);
  const ofPart = (address: string): string | undefined => (address === '' ? '' : to(address, true));
  const moved = <T>(
    held: Readonly<Record<string, T>> | undefined,
    by: (address: string) => string | undefined = ofValue,
  ): Record<string, T> | undefined =>
    held &&
    (orNone(
      Object.fromEntries(
        Object.entries(held).flatMap(([address, x]) => {
          const next = by(address);
          return next === undefined ? [] : [[next, x]];
        }),
      ),
    ) as Record<string, T> | undefined);
  const ofParts = <T>(held: ByAddress<T> | undefined): unknown => {
    const next = moved(asByAddress(held), ofPart);
    return next && short(next, '');
  };
  const { goal, found, metadata } = design;
  const ends = isObject(goal)
    ? Object.entries(goal).map(([end, of]) => [end, ofValue(String(of))])
    : [];
  const sweeps = isObject(metadata?.sweeps) ? { sweeps: moved(metadata.sweeps) } : {};
  return stated(
    Object.entries({
      ...design,
      values: moved(design.values),
      requirements: moved(design.requirements, (id) => {
        const limit = ofValue(limitOf(id));
        return limit === undefined ? undefined : idOf(limit);
      }),
      tables: moved(design.tables, ofPart),
      headroom: ofParts(design.headroom),
      simplifications: ofParts(design.simplifications),
      goal: isObject(goal)
        ? ends.some(([, of]) => of === undefined)
          ? undefined
          : Object.fromEntries(ends)
        : goal,
      found: found && { ...found, values: moved(found.values) ?? {} },
      metadata: metadata && orNone({ ...metadata, ...sweeps }),
    }),
  ) as unknown as FileDesign;
}

/** Whether an address is that of the part `part`, or of something in it. With `isPart`, the address is one of
 *  a part, and else of a value. */
export const isOfPart = (address: string, part: string, isPart: boolean): boolean =>
  (isPart && address === part) || address.startsWith(part + PATH_SEP);
