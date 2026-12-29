// A sheet with the numbers of a design in it, as the calculation reads the two. Each number that has no name
// in the sheet becomes a value of its own, under the name of its address (nameAt), because a value can be
// found, swept and followed. A number for something in a block becomes a value of the top sheet, which every
// sheet on the way passes down.
//
// Only the lines are made from this form (read.ts). Nothing takes it apart again.
//
// Pure; zero DOM.

import { FINGERS } from '../../namespace';
import { FINGER } from '../lines';
import { BIAS_AXES, PATH_SEP, addressOf, isObject, nameAt } from '../types';
import {
  blockIn,
  checksInOrder,
  hasNodes,
  inSheetOrder,
  isLimit,
  limitOf,
  partsInOrder,
  placedRefusal,
  targetIn,
  wordsOf,
} from './address';
import { keyOf, type Checked, type Entry, type Place } from './check';
import { at, entryOf, nodesOf, readsOf } from './entries';
import { fieldAt, unitsIn } from './fields';
import {
  BOTH_WAYS,
  FIND,
  QUANTITIES,
  type DesignValue,
  type Expression,
  type FileBlock,
  type FileCheck,
  type FileDesign,
  type FileParam,
  type FileSheet,
  type FileSized,
} from './form';
import { asByAddress, asRequirement, asValue, joined } from './held';
import { inParent } from './inparent';
import { nodeVoltage, withVoltages } from './names';
import type { EntryPath } from './text';
import { quantityField, sheetFinger, type Field, type Refused } from './typed';

/** A sheet with the numbers of its design in it. */
export interface Joined {
  /** The sheet as the sheet around it sees it, where it is that of a block. */
  readonly sheet: FileSheet;
  /** The sheet as it is written, as far as it is right. */
  readonly whole: FileSheet;
  /** The sheet of each block that has one in the file, by the name of the block. Each block has a copy of its
   *  own, so a number for one block is never one for another. */
  readonly blocks: ReadonlyMap<string, Joined>;
}

/** A sheet while the numbers are put into it. Its entries are copies, so they can change. */
interface Level extends Joined {
  readonly sheet: FileSheet & Required<Pick<FileSheet, Held>>;
  readonly blocks: ReadonlyMap<string, Level>;
}
type Held =
  | 'params'
  | 'transistors'
  | 'elements'
  | 'blocks'
  | 'equations'
  | 'checks'
  | 'imposed'
  | 'required';

/** What gives a value: the design at `path`, for something that is `prefix` further in than the top sheet. */
interface Asked {
  readonly path: EntryPath;
  readonly prefix: string;
  readonly toFind: boolean;
  /** Whether it gives a range and no value. */
  readonly hasRangeAlone?: boolean;
}

/** An entry whose block has no sheet in the file. The reader says so for the block. */
const TOLD: Refused = { refused: '' };

/** The quantities that always stand on the line of a transistor. Any other one is what the design must reach
 *  where the line has a statement that sizes the transistor already. */
const ON_LINE: ReadonlySet<string> = new Set([
  'L',
  FINGER,
  'W',
  FINGERS,
  'gm_id',
  'id',
  ...BIAS_AXES,
]);

/** The statements of a line that can size its transistor. */
const SIZING = QUANTITIES.filter((q) => q !== 'L' && !BIAS_AXES.includes(q));

/** Whether the line of a transistor sizes it without another statement. In a circuit, its current can follow
 *  from a node. */
function isSized(t: FileSized): boolean {
  const stated = SIZING.filter((q) => t[q] !== undefined);
  return hasNodes(t) ? stated.some((q) => q !== 'id') : stated.length > 1;
}

/** Whether what a line states is the number zero, or a value of the sheet that is. */
const isZero = ({ params }: FileSheet, stated: unknown): boolean =>
  stated === 0 || params?.find((p) => p.name === stated)?.value === 0;

/** A refusal in the names of the sheet of a block, with the block that `prefix` leads to. */
const inBlock = ({ refused }: Refused, prefix: string): Refused => ({
  refused: prefix ? `In block ${prefix.slice(0, -1)}, ${refused}` : refused,
});

const unused = (what: string): string => `The design's ${what} is not used.`;

/**
 * Puts the numbers of `design` into a sheet. What the sheet leaves open without one becomes a value that is
 * still to set. `isBlock` says that the sheet is read as that of a block.
 */
export function join(
  { right: file, entries, report }: Checked<FileSheet>,
  design?: Checked<FileDesign>,
  isBlock = false,
): Joined {
  const entryAt = (of: object): Entry => entries.get(of)!;

  /** The sheet of the file, or of a block in it, with entries that can change. */
  const levelOf = (whole: FileSheet, isInside: boolean): Level => {
    const seen = isInside ? inParent(whole) : whole;
    const twins = <T extends object>(list: readonly T[] = [], written: readonly T[] = list): T[] =>
      list.map((entry, i) => {
        const twin = { ...entry };
        const of = entryAt(written[i]);
        entries.set(twin, entry === written[i] ? of : { ...of, written: entry });
        return twin;
      });
    const sheet: Level['sheet'] = {
      ...seen,
      params: twins(seen.params, whole.params),
      transistors: twins(seen.transistors),
      elements: twins(seen.elements),
      blocks: twins(seen.blocks),
      equations: twins(seen.equations),
      checks: twins(seen.checks),
      imposed: { ...seen.imposed },
      required: { ...seen.required },
    };
    entries.set(sheet, entryAt(whole));
    const blocks = new Map<string, Level>();
    for (const { name, ref } of sheet.blocks) {
      const copy = ref === undefined ? undefined : whole.sheets?.find((c) => c.name === ref);
      if (copy) blocks.set(name, levelOf(copy.sheet, true));
    }
    const level = { sheet, whole, blocks };
    for (const b of sheet.blocks) tieInside(level, b);
    return level;
  };

  /** Gives the ties of a block to what they name in its sheet, such as `ref.L`. */
  const tieInside = (level: Level, block: FileBlock): void => {
    const inner = level.blocks.get(block.name);
    if (!inner || !block.params) return;
    const tied = Object.entries(block.params).flatMap(([address, by]) => {
      if (inner.sheet.params.some((p) => p.name === address)) return [[address, by]];
      const prefix = block.name + PATH_SEP;
      const path = ['values', prefix + address];
      const value = valueAt(inner, address, { path, prefix, toFind: false });
      if (!value) return [[address, by]];
      if (!('refused' in value)) return [[value.name, by]];
      if (value.refused) report(keyOf(entryAt(block), 'params', address), value.refused);
      return [];
    });
    block.params = Object.fromEntries(tied);
  };

  /** A value of its own for the number at an address of a sheet. */
  const make = (
    { sheet }: Level,
    address: string,
    { owner, unit, displayUnit }: Omit<Field, 'name'>,
    { path, prefix }: Asked,
  ): FileParam => {
    const full = prefix + address;
    const param = {
      ...{ name: nameAt(address), label: wordsOf(address), owner },
      ...(unit === undefined ? {} : { unit }),
      ...(displayUnit === undefined ? {} : { displayUnit }),
    } as FileParam;
    const kind = { noun: 'value', keys: {} };
    const says = wordsOf(full);
    entries.set(param, { path, location: full, says, kind, written: param, inDesign: true });
    sheet.params.push(param);
    return param;
  };

  /**
   * The value of a sheet that stands for the number at an address. One that has no name in the sheet is made
   * here. Undefined where the sheet has nothing at the address.
   */
  const valueAt = (
    level: Level,
    address: string,
    asked: Asked,
  ): FileParam | Refused | undefined => {
    const { sheet } = level;
    const { prefix } = asked;
    const known = sheet.params.find((p) => p.name === nameAt(address));
    if (known) return known;
    const to = targetIn(sheet, address, isBlock || level.whole !== file);
    if (!to || 'refused' in to) return to && inBlock(to, prefix);

    /** Why no number can be typed where the sheet itself says something. */
    const tied = (by: unknown): Refused => {
      const it = prefix ? `The sheet of block ${prefix.slice(0, -1)}` : 'The sheet';
      const what = `${isLimit(address) ? 'the ' : ''}${wordsOf(address)}`;
      const says = by === FIND ? `lets the tool find ${what}` : `sets ${what} by ${String(by)}`;
      return { refused: `${it} ${says}. ${unused('value for it')}` };
    };

    if ('block' in to) {
      const block = sheet.blocks[to.block];
      const inner = level.blocks.get(block.name);
      if (!inner) return TOLD;
      const value = valueAt(inner, to.rest, { ...asked, prefix: prefix + block.name + PATH_SEP });
      if (!value || 'refused' in value) return value;
      const given = block.params?.[value.name];
      if (typeof given === 'string') return tied(given);
      const field = { ...quantityField(block.name, value.name), ...unitsIn(value) };
      const param = make(level, address, { ...field, owner: value.owner }, asked);
      block.params = { ...block.params, [value.name]: param.name };
      return param;
    }

    const [list, i, key] = to.path;
    const held = at(sheet, to.path);
    // The design can state the range of a voltage that the sheet leaves to find, so it has a value of its own then.
    const isFoundNode =
      list === 'imposed' && held === FIND && (asked.toFind || asked.hasRangeAlone);
    if (!isFoundNode && (typeof held === 'string' || (list === 'checks' && held !== undefined)))
      return tied(held);
    if (list === 'params') return sheet.params[Number(i)];
    if (list === FINGER) {
      sheet.Wf = nameAt(address);
      return make(level, address, sheetFinger, asked);
    }
    const t = list === 'transistors' ? (sheet.transistors[Number(i)] as FileSized) : undefined;
    const isBeside = t && !asked.toFind && !ON_LINE.has(String(key)) && isSized(t);
    const path = isBeside ? ['required', address] : to.path;
    // A quantity of a transistor is a choice, wherever the sheet has the statement.
    const [, name, quantity] = /^(\w+)\.(\w+)$/.exec(address) ?? [];
    const isQuantity = entryOf(sheet, 'part', name)?.[0] === 'transistors';
    const field = isQuantity ? quantityField(name, quantity) : fieldAt(sheet, path)!;
    const param = make(level, address, field, asked);
    if (isFoundNode) param.value = FIND;
    if (path[0] === 'imposed') sheet.imposed[String(path[1])] = param.name;
    else if (path[0] === 'required') sheet.required[String(path[1])] = param.name;
    else (at(sheet, path.slice(0, 2)) as Record<string, unknown>)[String(path[2])] = param.name;
    return param;
  };

  /** Notes the place in the design of a key that it gives. */
  const mark = (of: object, key: string, place: Place): void => {
    const entry = entryAt(of);
    entries.set(of, { ...entry, given: { ...entry.given, [key]: place } });
  };

  /** Puts what the design has for a value into it. */
  const put = (value: FileParam, held: DesignValue, place: Place): void => {
    const param = value as { -readonly [K in keyof DesignValue]?: DesignValue[K] } & FileParam;
    const says = wordsOf(place.location);
    /** The range is refused alone, because the number beside it still has its place. */
    const keyIn = (key: keyof DesignValue): Place => ({ ...place, path: [...place.path, key] });
    const isMade = param.name !== addressOf(param.name);
    // What the tool finds, and what has a range to find it in, is a choice.
    if (isMade && (held.value === FIND || held.range)) param.owner = 'choice';
    if (held.value !== undefined) param.value = held.value;
    if (held.range)
      if (param.owner === 'spec')
        report(
          keyIn('range'),
          `${says} comes from outside. Give it an operating range in place of a range.`,
        );
      else if (param.range)
        report(keyIn('range'), `The sheet sets the range of ${says}. ${unused('range')}`);
      else param.range = held.range;
    if (held.operatingRange)
      if (param.owner === 'choice')
        report(
          keyIn('operatingRange'),
          `${says} is a choice. Give it a range in place of an operating range.`,
        );
      else param.operatingRange = joined(param, held).operatingRange as typeof param.operatingRange;
    entries.set(value, { ...entryAt(value), written: { ...value } });
    mark(value, 'value', place);
  };

  const top = levelOf(file, isBlock);
  const { sheet } = top;
  const numbers = design?.right ?? ({} as Partial<FileDesign>);
  const placeIn = (key: keyof FileDesign, address?: string): Place => ({
    path: address === undefined ? [key] : [key, address],
    location: address ?? key,
    inDesign: true,
  });

  /** Gives a part something that the sheet doesn't say itself. */
  const giveOwn = <K extends string>(of: object, key: K, held: unknown, place: Place): void => {
    if (Object.hasOwn(of, key) && at(of, [key]) !== undefined) {
      const whose = place.path.length > 1 ? ` of ${String(place.path[1])}` : '';
      report(place, `The sheet states the ${key}${whose} itself. ${unused('entry for it')}`);
      return;
    }
    (of as Record<string, unknown>)[key] = held;
    mark(of, key, place);
  };

  // -------------------------------------------------------------------------------------------
  // The requirements
  // -------------------------------------------------------------------------------------------

  /** The sheet that has a requirement, and the requirement in it. */
  const checkAt = (level: Level, id: string): [Level, FileCheck] | undefined => {
    const own = level.sheet.checks.find((c) => c.id === id);
    if (own) return [level, own];
    const inside = blockIn(level.sheet, id);
    const inner = inside && level.blocks.get(level.sheet.blocks[inside.block].name);
    return inner && checkAt(inner, inside.rest);
  };
  const requirements = numbers.requirements ?? {};
  for (const id of checksInOrder(file, Object.keys(requirements))) {
    const place = placeIn('requirements', id);
    const found = checkAt(top, id);
    if (!found) {
      report(place, `The sheet has no requirement ${id}. ${unused('entry for it')}`, 'warning');
      continue;
    }
    const [level, check] = found;
    const { limit, kind, sigmas } = asRequirement(requirements[id]);
    if (kind === 'none') {
      level.sheet.checks = level.sheet.checks.filter((c) => c !== check);
      continue;
    }
    if (kind) check.kind = kind;
    if (sigmas !== undefined) giveOwn(check, 'sigmas', sigmas, place);
    if (limit === undefined) continue;
    const value = valueAt(top, limitOf(id), { path: place.path, prefix: '', toFind: false });
    const own = isObject(requirements[id]) ? { ...place, path: [...place.path, 'limit'] } : place;
    if (value && 'refused' in value) report(own, value.refused);
    else if (value) put(value, { value: limit }, { ...place, location: limitOf(id) });
  }

  // -------------------------------------------------------------------------------------------
  // The values
  // -------------------------------------------------------------------------------------------

  const values = numbers.values ?? {};
  for (const address of inSheetOrder(file, Object.keys(values))) {
    const held = asValue(values[address]);
    if (held.value === undefined && !held.range && !held.operatingRange) continue;
    const place = placeIn('values', address);
    if (held.held && held.value === FIND)
      report(
        { ...place, path: [...place.path, 'held'] },
        `${wordsOf(address)} has no number to hold. ${unused('mark for it')}`,
        'warning',
      );
    const asked = {
      path: place.path,
      prefix: '',
      toFind: held.value === FIND,
      hasRangeAlone: held.value === undefined && held.range !== undefined,
    };
    const isWhole = address === FINGER && !entryOf(file, 'value', address);
    const value = isWhole || isLimit(address) ? undefined : valueAt(top, address, asked);
    if (isWhole) report(place, `Write ${FINGER} as a key of the design, beside values.`);
    else if (!value)
      report(place, `The sheet has no ${address}. ${unused('value for it')}`, 'warning');
    else if (!('refused' in value)) put(value, held, place);
    else if (value.refused) report(place, value.refused);
  }
  if (numbers.Wf !== undefined) {
    const place = placeIn(FINGER);
    const value = valueAt(top, FINGER, { path: place.path, prefix: '', toFind: false });
    if (value && 'refused' in value) report(place, value.refused);
    else if (value) put(value, { value: numbers.Wf }, place);
  }

  // -------------------------------------------------------------------------------------------
  // What holds for a part, or for the whole design
  // -------------------------------------------------------------------------------------------

  /** The entry of a transistor or of a block, with the sheet that has it, or why there is none. */
  const partAt = (
    level: Level,
    address: string,
    prefix = '',
  ): { level: Level; part: FileSized | FileBlock; isBlock: boolean } | Refused | undefined => {
    const own = entryOf(level.sheet, 'part', address);
    if (own) {
      if (own[0] === 'elements') return undefined;
      const part = at(level.sheet, own) as FileSized | FileBlock;
      return typeof part.placed === 'string'
        ? inBlock(placedRefusal(address, part.placed), prefix)
        : { level, part, isBlock: own[0] === 'blocks' };
    }
    const inside = blockIn(level.sheet, address);
    if (!inside) return undefined;
    const { name } = level.sheet.blocks[inside.block];
    const inner = level.blocks.get(name);
    return inner ? partAt(inner, inside.rest, prefix + name + PATH_SEP) : TOLD;
  };
  /** Gives `give` each part that a key of the design names. */
  const eachPart = <T>(
    key: 'tables' | 'headroom' | 'simplifications',
    held: Readonly<Record<string, T>>,
    give: (to: Exclude<ReturnType<typeof partAt>, Refused | undefined>, held: T, at: Place) => void,
  ): void => {
    for (const address of partsInOrder(file, Object.keys(held))) {
      const place = isObject(numbers[key]) && address !== '' ? placeIn(key, address) : placeIn(key);
      const isAll = address === '';
      const whole = { level: top, part: sheet as unknown as FileBlock, isBlock: false };
      const to = isAll ? whole : partAt(top, address);
      if (!to)
        report(
          place,
          `The sheet has no transistor ${address}. ${unused('entry for it')}`,
          'warning',
        );
      else if (!('refused' in to)) give(to, held[address], place);
      else if (to.refused) report(place, to.refused);
    }
  };
  eachPart('tables', numbers.tables ?? {}, ({ part, isBlock: isWhole }, device, place) => {
    if (isWhole || part === (sheet as unknown))
      report(place, 'Name the transistor that reads this table.');
    else (part as FileSized).device = device;
  });
  eachPart(
    'headroom',
    asByAddress(numbers.headroom),
    ({ level, part, isBlock: isIn }, held, place) => {
      const inner = isIn ? level.blocks.get(part.name) : undefined;
      if (!isIn || inner) giveOwn(inner?.sheet ?? part, 'headroom', held, place);
    },
  );
  eachPart('simplifications', asByAddress(numbers.simplifications), ({ part }, held, place) =>
    giveOwn(part, 'simplifications', held, place),
  );
  if (numbers.sigmas !== undefined) giveOwn(sheet, 'sigmas', numbers.sigmas, placeIn('sigmas'));

  // -------------------------------------------------------------------------------------------
  // What is still open
  // -------------------------------------------------------------------------------------------

  /** Makes a value for each number that the sheet leaves to the design and that it doesn't give. */
  const openEmpty = (level: Level, prefix: string): void => {
    const { imposed, required, transistors, elements, checks, blocks } = level.sheet;
    const open = (address: string, path: EntryPath): void =>
      void valueAt(level, address, { path, prefix, toFind: false });
    // A voltage at a node that no part and no expression has is not left to set, because nothing needs it.
    const said = Object.entries(imposed).filter(([, voltage]) => voltage !== null);
    const needed = nodesOf({ ...level.sheet, ports: [], imposed: Object.fromEntries(said) });
    for (const [node, voltage] of Object.entries(imposed)) {
      const address = nodeVoltage(node);
      if (voltage === null && needed.has(node)) open(address, ['values', prefix + address]);
    }
    for (const [left, right] of Object.entries(required)) if (right === null) delete required[left];
    for (const e of elements)
      if (e.kind !== 'unsupported' && e.value === undefined)
        open(`${e.name}.value`, ['values', `${prefix}${e.name}.value`]);
    for (const c of checks)
      if (c.rhs === undefined) open(limitOf(c.id), ['requirements', prefix + c.id]);
    // Each width fits a current of 0 A, so none follows from it.
    for (const t of transistors as readonly FileSized[])
      if (t[BOTH_WAYS] && hasNodes(t) && !isSized(t) && isZero(level.sheet, t.id))
        open(`${t.name}.W`, ['values', `${prefix}${t.name}.W`]);
    for (const { name, params = {} } of blocks) {
      const inner = level.blocks.get(name);
      if (!inner) continue;
      openEmpty(inner, prefix + name + PATH_SEP);
      leaveOutUnread(inner, (value) => Object.hasOwn(params, value));
    }
  };
  /** Leaves out each value without a number that was read only by what is not there: a requirement that the
   *  design takes out, or the test bench of a block. One that nothing in the top sheet reads stays, because
   *  the designer still sees it there. */
  const leaveOutUnread = (level: Level, isGiven: (value: string) => boolean): void => {
    level.sheet.params = level.sheet.params.filter(
      ({ name, value }) =>
        value !== undefined ||
        isGiven(name) ||
        readsOf(level.sheet, name) > 0 ||
        (level === top && readsOf(level.whole, name) === 0),
    );
  };
  /** Gives each component that an expression reads by its name an equation for its value, such as
   *  `CL` in `gm/(2*pi*CL)`. A value with that name goes before the component. */
  const nameComponents = ({ sheet, blocks }: Level): void => {
    for (const e of sheet.elements) {
      if (e.kind === 'unsupported' || entryOf(sheet, 'value', e.name)) continue;
      if (!readsOf(sheet, e.name)) continue;
      const equation = { name: e.name, expr: String(e.value) };
      entries.set(equation, { ...entryAt(e), written: equation });
      sheet.equations.push(equation);
    }
    for (const inner of blocks.values()) nameComponents(inner);
  };
  /** Writes the voltage of a held node that another held node takes, such as `V(inp)` or `V(vdd)/2`, as the
   *  value that holds it, because a held voltage follows from typed values alone. */
  const holdByValue = ({ sheet, blocks }: Level): void => {
    const { imposed } = sheet;
    const heldAt = (node: string, around: readonly string[]): string | undefined => {
      const by = Object.hasOwn(imposed, node) && !around.includes(node) ? imposed[node] : null;
      return by === null || by === FIND ? undefined : inValues(by, [...around, node]);
    };
    const inValues = (by: Expression, around: readonly string[]): string =>
      withVoltages(String(by), (node) => heldAt(node, around));
    const held = Object.entries(imposed).map(([node, by]) => [
      node,
      typeof by === 'string' && by !== FIND ? inValues(by, [node]) : by,
    ]);
    sheet.imposed = Object.fromEntries(held);
    for (const inner of blocks.values()) holdByValue(inner);
  };
  openEmpty(top, '');
  leaveOutUnread(top, () => false);
  nameComponents(top);
  holdByValue(top);

  // -------------------------------------------------------------------------------------------
  // What the values are found for
  // -------------------------------------------------------------------------------------------

  const nameOf = (address: string): string =>
    sheet.params.some((p) => p.name === nameAt(address)) ? nameAt(address) : address;
  const { goal, found } = numbers;
  if (goal !== undefined) {
    const named =
      goal === 'none'
        ? goal
        : Object.fromEntries(Object.entries(goal).map(([end, of]) => [end, nameOf(String(of))]));
    giveOwn(sheet, 'goal', named, placeIn('goal'));
  }
  if (found) {
    const named = Object.entries(found.values).map(([address, x]) => [nameOf(address), x]);
    giveOwn(sheet, 'found', { ...found, values: Object.fromEntries(named) }, placeIn('found'));
  }
  return top;
}
