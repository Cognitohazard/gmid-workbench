// The item list of one evaluation (see states.ts), built once at the end of a node's evaluation from
// the evaluation's own records: the causes its searches wrote, its device's sizing, its equations
// and the names it withheld, its checks, and its blocks' own lists under their names.

import { checkUnit, unitOfCheck } from './labels';
import { DERIVED_FORMS, type FallbackNote } from '../derive';
import { BASE_KEYS, SLOPES_OF_GM, TABLE_AFFIX } from '../namespace';
import {
  CHECK_OPS,
  failedParams,
  finds,
  isConstantName,
  joinProvide,
  isHardCheck,
  rangePoints,
  OWN_DEVICE,
  PROVIDE_SEP,
  addressOf,
  MIN_WIDTH_CHECK_ID,
  REGION_CHECK_ID,
  engineCheck,
  regionRequirement,
  withoutRestated,
  type CheckResult,
  type RangeEndReport,
  type Region,
  type SheetBlockReport,
  type SheetCheck,
  type SheetDoc,
  type SheetResult,
  type SheetSweep,
  type SheetVar,
  type SizingReport,
  type SolveFailure,
  splitProvide,
  PATH_SEP,
  GROUND,
  withDotsAt,
} from './types';
import type { EntryAbout, FindingAbout, NetlistAbout, QAWarning } from '../types';
import { namesOf } from '../expr';
import {
  STRUCTURE,
  undeterminedBy,
  type Blocker,
  type Origin,
  type StructureFinding,
} from './gate';
import { chainOf } from './depends';
import { setterOf } from './setters';
import {
  asLines,
  assignments,
  belowOf,
  inNamesOfSheet,
  isLine,
  isSameEntry,
  leastHeadroomsOf,
  membersOf,
  openedOf,
  placeOf,
  smallSheetOf,
  unsupportedPart,
  type LinedSheet,
  type LinedVar,
  type LineEntry,
  type TransistorLine,
  isBeforeSizing,
  type UnsupportedPart,
  solvedRelation,
} from './lines';
import { expressionSites } from './sites';
import { partsOf, reach, sheetOf, treeOf, type NameMeaning, type SheetTree } from './structure';
import { expressionProblem, problemAt, unitsNotChecked, type ExpressionProblem } from './units';
import { widthsNotChecked } from './widths';
import { fallbacksBehind } from './calculated';
import { sidesOf } from './checks';
import { noNumberIn } from './nonumber';
import {
  describe,
  findingMessage,
  gapsMessage,
  lineText,
  rowReason,
  structureMessage,
  structureProblems,
  t,
  validationText,
  waitingLines,
  withheldClause,
} from './describe';
import {
  failsCause,
  holdWaitsOn,
  isImposed,
  isOutsideRange,
  pointerTo,
  type AtEnd,
  type Attributes,
  type RunPoint,
  type SizedVerdict,
  type Verdict,
  type NotReadData,
  type OutsideTableData,
  type RelationField,
  memberOf,
  setOf,
  type CannotEvaluateData,
  type Cause,
  type Item,
  type ItemKind,
  type ItemRef,
  type UnevaluableAt,
  type WithheldOn,
} from './states';
import {
  endEntryNotWellFormed,
  atPoint,
  sizedVerdictOf,
  sheetVerdictOf,
  verdictOf,
  worstOf,
  type PointChecked,
} from './verdict';

/** What a list of items is about: a sheet, or a transistor. */
type At = LinedSheet | TransistorLine;

/** The cause of an item the structure gate's problems are about: not determined, with each
 *  problem and its fix. `names` are what it leaves undetermined: the solved params it withholds,
 *  for the sheet's own item; else the first problem's names. */
export const structureCause = (
  findings: readonly StructureFinding[],
  names: readonly string[] = findings[0]?.names ?? [],
): Cause => ({
  kind: 'not-determined',
  data: {
    why: findings[0]?.why ?? 'unresolved',
    names,
    message: structureMessage(findings),
    structure: structureProblems(findings),
  },
});

/** Whether a sheet has a part of that name that is not supported. */
const isPart = (at: At | undefined, name: string | undefined): boolean => {
  const part = !at || isLine(at) ? undefined : unsupportedPart(at, name);
  return !!part && !part.leftOut;
};

/** The item a withheld name traces back to (SheetResult.withheld): the sheet's own, where the
 *  structure gate withheld it; the device; a part that is not supported, here or in a block; a param of
 *  this sheet; or a block's sheet. A param that has a number is no cause, so the name is then a
 *  block's. */
function refOfCause(at: At, res: SheetResult, cause: string): ItemRef {
  if (cause === STRUCTURE) return { kind: 'sheet', path: [], name: '' };
  if (cause === OWN_DEVICE) return { kind: 'device', path: [], name: OWN_DEVICE };
  const path = cause.split(PATH_SEP);
  const last = path.pop();
  if (isPart(sheetIn(at, path), last)) return { kind: 'part', path, name: last! };
  const p = Object.hasOwn(res.values, cause)
    ? undefined
    : placeOf(at).params.find((q) => q.name === cause);
  return p
    ? { kind: paramKind(p), path: [], name: cause }
    : { kind: 'sheet', path: cause.split(PATH_SEP), name: '' };
}

/** The sheet or the transistor that a path of block names leads to. */
const sheetIn = (at: At, path: readonly string[]): At | undefined =>
  path.reduce<At | undefined>((sheet, name) => {
    const member = sheet && placeOf(sheet).members.find((m) => m.name === name);
    return member && belowOf(member);
  }, at);

const itemIn = (items: readonly Item[], ref: ItemRef): Item | undefined =>
  items.find(
    (i) => i.kind === ref.kind && i.name === ref.name && i.path.join('.') === ref.path.join('.'),
  );

/** The cause kind a withheld item's dependency failed with, where the list holds it. */
const onOf = (items: readonly Item[], ref: ItemRef): WithheldOn => {
  const hit = itemIn(items, ref);
  return hit?.status === 'failed' ? pointerTo(hit) : { ...ref, cause: 'cannot-evaluate' };
};

/** The search items a failed solve leaves: each param a failure names, failed with its cause — or,
 *  for a declaration that cannot be solved as written, withheld on the sheet, whose item carries
 *  the cause — and each other param not found, withheld on the one it traces back to. */
export function searchItems(
  failures: readonly {
    failure: SolveFailure;
    cause: Cause;
    param?: string;
    params?: readonly string[];
  }[],
  unfound: ReadonlyMap<string, ItemRef>,
): Item[] {
  const out: Item[] = [];
  const named = new Set<string>();
  for (const { failure, cause, param, params } of failures) {
    // A failure of a param's own statement: that param's item carries it, as validation's finding
    // about the same statement does; one about several params is carried by each of theirs.
    const own = param !== undefined ? [param] : params;
    if (own) {
      for (const n of own) {
        named.add(n);
        out.push({ kind: 'search', path: [], name: n, status: 'failed', cause });
      }
      continue;
    }
    if (cause.kind === 'not-determined') {
      out.push({ kind: 'sheet', path: [], name: '', status: 'failed', cause });
      continue;
    }
    // A member of a set that failed where the others were held: the member fails with its own
    // cause, and the others of the set are withheld on it.
    const set = setOf(cause);
    const member = set ? memberOf(cause) : undefined;
    if (set && member !== undefined) {
      named.add(member);
      out.push({ kind: 'search', path: [], name: member, status: 'failed', cause });
      for (const m of set)
        if (m.unknown !== member) {
          named.add(m.unknown);
          out.push({
            kind: 'search',
            path: [],
            name: m.unknown,
            status: 'withheld',
            on: [{ kind: 'search', path: [], name: member, cause: cause.kind }],
          });
        }
      continue;
    }
    for (const n of failedParams(failure)) {
      named.add(n);
      out.push({ kind: 'search', path: [], name: n, status: 'failed', cause });
    }
  }
  const declared = out.some((i) => i.kind === 'sheet');
  for (const [n, on] of unfound) {
    if (named.has(n)) continue;
    // A param that no failure names was not searched, because a declaration cannot be solved.
    const unnamed = on.kind === 'search' && on.path.length === 0 && !named.has(on.name);
    out.push({
      kind: 'search',
      path: [],
      name: n,
      status: 'withheld',
      on: [onOf(out, unnamed && declared ? { kind: 'sheet', path: [], name: '' } : on)],
    });
  }
  return out;
}

const ownSheet = (i: ItemRef): boolean => i.kind === 'sheet' && i.path.length === 0;

/** A child's items as its parent lists them: under the block's name. */
export const under = (block: string, items: readonly Item[]): Item[] =>
  items.map((i) =>
    i.status === 'withheld'
      ? {
          ...i,
          path: [block, ...i.path],
          // What waits on a value that the parent passes to the block waits on an item of the
          // parent, named as the parent names it.
          on: i.on.map((o) =>
            ownSheet(i) || o.frame === 'parent' ? o : { ...o, path: [block, ...o.path] },
          ),
        }
      : { ...i, path: [block, ...i.path] },
  );

/** Where a sheet stands in the circuit that was calculated: its tree, which knows the tables, and the
 *  path of the sheet. */
export interface SheetPlace {
  readonly tree: SheetTree;
  readonly path: string;
  /** What each name of it follows from that has no number because of something else. Absent for the top
   *  sheet, where SheetResult.withheld says all of it. */
  readonly origins?: ReadonlyMap<string, Origin>;
  /** The numbers that an expression on the line of a transistor reads, where the line is in the names of the
   *  sheet around it. */
  readonly stated?: (expr: string) => Readonly<Record<string, number>>;
}

/** An origin outside a block, as the items of the block name it (WithheldOn). The top sheet itself has no
 *  name. */
export const outsideOrigin = (origin: Origin | undefined): { readonly from?: string } => {
  const { level = '', name = '' } = origin ?? {};
  const from = [...level.split(PATH_SEP), name].filter(Boolean).join(PATH_SEP);
  return from ? { from } : {};
};

/**
 * The full item list of one node's evaluation, the sheet first. The search items a failed solve
 * already wrote (`res.items`) are kept; every solved param they do not name is a search that landed.
 */
export function itemsOf(at: At, res: SheetResult, place: SheetPlace): Item[] {
  const { params: all, equations, checks, line } = placeOf(at);
  const params = all.filter((p) => !p.isNumber);
  const problemOf = (expr: string): ExpressionProblem | undefined => problemIn(at, expr, place);
  const written = res.items ?? [];
  const sheetWritten = written.find((i) => i.kind === 'sheet' && i.path.length === 0);
  // A wire the wiring states twice withholds nothing the evaluation computes, and the sheet stands
  // by no design while it does: the sheet's own item fails with it, and the design is shown.
  const twice = (res.structure ?? []).filter((f) => f.why === 'wiring');
  const out: Item[] = [
    sheetWritten ??
      (twice.length
        ? { kind: 'sheet', path: [], name: '', status: 'failed', cause: structureCause(twice) }
        : { kind: 'sheet', path: [], name: '', status: 'ok' }),
    // The finding of the sheet names each part that is left out for a mistake.
    ...(isLine(at) ? [] : (at.unsupported ?? [])).flatMap(({ name, leftOut }): Item[] =>
      leftOut
        ? []
        : [
            {
              ...{ kind: 'part', path: [], name, status: 'failed' },
              cause: { kind: 'not-supported', data: {} },
            },
          ],
    ),
  ];
  // The count of a sheet file is a finding of the top sheet, so what it withholds below waits on that one.
  const isBelow = place.tree.isFromFile && place.path !== '' && !sheetWritten && !twice.length;
  const withheldOn = (name: string): WithheldOn[] | undefined => {
    const c = res.withheld?.[name];
    if (c === undefined) return undefined;
    const ref = refOfCause(at, res, c);
    return [
      isBelow && c === STRUCTURE
        ? { ...ref, frame: 'parent', ...outsideOrigin(place.origins?.get(name)) }
        : onOf(written, ref),
    ];
  };
  /** A value or an equation that has a number, with the lesser forms that it reads itself. */
  const okValue = (name: string, expr: string | undefined): Item => ({
    ...{ kind: 'value', path: [], name, status: 'ok' },
    ...lesserForms('value', fallbacksBehind(res.calculated, namesOf(expr))),
  });

  // One item for each name, so a name declared twice, which the structure gate withholds, is one
  // item.
  const listed = new Set<string>();
  const again = (name: string): boolean => listed.has(name) || !listed.add(name);

  // The blocks' items, under their names: what an entry of this sheet reads of a block is found
  // among them.
  const blockItems = (res.blocks ?? []).flatMap((b) => {
    const items = under(b.name, b.items ?? []);
    // A transistor says only that this sheet gives it no value. Where the count of the sheet is right,
    // the value waits on what leaves the transistor without numbers here, such as a node voltage.
    const [name] = Object.keys(res.withheld ?? {}).filter((n) => splitProvide(n)?.[0] === b.name);
    const on = out[0].status === 'ok' && !isBelow && name ? withheldOn(name) : undefined;
    const isOnSheet = (o: WithheldOn): boolean => o.frame === 'parent' && ownSheet(o) && !o.inputs;
    return items.map((i) =>
      on && i.status === 'withheld' && i.on.some(isOnSheet)
        ? { ...i, on: distinct(i.on.flatMap((o) => (isOnSheet(o) ? on : [o]))) }
        : i,
    );
  });
  /** The device, and each value that an expression gives, by name. Each is listed when something that
   *  reads it asks for it, wherever the file has it, so what an item waits on is in the list. */
  const calculated = new Map<string, () => Item>();
  const list = (name: string): void => {
    const item = calculated.get(name);
    calculated.delete(name);
    if (item) out.push(item());
  };
  const reading = readerOf(at, res, place, (ref) => {
    if (!ref.path.length && ref.kind !== 'sheet') list(ref.name);
    return itemIn([...out, ...blockItems], ref);
  });
  const expression = (ref: ItemRef, what: 'param' | 'equation', expr: string): void =>
    void calculated.set(ref.name, () =>
      reading.noNumber(ref, [expr], () =>
        withSyntax(
          valueCause(`${what} "${ref.name}"`, ref.name, expr, res.warnings, reading),
          ref,
          at,
        ),
      ),
    );

  // The searches. A param whose value is not a finite number is failed here, as the list is
  // built, so that what reads it is withheld on it; validation's finding about it, which names the
  // field, takes its place (withFindings).
  for (const p of params) {
    if (again(p.name)) continue;
    const w = written.find(
      (i) =>
        !i.path.length &&
        i.name === p.name &&
        (i.kind === 'search' || isOutsideRange(i) || isImposed(i)),
    );
    if (w) {
      out.push(w);
      continue;
    }
    const isSearched = solvedRelation(p) !== undefined;
    if (!isSearched && !p.hold) {
      if (res.withheld?.[p.name] === STRUCTURE) {
        out.push({
          kind: 'value',
          path: [],
          name: p.name,
          status: 'withheld',
          on: withheldOn(p.name) as WithheldOn[],
        });
        continue;
      }
      // A param whose half-written relation cannot be solved is never read at its stored value.
      if (res.unsearched?.[p.name] !== undefined) {
        out.push({
          kind: 'value',
          path: [],
          name: p.name,
          status: 'withheld',
          on: [onOf(written, { kind: 'sheet', path: [], name: '' })],
        });
        continue;
      }
      if (p.expr !== undefined && !Number.isFinite(res.values[p.name])) {
        expression({ kind: 'value', path: [], name: p.name }, 'param', p.expr);
        continue;
      }
      const value = p.open || p.expr !== undefined ? res.values[p.name] : p.value;
      const from = res.withheld?.[p.name];
      if (!Number.isFinite(value) && from !== undefined && from !== p.name) {
        const on = withheldOn(p.name) as WithheldOn[];
        out.push({ kind: 'value', path: [], name: p.name, status: 'withheld', on });
        continue;
      }
      out.push(
        typeof value === 'number' && Number.isFinite(value)
          ? { kind: 'value', path: [], name: p.name, status: 'ok' }
          : {
              kind: 'value',
              path: [],
              name: p.name,
              status: 'failed',
              cause:
                finds(p) || p.open
                  ? {
                      kind: 'not-determined',
                      data: {
                        why: 'not-found',
                        names: [p.name],
                        message: `no value was found for "${addressOf(p.name)}"`,
                      },
                    }
                  : // Validation's own finding, which every run of the sheet carries on this item.
                    {
                      kind: 'not-read',
                      data: {
                        why: 'field',
                        where: p.name,
                        message: `param "${p.name}" is not a finite number`,
                        entry: 'param',
                        field: { name: 'value', value: p.value, problem: 'not-a-number' },
                        stage: 'validation',
                      },
                    },
            },
      );
      continue;
    }
    const waits = withheldOn(p.name);
    const [given] = waits || Object.hasOwn(res.values, p.name) ? [] : assignments(p);
    // A solved param that waits on what it reads (a block that is not evaluated) and was not
    // searched: withheld on it, never read as found.
    if (isSearched && waits)
      out.push({ kind: 'search', path: [], name: p.name, status: 'withheld', on: waits });
    // A value that its relation gives, and that gives no number: read as an equation is.
    else if (given !== undefined)
      expression({ kind: 'search', path: [], name: p.name }, 'param', given);
    else if (isSearched) {
      const range = res.ranges?.find((r) => r.param === p.name);
      out.push({
        kind: 'search',
        path: [],
        name: p.name,
        status: 'ok',
        ...(range && Number.isFinite(res.values[p.name])
          ? {
              attributes: {
                kind: 'search',
                value: res.values[p.name],
                range,
                inFirstRange: range.outside === undefined,
                settledInSet: false,
              },
            }
          : {}),
      });
    } else out.push(okValue(p.name, p.expr));
  }

  // The device.
  if (line) {
    const s = res.sizing;
    // Withheld on what its givens read; a device withheld on itself (OWN_DEVICE) is its own
    // failure, read beyond its table.
    const from = res.withheld?.W;
    // Not sized because the structure gate withheld it, or sized on a value withheld upstream.
    const on =
      from === STRUCTURE || (s && !s.ok && from !== undefined && from !== OWN_DEVICE)
        ? withheldOn('W')
        : undefined;
    const ref: ItemRef = { kind: 'device', path: [], name: OWN_DEVICE };
    const given = s?.given === undefined ? undefined : line.states[s.given]?.written;
    calculated.set(OWN_DEVICE, () =>
      s?.ok && res.values.feasible !== 0
        ? {
            ...ref,
            status: 'ok',
            ...lesserForms('device', s.fallbacks),
          }
        : on
          ? { ...ref, status: 'withheld', on }
          : (reading.onEquation(ref, given) ?? {
              ...ref,
              status: 'failed',
              cause: deviceCause(s, given, problemOf, reading, place),
            }),
    );
    // The typed values give the transistor a negative current. It is not sized, whatever else it waits for.
    const contradicted = itemIn(written, ref);
    if (contradicted) calculated.set(OWN_DEVICE, () => contradicted);
  }

  // The equations.
  for (const e of equations) {
    if (again(e.name)) continue;
    if (Number.isFinite(res.values[e.name])) {
      out.push(okValue(e.name, e.expr));
      continue;
    }
    const ref: ItemRef = { kind: 'value', path: [], name: e.name };
    if (res.withheld?.[e.name] !== STRUCTURE) {
      expression(ref, 'equation', e.expr);
      continue;
    }
    // Withheld by the structure gate, and not evaluated: on the sheet's item where the problem
    // left the sheet with no design; else failed with the problem where the equation is one it is
    // about, and withheld on what it reads otherwise.
    const about = res.structure?.find((q) => q.relations.includes(e.name));
    calculated.set(e.name, () =>
      (isBelow && !res.structure?.length) ||
      (sheetWritten?.status === 'failed' &&
        sheetWritten.cause.kind === 'not-determined' &&
        sheetWritten.cause.data.structure)
        ? { ...ref, status: 'withheld', on: withheldOn(e.name) as WithheldOn[] }
        : about
          ? { ...ref, status: 'failed', cause: structureCause([about]) }
          : reading.noNumber(ref, [e.expr], () => structureCause(res.structure ?? [])),
    );
  }
  for (const name of calculated.keys()) list(name);
  // The voltage of a node that the circuit cannot take. No entry declares it.
  out.push(...written.filter((i) => isOutsideRange(i) && i.cause.data.node));
  // In the order of the file: the sheet, its params, its device and its equations, and then its parts
  // that are not supported.
  const names = [...params, { name: OWN_DEVICE }, ...equations].map((x) => x.name);
  const rank = (i: Item): number =>
    i.kind === 'sheet'
      ? -1
      : i.kind === 'device'
        ? params.length
        : i.kind === 'part'
          ? names.length
          : names.indexOf(i.name);
  out.sort((a, b) => rank(a) - rank(b));

  // The current of a source decides which of its nodes has to be the higher one.
  const currentOf = ({ currentSource }: SheetCheck): string[] => {
    const e = isLine(at) ? undefined : at.elements?.find(({ name }) => name === currentSource);
    return currentSource === undefined || !e ? [] : [String(e.value)];
  };

  // The requirements: one item for each id, so a check written twice under one id is one item,
  // which the finding that the id is doubled reaches.
  for (const r of res.checks) {
    if (out.some((i) => i.kind === 'requirement' && i.path.length === 0 && i.name === r.id))
      continue;
    // An operator the engine does not know: the check is not read, whatever its sides give, since
    // no meaning was written for it to be judged by.
    if (!CHECK_OPS.has(r.op)) {
      out.push({
        kind: 'requirement',
        path: [],
        name: r.id,
        status: 'failed',
        cause: {
          kind: 'not-read',
          data: {
            why: 'field',
            where: r.id,
            message: `check "${r.id}" has an operator the engine does not know`,
            entry: 'check',
            field: { name: 'op', value: r.op, problem: 'operator' },
          },
        },
      });
      continue;
    }
    if (r.status === 'pass' || r.status === 'amber') {
      out.push({
        kind: 'requirement',
        path: [],
        name: r.id,
        status: 'ok',
        attributes: {
          kind: 'requirement',
          lhs: r.lhsValue,
          rhs: r.rhsValue,
          margin: r.margin,
          marginPct: r.marginPct,
          narrow: r.status === 'amber',
          onLimit: r.margin === 0,
          hard: isHardCheck(r.kind),
        },
      });
      continue;
    }
    if (r.status === 'fail') {
      const [lhs, rhs] = sidesOf(r);
      const added = engineCheck(r.id, line);
      const required = added === REGION_CHECK_ID ? regionRequirement(line) : undefined;
      const own = checks.find((c) => c.id === r.id)?.unit;
      const sides = { lhs, rhs, unit: r.transistor === undefined ? own : 'V' };
      out.push({
        kind: 'requirement',
        path: [],
        name: r.id,
        status: 'failed',
        cause: failsCause({
          ...r,
          text: { lhs, op: r.op, rhs },
          // The check of a region requirement compares two voltages of the device.
          ...(required && isRegion(required.region)
            ? {
                unit: 'V',
                region: required.region,
                ...(r.byDefault ? { regionByDefault: true as const } : {}),
              }
            : added === MIN_WIDTH_CHECK_ID
              ? { unit: 'm', minWidth: true as const }
              : {
                  ...(r.transistor !== undefined ? { transistor: r.transistor } : {}),
                  ...(r.currentSource !== undefined ? { currentSource: r.currentSource } : {}),
                  ...(r.tableError !== undefined ? { tableError: r.tableError } : {}),
                  unit: isLine(at) ? checkUnit(placeOf(at), sides) : unitOfCheck(at, sides),
                }),
        }),
      });
      continue;
    }
    const ref: ItemRef = { kind: 'requirement', path: [], name: r.id };
    // A least headroom that gave no number: its limit has none, or a transistor that it covers.
    const least = leastHeadroomsOf(at).find((h) => h.id === r.id);
    if (least && r.transistor !== undefined) {
      const { id, min } = least;
      out.push(
        Number.isFinite(r.rhsValue)
          ? reading.onTransistor(ref, r.transistor.split(PATH_SEP))
          : reading.noNumber(ref, [min], () =>
              withSyntax(valueCause(id, id, min, res.warnings, reading), ref, at),
            ),
      );
      continue;
    }
    // A check that gave no number. One that the engine adds reads the device.
    const check = checks.find((c) => c.id === r.id);
    const added = engineCheck(r.id, line);
    const cause = (): Cause =>
      requirementCause(
        r,
        check,
        added === REGION_CHECK_ID,
        res.sizing?.ok === true,
        problemOf,
        reading,
      );
    out.push(
      added
        ? reading.onDevice(ref, cause)
        : reading.noNumber(ref, check ? [check.lhs, check.rhs, ...currentOf(check)] : [], cause),
    );
  }

  /** What the item waits for in the count of the statements, from each name that it reads. */
  const blockersOf = ({ kind, name }: Item): readonly Blocker[] => {
    const check = kind === 'requirement' ? checks.find((c) => c.id === name) : undefined;
    const read =
      kind === 'device' || engineCheck(name, line)
        ? ['W']
        : check
          ? [check.lhs, check.rhs].flatMap(namesOf)
          : [name];
    // A quantity of a part that is left out is no name of the result.
    const blockers = read.flatMap((n): readonly Blocker[] => {
      const wrong = place.tree.leftOutAt(place.path + n);
      return wrong ? [{ why: 'mistake', at: wrong }] : (res.waitsFor?.[n] ?? []);
    });
    return blockers.filter(
      ({ why, at }, i) => blockers.findIndex((b) => b.why === why && isSameEntry(b.at, at)) === i,
    );
  };
  const counted = place.tree.isFromFile
    ? out.map((i) =>
        i.status === 'withheld' ? { ...i, on: withBlockers(i.on, blockersOf(i)) } : i,
      )
    : out;
  return [...markAdvisory(at, counted), ...blockItems];
}

/** Dependencies with what the item waits for on the one that is the sheet whose statements do not
 *  determine it. */
const withBlockers = (on: readonly WithheldOn[], blockers: readonly Blocker[]): WithheldOn[] =>
  on.map((o) =>
    blockers.length &&
    o.frame !== 'design' &&
    ownSheet(o) &&
    (o.frame || o.cause === 'not-determined')
      ? { ...o, blockers }
      : o,
  );

/** Why an expression of a sheet or of a transistor is not read (expressionProblem). What a transistor
 *  states in the names of the sheet that holds it is read at its `place`. */
function problemIn(at: At, expr: string, place?: SheetPlace): ExpressionProblem | undefined {
  const sheet = isLine(at) ? smallSheetOf(at) : at;
  return sheet || !place
    ? expressionProblem(sheet, expr)
    : problemAt(place.tree, expr, place.path, false);
}

/** The attributes of an item that is ok and that reads lesser forms. */
const lesserForms = (
  kind: 'value' | 'device',
  notes: readonly FallbackNote[] = [],
): { attributes?: Attributes } => {
  const fallbacks = notes.map(({ quantity, missing, form }) => ({ quantity, missing, form }));
  return fallbacks.length ? { attributes: { kind, fallbacks } } : {};
};

const isRegion = (r: unknown): r is Region => r === 'saturation' || r === 'triode';

/**
 * The rule for an item that gives no number, over the names its expressions read: failed as not
 * defined where a name it reads is declared by no entry of the sheet; else withheld on the items it
 * reads that are not ok; else failed with the cause its own evaluation gives.
 */
function readerOf(
  sheet: At,
  res: SheetResult,
  { tree, path, stated }: SheetPlace,
  find: (ref: ItemRef) => Item | undefined,
): {
  undeclared: (expr: string) => string | undefined;
  /** That no entry declares `name`, with why where it or `other` reads a node. */
  notDefined: (
    name: string,
    other?: string,
  ) => Pick<CannotEvaluateData, 'name' | 'noMeaning'> & { why: 'not-defined' };
  evidence: (exprs: readonly string[]) => NoNumberEvidence;
  noNumber: (ref: ItemRef, exprs: readonly string[], cause: () => Cause) => Item;
  onDevice: (ref: ItemRef, cause: () => Cause) => Item;
  /** `ref`, a least headroom, without a number because the transistor at `path` gives no headroom. */
  onTransistor: (ref: ItemRef, path: readonly string[]) => Item;
  /** `ref` withheld on the equation that `expr` reads and that has no number, where there is one. */
  onEquation: (ref: ItemRef, expr: string | undefined) => Item | undefined;
} {
  /** What a name of the sheet stands for, and the blocks down to the place that has it. */
  const meaning = (n: string): NameMeaning & { blocks: string[] } => {
    const m = tree.meaning(n, path);
    return { ...m, blocks: m.at.path.slice(path.length).split(PATH_SEP).slice(0, -1) };
  };
  /** The part that a name is of, where it is not supported or left out. */
  const partOf = (n: string): UnsupportedPart | undefined =>
    isLine(sheet) ? undefined : unsupportedPart(sheet, splitProvide(n)?.[0]);
  // A name that a block provides and has no value for is declared: the block lists it.
  const declared = (n: string): boolean =>
    meaning(n).kind !== 'nothing' ||
    partOf(n) !== undefined ||
    meaning(n).blocks.length > 0 ||
    Object.hasOwn(res.values, n) ||
    Object.hasOwn(res.withheld ?? {}, n);
  /** The item the withheld map traces a name to: a search of this sheet, its device, or a
   *  block's device where it failed, else that block's sheet item. */
  const tracedBy = (n: string): Item | undefined => {
    const c = res.withheld?.[n];
    if (c === undefined) return undefined;
    const ref = refOfCause(sheet, res, c);
    const device = ref.path.length ? find({ ...ref, kind: 'device', name: OWN_DEVICE }) : undefined;
    return device && device.status !== 'ok' ? device : find(ref);
  };
  /** The item a name of this sheet's scope is: the param, the equation or the transistor that it
   *  stands for, else what the withheld map traces it to, else the item of the block that provides
   *  it. */
  const itemOfName = (n: string): Item | undefined => {
    const { kind, name, at, blocks } = meaning(n);
    const p = kind === 'param' && at.params.find((q) => q.name === name);
    const i = p
      ? find({ kind: paramKind(p), path: blocks, name })
      : kind === 'equation'
        ? find({ kind: 'value', path: blocks, name })
        : at.line &&
            (kind === 'device' ||
              (kind === 'nothing' && blocks.length) ||
              (kind === 'value' && isBeforeSizing(name)))
          ? find({ kind: 'device', path: blocks, name: OWN_DEVICE })
          : undefined;
    // A name that has no number though what it stands for has one is a quantity of the device.
    if (i && i.status !== 'ok') return i;
    if (kind === 'capacitance') return behindNode(n) ?? tracedBy(n);
    const block = splitProvide(n)?.[0];
    const part = partOf(n);
    if (part)
      return find(
        part.leftOut
          ? { kind: 'sheet', path: [], name: '' }
          : { kind: 'part', path: [], name: part.name },
      );
    return (
      tracedBy(n) ?? i ?? (block ? find({ kind: 'sheet', path: [block], name: '' }) : undefined)
    );
  };
  /** What leaves a capacitor of this sheet without a value, where it is on the node that `n` reads. */
  const behindNode = (n: string): Item | undefined => {
    const parts = res.calculated?.find((c) => c.name === n)?.parts ?? [];
    const here = parts.filter(
      (p) => !p.terminals && p.value === undefined && p.of === path + p.of.split(PATH_SEP).at(-1),
    );
    return here
      .flatMap((p) => namesOf(p.term))
      .filter((name) => name !== n)
      .map(itemOfName)
      .find((i) => i && i.status !== 'ok');
  };
  const dependency = (i: Item): WithheldOn =>
    i.status === 'failed'
      ? pointerTo(i)
      : i.status === 'withheld' && i.on[0]
        ? i.on[0]
        : { kind: i.kind, path: i.path, name: i.name, cause: 'cannot-evaluate' };
  // The line of a transistor in a sheet file is in the names of that sheet, not in those of its table.
  const around = isLine(sheet) && inNamesOfSheet(sheet) ? sheetOf(path.slice(0, -1)) : undefined;
  const undeclared = (expr: string): string | undefined =>
    around === undefined
      ? namesOf(expr).find((n) => !declared(n))
      : tree.undefinedIn(expr, around)[0];
  const has = (n: string): boolean => Number.isFinite(res.values[n]);
  /** The column that the table of a transistor lacks for the capacitance of a node, and the
   *  transistor. */
  const lackingOn = (n: string): { name: string; by: ItemRef } | undefined => {
    const of = res.calculated?.find((c) => c.name === n)?.parts.find((p) => p.lacks !== undefined);
    if (of?.lacks === undefined) return undefined;
    const at = of.of.startsWith(path) ? of.of.slice(path.length) : of.of;
    return { name: of.lacks, by: { kind: 'device', path: at.split(PATH_SEP), name: OWN_DEVICE } };
  };
  /** What a block or a transistor below this sheet reports, by the names down to it. */
  const blockIn = (names: readonly string[]): SheetBlockReport | undefined =>
    names.reduce<Pick<SheetBlockReport, 'blocks'> | undefined>(
      (at, name) => at?.blocks?.find((x) => x.name === name),
      res,
    ) as SheetBlockReport | undefined;
  /** The column a sized device's table lacks for the quantity `n` names, and for a block's device
   *  that device. */
  const lacking = (n: string): { name: string; by?: ItemRef } | undefined => {
    const { kind, name, blocks, at } = meaning(n);
    if (kind === 'capacitance') return lackingOn(n);
    // A read calculates a slope of gm, so a table lacks no column for it.
    if (SLOPES_OF_GM.has(name)) return undefined;
    if (!blocks.length) {
      if (kind !== 'device') return undefined;
      const column = res.sizing?.ok ? missingColumn(n, has) : undefined;
      return column === undefined ? undefined : { name: column };
    }
    if ((kind !== 'device' && kind !== 'nothing') || !blockIn(blocks)?.sizing?.ok) return undefined;
    // The sheet around a transistor of a sheet file has every quantity of it. Of another block, a sheet
    // has only what the block provides.
    const values = blocks.length > 1 ? blockIn(blocks.slice(0, -1))?.values : res.values;
    const isOf = (k: string): boolean =>
      isLine(at.at) && Number.isFinite(values?.[joinProvide(blocks.at(-1)!, k)]);
    const column = BASE_KEYS.has(name) || isLine(at.at) ? missingColumn(name, isOf) : undefined;
    return column === undefined
      ? undefined
      : { name: column, by: { kind: 'device', path: blocks, name: OWN_DEVICE } };
  };
  /** The end of its table that leaves the slope of gm that `n` names without a number. */
  const slopeEndOf = (n: string): CannotEvaluateData['slopeEnd'] => {
    const { kind, name, blocks } = meaning(n);
    if (!SLOPES_OF_GM.has(name) || (kind !== 'device' && kind !== 'nothing')) return undefined;
    const { sizing } = blockIn(blocks) ?? res;
    return sizing?.slopeEnd && sizing.vgs !== undefined
      ? { ...sizing.slopeEnd, vgs: sizing.vgs, device: blocks.join('.') }
      : undefined;
  };
  return {
    undeclared,
    notDefined: (name, other = name) => ({
      why: 'not-defined',
      name,
      ...tree.noMeaningIn([name, other], path),
    }),
    evidence: (exprs) => {
      const valuesIn = (x: string): Readonly<Record<string, number>> => stated?.(x) ?? res.values;
      const missingIn = (x: string): string[] => {
        const values = valuesIn(x);
        return namesOf(x).filter(
          (n) => !Number.isFinite(values[n]) && !(isConstantName(n) && !(n in values)),
        );
      };
      const missing = [...new Set(exprs.flatMap(missingIn))];
      for (const n of missing) {
        const slopeEnd = slopeEndOf(n);
        if (slopeEnd) return { why: 'not-finite', notFinite: [n], slopeEnd };
        const column = lacking(n);
        if (column) return { why: 'no-column', ...column };
      }
      if (missing.length) return { why: 'not-finite', notFinite: missing };
      for (const x of exprs) {
        const operation = noNumberIn(x, valuesIn(x));
        if (operation) return { why: 'not-finite', operation };
      }
      return { why: 'not-finite' };
    },
    noNumber: (ref, exprs, cause) => {
      if (exprs.some((x) => undeclared(x) !== undefined))
        return { ...ref, status: 'failed', cause: cause() };
      const on: WithheldOn[] = [];
      for (const x of exprs)
        for (const n of namesOf(x)) {
          const i = itemOfName(n);
          if (
            i &&
            i.status !== 'ok' &&
            !on.some(
              (o) =>
                o.name === i.name && o.kind === i.kind && o.path.join('.') === i.path.join('.'),
            )
          )
            on.push(dependency(i));
        }
      return on.length
        ? { ...ref, status: 'withheld', on }
        : { ...ref, status: 'failed', cause: cause() };
    },
    onEquation: (ref, expr) => {
      const i = namesOf(expr)
        .filter((n) => meaning(n).kind === 'equation')
        .map(itemOfName)
        .find((x) => x && x.status !== 'ok');
      return i && { ...ref, status: 'withheld', on: [dependency(i)] };
    },
    onDevice: (ref, cause) => {
      const d = find({ kind: 'device', path: [], name: OWN_DEVICE });
      return d && d.status !== 'ok'
        ? { ...ref, status: 'withheld', on: [dependency(d)] }
        : { ...ref, status: 'failed', cause: cause() };
    },
    // The region check of the transistor says why. One that is not calculated has none: a block on the
    // way to it says why, or the transistor itself.
    onTransistor: (ref, path) => {
      const region = find({ kind: 'requirement', path, name: REGION_CHECK_ID });
      if (region?.status === 'withheld') return { ...ref, status: 'withheld', on: region.on };
      const data =
        region?.status === 'failed' && region.cause.kind === 'cannot-evaluate'
          ? region.cause.data
          : undefined;
      if (data?.region) {
        const of = { ...data.region, device: path.join(PATH_SEP), headroom: true as const };
        const cause: Cause = {
          kind: 'cannot-evaluate',
          data: { ...data, name: ref.name, region: of },
        };
        return { ...ref, status: 'failed', cause };
      }
      const block = path
        .map((_, k) => find({ kind: 'sheet', path: path.slice(0, k + 1), name: '' }))
        .find((i) => i && i.status !== 'ok');
      return { ...ref, status: 'withheld', on: block ? [dependency(block)] : [] };
    },
  };
}

/** What leaves a named result of a run without a value: the item it waits on, or its own item where
 *  that failed. For a value that a block provides (`bias__vgs`, or `bias__in__vgs` from a block
 *  inside it), its item in the block, else the device or the sheet item of the innermost block that
 *  has one without an answer. Undefined where no item says why. */
export function noValueOn(items: readonly Item[], name: string): WithheldOn | undefined {
  const parts = name.split(PROVIDE_SEP);
  // The sheet that holds the name, then each block on the way in to the one that calculates it.
  const levels = parts.map((_, k) => {
    const path = parts.slice(0, k).join('.');
    return {
      inside: items.filter((i) => i.path.join('.') === path),
      own: parts.slice(k).join(PROVIDE_SEP),
    };
  });
  const first = (test: (i: Item, own: string) => boolean, of = levels): Item | undefined =>
    of.flatMap((l) => l.inside.filter((i) => test(i, l.own)))[0];
  const open = (kind: Item['kind']) => (i: Item) => i.kind === kind && i.status !== 'ok';
  const item =
    first((i, own) => i.name === own && i.kind !== 'requirement') ??
    levels
      .slice(1)
      .reverse()
      .map((l) => first(open('device'), [l]) ?? first(open('sheet'), [l]))
      .find((i) => i);
  if (item?.status === 'withheld') return item.on[0];
  return item?.status === 'failed' ? pointerTo(item) : undefined;
}

/** Why a result has no number for one of its names, in one sentence, such as "Not calculated, because
 *  gm/ID of M1 is left to set." Undefined where no item of the list says why. */
export function noValueText(items: readonly Item[], name: string): string | undefined {
  const own = items.find((i) => !i.path.length && i.name === name && i.kind === 'value');
  if (own?.status === 'failed') return rowReason(own, items);
  const on = noValueOn(items, name);
  return on && lineText(t`Not calculated, because ${withheldClause(on)}.`);
}

/** The list with each of this sheet's withheld items, and each of its blocks' own sheet items,
 *  pointing at the item its withheld name traces back to, once every item and finding is in the
 *  list: a search, the device, or an item of a block. A block's other items were pointed when its
 *  list was made. `path` is where the sheet stands in the circuit. */
export const resolveWithheld = (list: readonly Item[], path: string): Item[] => {
  const items = list.map((i) => onWhatStoppedIt(i, list));
  return onWhatHoldsWait(resolveIn(items, path));
};

/** A hold gives no number because of the item it reads. Where that item itself waits on another,
 *  the hold's record names that other, so a reader is told the cause and not a consequence of it.
 *  Another hold is not that cause: the item may wait on this very hold, and two holds may wait on
 *  each other, so the record then keeps the item that the hold reads. */
const onWhatHoldsWait = (items: readonly Item[]): Item[] => {
  const failedHold = (i: Item | undefined): boolean =>
    i?.status === 'failed' && i.cause.kind === 'cannot-evaluate' && !!i.cause.data.hold;
  const itemOf = (r: ItemRef): Item | undefined =>
    items.find((x) => x.kind === r.kind && fullName(x) === fullName(r));
  return items.map((i) => {
    if (i.status !== 'failed' || i.cause.kind !== 'cannot-evaluate' || !i.cause.data.hold) return i;
    const read = i.cause.data.by && itemOf(i.cause.data.by);
    const cause =
      read?.status === 'withheld' ? read.on.find((r) => !failedHold(itemOf(r))) : undefined;
    if (!cause) return i;
    const { kind, path, name } = cause;
    const data = { ...i.cause.data, by: { kind, path, name } };
    return { ...i, cause: { kind: 'cannot-evaluate', data } };
  });
};

/** A search that nothing of its range evaluates, stopped by an item that failed in the final
 *  list, is withheld on that item: the failure is that item's, counted once. One stopped by an
 *  item that is itself withheld stays failed, since that item may be waiting on this very search. */
function onWhatStoppedIt(i: Item, list: readonly Item[]): Item {
  if (i.kind !== 'search' || i.status !== 'failed' || i.cause.kind !== 'cannot-evaluate') return i;
  const at = i.cause.data.unevaluable?.at;
  const by =
    at && at.where !== 'one-point' ? (unloadedAtEach(at, list) ?? i.cause.data.by) : undefined;
  // A requirement stops nothing from evaluating: a search is never withheld on one.
  if (!by || by.kind === 'requirement') return i;
  const target = list.find(
    (x) => x.status === 'failed' && fullName(x) === fullName(by) && x.kind === by.kind,
  );
  if (!target || target.status !== 'failed' || fullName(target) === fullName(i)) return i;
  return {
    kind: i.kind,
    path: i.path,
    name: i.name,
    status: 'withheld',
    on: [pointerTo(target)],
  };
}

/** The first block with no table that fails at every value a search tried, in a range where nothing
 *  evaluates. No trial value changes it, so it is what stops the search, whatever else fails at one
 *  of the values. */
const unloadedAtEach = (at: UnevaluableAt, list: readonly Item[]): ItemRef | undefined =>
  at.where === 'nowhere' && at.points.length
    ? list.find(
        (x) =>
          x.status === 'failed' &&
          x.cause.kind === 'not-read' &&
          x.cause.data.device !== undefined &&
          at.points.every((p) =>
            p.failed?.some((f) => f.ref.kind === x.kind && fullName(f.ref) === fullName(x)),
          ),
      )
    : undefined;

const resolveIn = (items: readonly Item[], path: string): Item[] =>
  items.map((i) =>
    i.status === 'withheld' &&
    (i.path.length === 0 ||
      (i.kind === 'sheet' && i.path.length === 1) ||
      // An item of a block or of a transistor can wait on one outside it, such as a node voltage or
      // another transistor.
      i.on.some((o) => o.frame === 'parent' || o.path[0] !== i.path[0]))
      ? {
          ...i,
          on: distinct(
            i.on.flatMap((o) => withBlockers([resolveOn(items, o, path)], o.blockers ?? [])),
          ),
        }
      : i,
  );

/** Dependencies once each: several names an item reads can trace back to one failed item. */
const distinct = (on: readonly WithheldOn[]): WithheldOn[] =>
  on.filter(
    (o, k) =>
      on.findIndex(
        (p) => p.kind === o.kind && fromOf(p) === fromOf(o) && fullName(p) === fullName(o),
      ) === k,
  );

/** What an item outside the block is called in the top sheet (WithheldOn). */
const fromOf = (o: WithheldOn): string | undefined => (o.frame === 'parent' ? o.from : undefined);

/** The full name of an item: its blocks' path and its own name, joined by dots. */
const fullName = (r: ItemRef): string => [...r.path, r.name].filter(Boolean).join('.');

/** A dependency resolved against the full list: the item whose full name is the one the withheld
 *  name traced back to, a failed one first, with its cause. Kept as it was where none is. */
function resolveOn(items: readonly Item[], o: WithheldOn, path: string, depth = 0): WithheldOn {
  const from = fromOf(o);
  if (from !== undefined && !from.startsWith(path)) return o;
  const name = from?.slice(path.length) ?? fullName(o);
  const hits = items.filter((i) => fullName(i) === name);
  const hit = hits.find((i) => i.status === 'failed') ?? hits[0];
  if (!hit) return o;
  const ref = { kind: hit.kind, path: hit.path, name: hit.name };
  if (hit.status === 'failed') return pointerTo(hit);
  // A withheld item: what it waits on, resolved in turn, as the parent names it. A chain is
  // followed as far as the list goes, never round a loop.
  if (hit.status === 'withheld' && hit.on[0] && fullName(hit.on[0]) !== name) {
    // An item of this sheet waits on the sheet around it, whose items are not in this list.
    const [on] = hit.on;
    const isNamed = fromOf(on) !== undefined;
    if (!hit.path.length && on.frame === 'parent' && !isNamed) return on;
    const { frame: _frame, inputs: _inputs, ...next } = on as WithheldOn & { inputs?: unknown };
    if (depth >= items.length) return on;
    return resolveOn(items, isNamed ? on : (next as WithheldOn), path, depth + 1);
  }
  // A block whose own sheet item is not failed: the first failed item inside it, other than a
  // requirement that fails, which withholds nothing. What waits on the sheet above waits on none of them.
  if (hit.kind === 'sheet' && !(ownSheet(o) && o.frame === 'parent')) {
    const inside = items.find(
      (i) =>
        i.status === 'failed' &&
        i.cause.kind !== 'fails' &&
        i.path.length >= hit.path.length &&
        hit.path.every((p, k) => i.path[k] === p),
    );
    if (inside && inside.status === 'failed') return pointerTo(inside);
  }
  return o.frame !== undefined ? o : { ...ref, cause: o.cause };
}

/** What an expression that gives no number reads (readerOf). */
type Reading = Pick<ReturnType<typeof readerOf>, 'undeclared' | 'notDefined' | 'evidence'>;

/** What leaves an expression without a number where every item it reads is ok, as data: a column
 *  the table of a device it reads lacks, the names it reads that have no number, with the end of the
 *  table where that leaves a slope of gm without one, or the operation inside it that gives none. */
type NoNumberEvidence = Pick<
  CannotEvaluateData,
  'why' | 'by' | 'notFinite' | 'slopeEnd' | 'operation'
> & {
  readonly name?: string;
};

/** The first column a table lacks among those the quantity `key` is read from: itself, for a stored
 *  quantity, or one its definition reads. Undefined where the table holds them all. */
function missingColumn(key: string, has: (name: string) => boolean): string | undefined {
  if (BASE_KEYS.has(key)) return has(key) ? undefined : key;
  const form = DERIVED_FORMS.get(key)?.[0];
  for (const n of form?.compiled.names ?? []) {
    const column = missingColumn(n, has);
    if (column !== undefined) return column;
  }
  return undefined;
}

/** Why an equation, a param that its relation gives or the limit of a least headroom has no number, from
 *  what the evaluation of `expr` found: a syntax error, a name it reads that no entry declares (that
 *  name, as data), or what leaves it without a number. `where` is what the evaluation calls it. */
function valueCause(
  where: string,
  name: string,
  expr: string,
  warnings: readonly QAWarning[],
  reading: Reading,
): Cause {
  const parse = warnings.find((w) => w.severity === 'error' && w.location === where);
  if (parse)
    return { kind: 'cannot-evaluate', data: { why: 'syntax', name, reason: parse.message } };
  const undeclared = reading.undeclared(expr);
  if (undeclared !== undefined)
    return { kind: 'cannot-evaluate', data: { reason: '', ...reading.notDefined(undeclared) } };
  const nonFinite = warnings.find((w) => w.rule === 'sheet-nonfinite' && w.location === name);
  return {
    kind: 'cannot-evaluate',
    data: { name, reason: nonFinite?.message ?? '', ...reading.evidence([expr]) },
  };
}

/** Why a check gives no number: which side gave none; where a side does not parse, the first such
 *  side and where it stops; where a side reads a name that no entry declares, that name; and for the
 *  check of a region requirement (`ofRegion`), what left it without two numbers. `check` is what the
 *  sheet writes, absent for a check that the engine adds. */
function requirementCause(
  r: { id: string; lhsValue: number; rhsValue: number; detail?: string; byDefault?: true },
  check: SheetCheck | undefined,
  ofRegion: boolean,
  sized: boolean,
  problemOf: (expr: string) => ExpressionProblem | undefined,
  reading: Reading,
): Cause {
  const l = Number.isFinite(r.lhsValue);
  const rr = Number.isFinite(r.rhsValue);
  const side = !l && !rr ? 'both' : !l ? 'lhs' : !rr ? 'rhs' : undefined;
  const sides = {
    lhs: check ? reading.undeclared(check.lhs) : undefined,
    rhs: check ? reading.undeclared(check.rhs) : undefined,
  };
  const undeclared = sides.lhs ?? sides.rhs;
  // The check of a region requirement: what left it without two numbers.
  const region = ofRegion
    ? {
        device: OWN_DEVICE,
        missing: !sized ? ('device' as const) : !l ? ('vds' as const) : ('vdsat' as const),
        ...(r.byDefault ? { byDefault: true as const } : {}),
      }
    : undefined;
  const failing = check ? [...(l ? [] : [check.lhs]), ...(rr ? [] : [check.rhs])] : [];
  for (const at of ['lhs', 'rhs'] as const) {
    const expression = check && !region ? check[at] : undefined;
    const syntax =
      expression === undefined
        ? undefined
        : expression.trim()
          ? problemOf(expression)
          : { expression, problem: 'empty' };
    if (expression !== undefined && syntax)
      return {
        kind: 'cannot-evaluate',
        data: {
          why: 'syntax',
          name: r.id,
          reason: r.detail ?? '',
          side: at,
          syntax,
        },
      };
  }
  return {
    kind: 'cannot-evaluate',
    data: {
      name: r.id,
      reason: r.detail ?? '',
      ...(undeclared !== undefined
        ? reading.notDefined(undeclared, sides.rhs)
        : region || !failing.length
          ? { why: 'not-finite' as const }
          : reading.evidence(failing)),
      ...(side ? { side } : {}),
      ...(sides.lhs || sides.rhs
        ? {
            sides: {
              ...(sides.lhs ? { lhs: sides.lhs } : {}),
              ...(sides.rhs ? { rhs: sides.rhs } : {}),
            },
          }
        : {}),
      ...(region ? { region } : {}),
    },
  };
}

/** Why a device did not size: read beyond its table, a table that lacks what it needs, or
 *  anything else the sizer said. `expression` is what the sheet states of the quantity that the sizer
 *  names. */
function deviceCause(
  s: SizingReport | undefined,
  expression: string | undefined,
  problemOf: (expr: string) => ExpressionProblem | undefined,
  reading: Reading,
  place: SheetPlace,
): Cause {
  if (s?.loop)
    return { kind: 'not-determined', data: { why: 'loop', names: s.loop, message: s.error ?? '' } };
  // No table to size on, for a reason the caller named: the device and its fix, as a block's.
  if (s?.unresolved)
    return {
      kind: 'not-read',
      data: {
        why: 'field',
        where: 'givens',
        message: s.error ?? '',
        device: {
          binding: '',
          ...s.unresolved,
          // The circuit of a sheet file is made of transistors, and each one is a level of its own.
          ...(place.tree.isFromFile && place.path ? { isTransistor: true as const } : {}),
        },
      },
    };
  if (s?.outside?.length) {
    const o = s.outside[0];
    return { kind: 'outside-table', data: { ...o, ...setBy(o.quantity, place) } };
  }
  // A table that does not sweep an axis the givens ask for: the refusal is the error, whatever
  // else the givens still leave to declare.
  if (s?.unswept?.length)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'no-sweep',
        name: s.unswept.join(', '),
        reason: s.error ?? '',
        ...(s.gaps ? { gaps: s.gaps } : {}),
        ...(s.bySimplification ? { bySimplification: true as const } : {}),
      },
    };
  if (s?.needs?.length)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'no-bias',
        name: s.needs.join(', '),
        reason: s.error ?? '',
        ...(s.gaps ? { gaps: s.gaps } : {}),
      },
    };
  if (s?.notPositive)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'not-finite',
        name: s.notPositive.quantity,
        reason: s.error ?? '',
        sizing: s.notPositive,
      },
    };
  const reason = s?.error ?? 'the device was not sized';
  if (s?.given !== undefined && expression !== undefined) {
    const given = { quantity: s.given, expression };
    const syntax = problemOf(expression);
    const undeclared = syntax ? undefined : reading.undeclared(expression);
    return {
      kind: 'cannot-evaluate',
      data: syntax
        ? { why: 'syntax', name: s.given, reason, given, syntax }
        : undeclared !== undefined
          ? { reason, given, ...reading.notDefined(undeclared) }
          : { name: s.given, reason, ...reading.evidence([expression]), given },
    };
  }
  if (s?.given !== undefined && s.unread) {
    const given = { quantity: s.given, expression: '' };
    const data = { why: 'not-finite', name: s.given, reason, given, notFinite: s.unread } as const;
    return { kind: 'cannot-evaluate', data };
  }
  return { kind: 'cannot-evaluate', data: { why: 'not-finite', name: 'givens', reason } };
}

/** What sets the quantity that the device of a sheet was sized at, as its item records it. */
function setBy(
  quantity: string,
  { tree, path }: SheetPlace,
): Pick<OutsideTableData, 'setBy' | 'setAbove' | 'nodes'> {
  const lv = tree.levels.get(path);
  const { typed, nodes = [] } = lv ? setterOf(tree, lv, quantity) : {};
  if (lv && typed) {
    const above = chainOf(lv).length - chainOf(typed.at).length;
    return { setBy: typed.param, ...(above ? { setAbove: above } : {}) };
  }
  const moved = [...new Set(nodes)].filter((w) => w !== GROUND);
  return moved.length ? { nodes: moved } : {};
}

/** The kind of a param's item: a search where one finds the value or a statement holds it. */
export const paramKind = (p: SheetVar): 'search' | 'value' =>
  solvedRelation(p) || p.hold ? 'search' : 'value';

/** The item a finding's `location` names: a path of block names through the sheet, then an entry of
 *  the sheet it reaches — a param, an equation, a check, its device (`givens`) — or the sheet. */
function locate(sheet: At | undefined, location: string | undefined): ItemRef {
  // Where an expression is named as the evaluation names it: `equation "x"`, `check "c" lhs`,
  // `given vds`. A param is named so where its own relation or an expression gives it.
  const quoted = /^(?<at>(?:[^."]+\.)*)(?<kind>param|equation|check|block) "(?<name>[^"]+)"/.exec(
    location ?? '',
  )?.groups;
  if (quoted) {
    const path = quoted.at.split('.').filter(Boolean);
    // What a parent sets for a block is about the block.
    if (quoted.kind === 'block') return { kind: 'sheet', path: [...path, quoted.name], name: '' };
    if (quoted.kind !== 'param')
      return { kind: quoted.kind === 'check' ? 'requirement' : 'value', path, name: quoted.name };
    const at = sheet && sheetIn(sheet, path);
    const p = at && placeOf(at).params.find((x) => x.name === quoted.name);
    return { kind: p ? paramKind(p) : 'search', path, name: quoted.name };
  }
  const given = /^((?:[^."]+\.)*)given /.exec(location ?? '');
  if (given) return { kind: 'device', path: given[1].split('.').filter(Boolean), name: 'givens' };
  // A block with no name: its own sheet item, under the empty name, holds what is wrong with it.
  if (location === 'blocks' && sheet && placeOf(sheet).members.some((m) => !m.name?.trim()))
    return { kind: 'sheet', path: [''], name: '' };
  const parts = (location ?? '').split('.').filter(Boolean);
  const path: string[] = [];
  const above = parts.slice(0, -1);
  if (sheet && isPart(sheetIn(sheet, above), parts.at(-1)))
    return { kind: 'part', path: above, name: parts.at(-1)! };
  let below = sheet;
  let at = below && placeOf(below);
  for (;;) {
    const member = at?.members.find((m) => parts.length && m.name === parts[0]);
    if (!member) break;
    path.push(parts.shift() as string);
    below = openedOf(member);
    at = below && placeOf(below);
  }
  const name = parts.join('.');
  if (!name || !at) return { kind: 'sheet', path, name: '' };
  if (name === 'givens') return { kind: 'device', path, name: 'givens' };
  const p = at.params.find((x) => x.name === name);
  if (p) return { kind: paramKind(p), path, name };
  if (at.equations.some((e) => e.name === name)) return { kind: 'value', path, name };
  if (at.checks.some((c) => c.id === name)) return { kind: 'requirement', path, name };
  if (below && leastHeadroomsOf(below).some((h) => h.id === name))
    return { kind: 'requirement', path, name };
  return { kind: 'sheet', path, name: '' };
}

/**
 * The entry that an item is about, as the lines of a sheet file name it. What a transistor gives or must
 * reach is about the transistor. Undefined for the sheet itself, and for an entry that is not there.
 */
export function entryOfItem(
  sheet: LinedSheet,
  { kind, path, name }: ItemRef,
): LineEntry | undefined {
  let [at, within] = [sheet, ''];
  for (const [i, part] of path.entries()) {
    const member = membersOf(at).find((m) => m.name === part);
    if (!member) return undefined;
    if (isLine(member)) return { sheet: within, list: 'transistors', name: part };
    if (!member.doc || (kind === 'sheet' && i === path.length - 1))
      return { sheet: within, list: 'blocks', name: part };
    [at, within] = [member.doc, `${within}${part}${PATH_SEP}`];
  }
  if (kind === 'sheet' || kind === 'device') return undefined;
  if (kind === 'part')
    return unsupportedPart(at, name) ? { sheet: within, list: 'elements', name } : undefined;
  if (kind === 'requirement') {
    if (at.checks.some((c) => c.id === name)) return { sheet: within, list: 'checks', name };
    const least = leastHeadroomsOf(at).find((h) => h.id === name);
    if (!least) return undefined;
    return least.of
      ? { sheet: within, list: 'transistors', name: least.of.name, key: 'headroom' }
      : { sheet: within, list: 'headroom', name: '' };
  }
  const list = (['params', 'equations'] as const).find((k) => at[k].some((x) => x.name === name));
  return list && { sheet: within, list, name };
}

/** The problems the netlist check raises on one placement of a part. */
const ON_A_PLACEMENT: ReadonlySet<NetlistAbout['problem']> = new Set([
  'placement',
  'short',
  'diode-flag',
]);

/** The item a finding of the netlist check names by what it is about: the sheet's own device, or
 *  a selector param of the sheet. Undefined where it names neither. */
function aboutRef(sheet: At | undefined, w: QAWarning): ItemRef | undefined {
  const a = netlistOf(w);
  if (!a || !sheet) return undefined;
  const { params, line } = placeOf(sheet);
  // A finding the netlist check raises on a placement (a placement that is not well formed, a
  // drain and source on one wire, a diode flag its wires contradict) is a finding of the netlist
  // of the sheet that writes the placement: on that sheet's own item, its location less the last
  // segment (`nodes` for the sheet's own device, the block's name for a part it composes). The
  // part's own item is not failed by it.
  if (ON_A_PLACEMENT.has(a.problem))
    return { kind: 'sheet', path: (w.location ?? '').split('.').slice(0, -1), name: '' };
  // A selector the table contradicts is on its own item; where its value is not +1 or -1 that item
  // holds the finding that its entry is not well formed, and the contradiction is on the sheet.
  if (a.param) {
    const p = Array.isArray(params) ? params.find((q) => q.name === a.param) : undefined;
    if (p && (p.value === 1 || p.value === -1))
      return { kind: paramKind(p), path: [], name: p.name };
    if (p) return undefined;
  }
  if (a.devices?.length === 1 && a.devices[0] === 'givens' && line)
    return { kind: 'device', path: [], name: 'givens' };
  return undefined;
}

/** What a finding says it is about, by kind. */
const netlistOf = (w: QAWarning): NetlistAbout | undefined => {
  if (w.about?.kind !== 'netlist') return undefined;
  const { kind: _kind, ...n } = w.about;
  return n;
};
const decisionOf = (w: QAWarning): Extract<FindingAbout, { kind: 'decision' }> | undefined =>
  w.about?.kind === 'decision' ? w.about : undefined;
const entryOf = (w: QAWarning): EntryAbout | undefined =>
  w.about?.kind === 'entry' ? w.about : undefined;

/** How the table below reads a finding: the cause it gives, or why a rule never reaches it. */
type FindingRead =
  | ((w: QAWarning, ref: ItemRef, stage: { stage?: 'validation' }) => Cause)
  | 'covered'
  | 'never-an-error';

/** A field of an entry that is not well formed: the entry it names cannot be read, and the rule
 *  says what kind of entry it is; the field and its value as written, where the finding holds
 *  them. */
const entryNotWellFormed =
  (entry: NonNullable<NotReadData['entry']>) =>
  (w: QAWarning, _ref: ItemRef, stage: { stage?: 'validation' }): Cause => ({
    kind: 'not-read',
    data: {
      why: 'field',
      where: w.location ?? '',
      message: w.message,
      entry,
      ...fieldOf(w),
      ...stage,
    },
  });

/** The field a finding says is not well formed, as an item's cause holds it. */
const fieldOf = (w: QAWarning): { field?: NonNullable<NotReadData['field']> } => {
  const e = entryOf(w);
  if (!e) return {};
  const { kind: _kind, field, ...rest } = e;
  return { field: { name: field, ...rest } };
};

/** For each of `names` that more than one statement of the sheet sets: the fields that set it. */
function twiceStatements(
  sheet: At | undefined,
  names: readonly string[],
): { name: string; fields: RelationField[] }[] {
  const written = sheet && placeOf(sheet).params;
  const params = Array.isArray(written) ? (written as readonly SheetVar[]) : [];
  return names.flatMap((name) => {
    const p = params.find((q) => q?.name === name);
    if (!p) return [];
    const fields = (['designConstraint', 'solveFor', 'hold'] as const).filter(
      (f) => p[f] !== undefined,
    );
    return fields.length > 1 ? [{ name, fields }] : [];
  });
}

/** A syntax error's cause with the expression and where the parser refuses it, read from the
 *  entry of the sheet that the item names. Any other cause as it is. */
function withSyntax(cause: Cause, ref: ItemRef, sheet: At | undefined): Cause {
  if (cause.kind !== 'cannot-evaluate' || cause.data.why !== 'syntax' || ref.path.length || !sheet)
    return cause;
  const { checks, equations, params } = placeOf(sheet);
  const sources =
    ref.kind === 'requirement'
      ? [
          ...checks.filter((c) => c.id === ref.name).flatMap((c) => [c.lhs, c.rhs]),
          ...leastHeadroomsOf(sheet).flatMap((h) => (h.id === ref.name ? [h.min] : [])),
        ]
      : [
          ...equations.filter((e) => e.name === ref.name).map((e) => e.expr),
          ...(params as readonly LinedVar[]).flatMap((p) => (p.name === ref.name ? [p.expr] : [])),
        ];
  for (const expression of sources) {
    if (typeof expression !== 'string') continue;
    const syntax = problemIn(sheet, expression);
    if (syntax) return { ...cause, data: { ...cause.data, syntax } };
  }
  return cause;
}

/** A cause with the statements of a value that more than one statement sets, where the sheet
 *  shows them. Any other cause as it is. */
export function withStatements(cause: Cause, sheet: At | undefined): Cause {
  if (cause.kind !== 'not-determined' || cause.data.why !== 'decision-twice') return cause;
  const statements = twiceStatements(sheet, cause.data.names);
  return statements.length ? { ...cause, data: { ...cause.data, statements } } : cause;
}

/** A finding that the sheet's statements leave a value without one decision, or with two. */
const decisionCause = (
  w: QAWarning,
  d: Extract<FindingAbout, { kind: 'decision' }>,
  stage: { stage?: 'validation' },
): Cause => ({
  kind: 'not-determined',
  data: {
    ...(d.decision === 'unmoved'
      ? { structure: structureProblems(d.names.map(undeterminedBy)) }
      : {}),
    why:
      d.decision === 'twice'
        ? 'decision-twice'
        : d.decision === 'range'
          ? 'range-missing'
          : d.decision === 'unmoved'
            ? 'under'
            : 'decision-missing',
    names: d.names,
    message: w.message,
    ...(d.sizes ? { sizes: d.sizes } : {}),
    ...(d.missing ? { missing: d.missing } : {}),
    ...stage,
  },
});

/**
 * The cause each rule's error finding gives the item it is about. One entry for every rule the
 * sheet's validation and evaluation raise, and no default: a rule added without an entry fails
 * the test that reads the rules from the source. A rule whose findings are only warnings or notes
 * never reaches here; a rule whose errors already have their item is covered where it is raised.
 */
export const FINDING_CAUSES: Readonly<Record<string, FindingRead>> = {
  // A key that the format does not read is on what holds it: the sheet, a block or a param.
  'sheet-format': (w, ref, stage) => ({
    kind: 'not-read',
    data: {
      why: 'format',
      where: w.location ?? '',
      message: w.message,
      ...fieldOf(w),
      ...(entryOf(w) && (ref.kind !== 'sheet' || ref.path.length)
        ? { entry: ref.kind === 'sheet' ? ('block' as const) : ('param' as const) }
        : {}),
      ...stage,
    },
  }),
  'sheet-ref': (w, _ref, stage) => ({
    kind: 'not-read',
    data: {
      why: 'reference',
      where: w.location ?? '',
      message: w.message,
      ...fieldOf(w),
      ...stage,
    },
  }),
  'sheet-parse': (w, ref, stage) =>
    ref.kind === 'value' || ref.kind === 'requirement'
      ? { kind: 'cannot-evaluate', data: { why: 'syntax', name: ref.name, reason: w.message } }
      : entryNotWellFormed('expression')(w, ref, stage),
  'sheet-param': (w, ref, stage) => {
    const d = decisionOf(w);
    return d ? decisionCause(w, d, stage) : entryNotWellFormed('param')(w, ref, stage);
  },
  'sheet-dc-inputs': (w, ref, stage) =>
    decisionOf(w)
      ? decisionCause(w, decisionOf(w)!, stage)
      : ref.kind === 'sheet' && ref.path.length === 0
        ? {
            kind: 'not-determined',
            data: {
              why: 'assumed-level',
              names: w.location ? [w.location] : [],
              message: w.message,
              ...stage,
            },
          }
        : entryNotWellFormed('param')(w, ref, stage),
  // A finding of the netlist check about wires or devices is on the device it names, where that
  // is the sheet's own, or a selector the table contradicts; on the sheet otherwise, with the
  // wires in `names`. Without them, one located at a param is about the param's own entry: an
  // axis-sign selector whose value or convention is not one it may take.
  'sheet-nodes': (w, ref, stage) => {
    const n = netlistOf(w);
    if (!n && (ref.kind === 'value' || ref.kind === 'search'))
      return entryNotWellFormed('selector')(w, ref, stage);
    const finding: NetlistAbout = n ?? {
      problem: 'other',
      ...(w.location ? { where: w.location } : {}),
      said: w.message,
    };
    return {
      kind: 'not-determined',
      data: {
        why: 'netlist',
        names: netlistNames([finding]),
        message: w.message,
        netlist: [finding],
        ...stage,
      },
    };
  },
  'sheet-range': entryNotWellFormed('range-end'),
  'sheet-block': entryNotWellFormed('block'),
  'sheet-check': entryNotWellFormed('check'),
  'sheet-tol': entryNotWellFormed('tolerance'),
  'sheet-givens': entryNotWellFormed('device'),
  'sheet-simplification': entryNotWellFormed('simplification'),
  // Errors that already have their item, written where they were raised: a failed search, an
  // equation that gives no number, a block whose values from its parent did not resolve.
  'sheet-solve': 'covered',
  'sheet-nonfinite': 'covered',
  'sheet-block-param': 'covered',
  'sheet-structure': 'covered',
  'sheet-array': 'never-an-error',
  'sheet-assumption': 'never-an-error',
  'sheet-collision': 'never-an-error',
  'sheet-find': 'covered',
  'sheet-eval': 'never-an-error',
  'sheet-follow-on': 'never-an-error',
  'sheet-ideal-current': 'never-an-error',
  'sheet-ideal-bias': 'never-an-error',
  'sheet-typed-read': 'never-an-error',
  'sheet-kept-number': 'never-an-error',
  'sheet-noise-form': 'never-an-error',
  'sheet-passthrough': 'never-an-error',
  'sheet-imposed': 'never-an-error',
  'sheet-other-value': 'never-an-error',
  'sheet-selector': 'never-an-error',
  'sheet-polarity': 'never-an-error',
  'sheet-polarity-bound': 'never-an-error',
  'sheet-mixed-process': 'never-an-error',
  'sheet-finger-width': 'never-an-error',
  'sheet-display-unit': 'never-an-error',
  'sheet-provide': 'never-an-error',
  'sheet-provide-coverage': 'never-an-error',
  'sheet-table-temperature': 'never-an-error',
  'sheet-source-voltage': 'never-an-error',
  'sheet-operating-points': 'never-an-error',
  'sheet-channel-capacitance': 'never-an-error',
  'sheet-node-capacitance': 'never-an-error',
  'sheet-flicker-slope': 'never-an-error',
  'sheet-gm-slope': 'never-an-error',
  'sheet-undeclared': 'never-an-error',
  'sheet-units': 'never-an-error',
};

/** The cause an error finding gives the item it is about, by its rule (FINDING_CAUSES). */
/** The causes of the findings the table calls covered, for a list no evaluation made (withFindings,
 *  `uncovered`): a block override of a name its sheet does not have reads as the block entry's
 *  field, as the evaluation gives it. */
const UNCOVERED: Readonly<
  Record<string, (w: QAWarning, ref: ItemRef, stage: { stage?: 'validation' }) => Cause>
> = {
  'sheet-block-param': entryNotWellFormed('block'),
};
const stageOf = (mode: 'evaluation' | 'validation'): { stage?: 'validation' } =>
  mode === 'validation' ? { stage: 'validation' } : {};
/** A finding no rule reads: the item it names fails, with the rule as data. */
const fallbackCause = (w: QAWarning, _ref: ItemRef, stage: { stage?: 'validation' }): Cause => ({
  kind: 'not-read',
  data: { why: 'field', where: w.location ?? '', message: w.message, rule: w.rule, ...stage },
});

function findingCause(w: QAWarning, ref: ItemRef, mode: 'evaluation' | 'validation'): Cause {
  const stage = mode === 'validation' ? { stage: 'validation' as const } : {};
  const read = FINDING_CAUSES[w.rule];
  // A rule the table does not list: the item it names fails, with the rule as data. The test of
  // the table fails the build before this is reached; the evaluator never throws.
  if (typeof read !== 'function')
    return {
      kind: 'not-read',
      data: { why: 'field', where: w.location ?? '', message: w.message, rule: w.rule, ...stage },
    };
  return read(w, ref, stage);
}

/** The names a list of netlist findings is about: each finding's wires, else its devices, else
 *  where it is located; each name once, in the order raised. */
function netlistNames(fs: readonly NetlistAbout[]): string[] {
  const out: string[] = [];
  for (const f of fs)
    for (const n of f.wires?.length
      ? f.wires
      : f.param
        ? [f.param]
        : f.devices?.length
          ? f.devices
          : f.where
            ? [f.where]
            : [])
      if (!out.includes(n)) out.push(n);
  return out;
}

/** The cause an item takes when a finding reaches it that already failed: two findings of the
 *  netlist check on one item are one cause listing both, in the order raised; validation's finding
 *  that an entry is not well formed takes the place of a cause that came from evaluating that entry,
 *  whose result cannot be trusted, and of a design resting on an assumed level. Otherwise the
 *  item keeps its first cause. */
function nextCause(prior: Cause, found: Cause): Cause {
  if (
    prior.kind === 'not-determined' &&
    prior.data.why === 'netlist' &&
    found.kind === 'not-determined' &&
    found.data.why === 'netlist'
  ) {
    const isSame = (a: NetlistAbout, b: NetlistAbout): boolean =>
      JSON.stringify(a) === JSON.stringify(b);
    const both = [...(prior.data.netlist ?? [])];
    // The items of a sheet and those of its run can each bring the same finding.
    for (const n of found.data.netlist ?? []) if (!both.some((m) => isSame(m, n))) both.push(n);
    // Where only one terminal names a node, that also says why its current has nowhere to go.
    const lone = both.flatMap((n) => (n.problem === 'one-terminal' ? (n.wires ?? []) : []));
    const netlist = both.filter((n) => n.problem !== 'one-way' || !lone.includes(n.wires![0]));
    return {
      kind: 'not-determined',
      data: { ...prior.data, netlist, names: netlistNames(netlist) },
    };
  }
  const assumed = prior.kind === 'not-determined' && prior.data.why === 'assumed-level';
  const fromEvaluation =
    !('stage' in prior.data) || (prior.data as { stage?: string }).stage !== 'validation';
  // A syntax error the evaluation read, with where the parser stops, is the more specific of the
  // two where validation found the same expression does not parse.
  const sameSyntax =
    prior.kind === 'cannot-evaluate' &&
    prior.data.why === 'syntax' &&
    found.kind === 'not-read' &&
    found.data.field?.problem === 'syntax';
  // A check whose operator the engine does not know is the evaluation's finding too: the check is
  // not judged there, which its run reads.
  const sameOperator =
    prior.kind === 'not-read' &&
    prior.data.field?.problem === 'operator' &&
    found.kind === 'not-read' &&
    found.data.field?.problem === 'operator';
  if (
    found.kind === 'not-read' &&
    (found.data.why === 'field' || found.data.why === 'reference') &&
    found.data.stage === 'validation' &&
    fromEvaluation &&
    !sameSyntax &&
    !sameOperator
  )
    return found;
  return assumed ? found : prior;
}

/**
 * The item list with every error finding in `warnings` given to the item it is about: the entry
 * its location names, failed with the cause its rule gives — the sheet where it names no entry.
 * An item that already failed keeps its cause. `mode` says where the findings come from: an
 * evaluation, whose findings from a block are already on the block's own items; or validation
 * of the whole sheet, whose findings name entries at any depth.
 */
export function withFindings(
  items: readonly Item[],
  warnings: readonly QAWarning[],
  sheet: At | undefined,
  mode: 'evaluation' | 'validation',
  /** Where no evaluation ran (a condition declined because the sheet does not validate), so no
   *  item covers a finding the table calls covered: such a finding goes on the item it names too,
   *  with the cause UNCOVERED gives its rule. */
  { uncovered = false }: { readonly uncovered?: boolean } = {},
): Item[] {
  const out = [...items];
  for (const w of warnings) {
    const covered = FINDING_CAUSES[w.rule] === 'covered';
    if (w.severity !== 'error' || (covered && !uncovered) || w.cause !== undefined) continue;
    const ref = aboutRef(sheet, w) ?? locate(sheet, w.location);
    // A block's own findings are on its own items, under its name.
    if (mode === 'evaluation' && ref.path.length) continue;
    const cause = withSyntax(
      withStatements(
        covered
          ? (UNCOVERED[w.rule] ?? fallbackCause)(w, ref, stageOf(mode))
          : findingCause(w, ref, mode),
        sheet,
      ),
      ref,
      sheet,
    );
    const at = out.findIndex(
      (i) =>
        i.kind === ref.kind &&
        i.name === ref.name &&
        i.path.length === ref.path.length &&
        i.path.every((p, k) => p === ref.path[k]),
    );
    const prior = out[at];
    // A finding of an evaluation that says why an item waiting on another was not calculated follows
    // from that other.
    if (mode === 'evaluation' && prior?.status === 'withheld' && SAID_BY_ITEM.has(w.rule)) continue;
    if (at < 0) out.push({ ...ref, status: 'failed', cause });
    else {
      const next = prior.status === 'failed' ? nextCause(prior.cause, cause) : cause;
      // An item that keeps its cause keeps what that cause decides (Status.advisory).
      if (prior.status !== 'failed' || next !== prior.cause)
        out[at] = { ...ref, status: 'failed', cause: next };
    }
  }
  return out;
}

/** The rules of the findings that say why something was not calculated: an expression that gives no
 *  number, a block input that gives none, and a device that does not size. The item such a finding
 *  is about holds the reason as data, so the finding has the item's words, once for each item. */
const SAID_BY_ITEM: ReadonlySet<string> = new Set([
  'sheet-parse',
  'sheet-undeclared',
  'sheet-nonfinite',
  'sheet-block-param',
  'sheet-givens',
]);

/** The rule of the finding that says why an item of each kind was not calculated. */
const ITEM_RULE: Readonly<Record<ItemKind, string>> = {
  value: 'sheet-nonfinite',
  device: 'sheet-givens',
  search: 'sheet-solve',
  requirement: 'sheet-nonfinite',
  sheet: 'sheet-block-param',
  part: 'sheet-part',
};

/** The rules of the findings that say why an item failed: those, and the structure gate's. */
const TELLS_ITEM: ReadonlySet<string> = new Set([...SAID_BY_ITEM, 'sheet-structure']);

/** The names that a failed item's text says nothing defines. */
function undefinedNamesIn(item: Item): readonly (string | undefined)[] {
  if (item.status !== 'failed') return [];
  const { cause } = item;
  if (cause.kind === 'not-determined')
    return (cause.data.structure ?? []).flatMap((p) => (p.why === 'unresolved' ? p.names : []));
  if (cause.kind === 'cannot-evaluate' && cause.data.why === 'not-defined')
    return [cause.data.name, cause.data.sides?.lhs, cause.data.sides?.rhs];
  return [];
}

/** Whether the text of a failed item tells a finding of the same list in full: it holds the words
 *  of the finding, or it names the value that the finding says a block does not provide. */
export function tellsFinding(item: Item, items: readonly Item[], w: QAWarning): boolean {
  if (findingMessage(describe(item, [], { list: items })).includes(w.message)) return true;
  return (
    w.rule === 'sheet-provide-coverage' &&
    w.symbol !== undefined &&
    (w.location ?? '').split('.').slice(0, -1).join('.') === item.path.join('.') &&
    undefinedNamesIn(item).includes(w.symbol)
  );
}

/** The findings of a run that stand on their own, in the words of the item each one is about: those
 *  of its validation (`pre`) that its evaluation does not repeat, then those of its evaluation. One
 *  that says why an item waiting on another was not calculated follows from that other, and so does
 *  one about a hold that another failed item gives no number: the item says so, and the finding is
 *  not repeated here. An error says that the run gives no design, so the finding that an error
 *  follows from is an error too. */
export function standingFindings(
  sheet: LinedSheet,
  items: readonly Item[],
  warnings: readonly QAWarning[],
  pre: readonly QAWarning[] = [],
): QAWarning[] {
  const key = (r: ItemRef): string => [r.kind, ...r.path, r.name].join('.');
  const byKey = new Map(items.map((i) => [key(i), i]));
  const keyOf = (w: QAWarning): string => key(aboutRef(sheet, w) ?? locate(sheet, w.location));
  const itemOf = (w: QAWarning): Item | undefined => byKey.get(keyOf(w));
  const failed = items.filter((i) => i.status === 'failed');
  // The items a finding follows from; undefined for one that stands on its own.
  const followed = (w: QAWarning): readonly ItemRef[] | undefined => {
    const item = itemOf(w);
    const consequence = w.cause !== undefined && w.rule !== 'sheet-solve';
    if (isNote(w) && !consequence) return undefined;
    if (item?.status === 'withheld') return item.on;
    const by = item?.status === 'failed' && holdWaitsOn(item, failed);
    if (by) return [by];
    // A failed search is its own finding wherever its item failed, whatever its relation reads.
    return consequence ? (item?.status === 'failed' ? [item] : []) : undefined;
  };
  // The failed items whose own words the findings about them take, each at the severity of the
  // worst of those findings: an error is what says that the run does not stand.
  const said = new Map<Item, { first: QAWarning; error: boolean }>();
  for (const w of warnings) {
    const item = SAID_BY_ITEM.has(w.rule) && !isNote(w) ? itemOf(w) : undefined;
    if (item?.status !== 'failed' || item.cause.kind === 'fails') continue;
    const prior = said.get(item);
    said.set(item, {
      first: prior && prior.first.cause === undefined ? prior.first : w,
      error: prior?.error === true || w.severity === 'error',
    });
  }
  // What validation found, in the words of its cause. The evaluation that refuses the same entry
  // raises the same message, and takes the same words, so the list has the finding once.
  const found = pre.map((w) => inWordsOfCause(w, sheet));
  const inThoseWords = (w: QAWarning): QAWarning => {
    const k = pre.findIndex((p) => p.message === w.message);
    return k < 0 ? w : { ...w, message: found[k].message };
  };
  const own = warnings.flatMap((w) => {
    if (followed(w)) return [];
    const { cause: _cause, ...rest } = w;
    const item = SAID_BY_ITEM.has(w.rule) && !isNote(w) ? itemOf(w) : undefined;
    const words = item && said.get(item);
    if (!words) return [inThoseWords(rest)];
    if (words.first !== w) return [];
    return [
      {
        ...rest,
        severity: words.error ? 'error' : rest.severity,
        message: findingMessage(describe(item, [], { list: items })),
      },
    ];
  });
  // The failed items that an error left out follows from.
  const roots = new Map(
    warnings.flatMap((w) =>
      w.severity === 'error' ? (followed(w) ?? []).map((r) => [key(r), byKey.get(key(r))]) : [],
    ),
  );
  // A value that a block does not provide: validation names the block and what reads the value. The
  // structure gate, and the evaluation of an equation or a check, find the same of the same name, so
  // validation's finding stands for them.
  const above = (w: QAWarning): string => (w.location ?? '').split('.').slice(0, -1).join('.');
  const both = (a: QAWarning, b: QAWarning): boolean => {
    if (a.rule !== 'sheet-provide-coverage' || a.symbol === undefined) return false;
    if (a.symbol !== b.symbol || above(a) !== above(b)) return false;
    if (b.rule === 'sheet-structure') return true;
    const item = b.rule === 'sheet-undeclared' ? itemOf(b) : undefined;
    // The text of a check can name two values, one for each side, so each needs its own finding.
    return (
      (item?.kind === 'value' || item?.kind === 'requirement') &&
      undefinedNamesIn(item).every(
        (n) =>
          n === undefined ||
          pre.some((p) => p.rule === a.rule && p.symbol === n && above(p) === above(a)),
      )
    );
  };
  // Where that name leaves the whole design open, the finding of the sheet tells it, together with
  // what else the gate found, and validation's is left out.
  const toldBySheet = (w: QAWarning): boolean =>
    own.some((o) => {
      const item = o.rule === 'sheet-solve' ? itemOf(o) : undefined;
      return item?.kind === 'sheet' && tellsFinding(item, items, w);
    });
  const tellsRoot = (w: QAWarning): boolean => TELLS_ITEM.has(w.rule) && roots.has(keyOf(w));
  const listed = [
    ...withoutRestated(found, own).filter((w) => !toldBySheet(w)),
    ...own.filter((w) => !pre.some((p) => both(p, w))),
  ].map((w): QAWarning =>
    w.severity === 'warning' &&
    (tellsRoot(w) || own.some((o) => both(w, o) && (o.severity === 'error' || tellsRoot(o))))
      ? { ...w, severity: 'error' }
      : w,
  );
  if (listed.some((w) => w.severity === 'error')) return listed;
  // No finding is about any of them: each gets its own, so that the list says why there is no design.
  const missing = [...roots.values()].flatMap((item): QAWarning[] =>
    item?.status === 'failed'
      ? [
          {
            rule: ITEM_RULE[item.kind],
            severity: 'error',
            message: findingMessage(describe(item, [], { list: items })),
            location: [...item.path, item.name].filter(Boolean).join('.'),
          },
        ]
      : [],
  );
  return [...listed, ...missing];
}

/** Whether a finding is a note on a value that was calculated: a warning, except for a name that is
 *  not defined or an equation that gives no number. */
const isNote = (w: QAWarning): boolean =>
  w.severity !== 'error' && w.rule !== 'sheet-undeclared' && w.rule !== 'sheet-nonfinite';

/** A validation finding in the words of its cause, where its data say what is wrong and how, or that
 *  a device states no drain voltage; any other finding as validation wrote it. A reader with no run
 *  to look at, such as the import of a file, reads a finding through this function too. */
export function inWordsOfCause(w: QAWarning, from: SheetDoc | LinedSheet): QAWarning {
  const sheet = asLines(from);
  const ref = aboutRef(sheet, w) ?? locate(sheet, w.location);
  if (w.about?.kind === 'entry' && w.about.problem === 'no-drain')
    return { ...w, message: gapsMessage([{ axis: 'vds' }], false, false, ref) };
  if (w.severity !== 'error') return w;
  const covered = FINDING_CAUSES[w.rule] === 'covered' ? UNCOVERED[w.rule] : undefined;
  const cause = withStatements(
    covered?.(w, ref, stageOf('validation')) ?? findingCause(w, ref, 'validation'),
    sheet,
  );
  const message = validationText(cause, ref);
  return message === undefined ? w : { ...w, message };
}

/** The warnings of a run in the names of its sheet. A sheet file writes `M1.gm` for what the calculation
 *  names `M1__gm`. */
export function inSheetNames(sheet: LinedSheet, warnings: readonly QAWarning[]): QAWarning[] {
  if (!sheet.fromFile) return [...warnings];
  const parts = new Set<string>([TABLE_AFFIX]);
  for (const { at, member } of treeOf(sheet).levels.values()) {
    if (member) parts.add(member.name);
    if (!isLine(at)) for (const { name } of at.unsupported ?? []) parts.add(name);
  }
  // What the reader of the file says can be about a name with two underscores in it.
  const said = (sheet.leftOut ?? []).map((x) => x.message);
  return warnings.map((w) =>
    said.some((message) => w.message.includes(message))
      ? w
      : { ...w, message: withDotsAt(w.message, (name) => parts.has(name)) },
  );
}

/**
 * One evaluation with what resolving and validating its sheet found (`pre`), as both seams that
 * run a sheet report it (runSheet, and a condition run). Its warnings are the validation findings,
 * less those the evaluation repeats, then the evaluation's, less those that follow from another
 * (standingFindings); ahead of them, one line for each failed item that others wait on, with how
 * many do. The wiring check's verdict counts the netlist's structural problems (a misspelt wire, a
 * short, a level that may not be held) as findings, since they belong to that verdict as much as
 * what the walk found. A walk that did not run stays not-evaluated, with the structural findings
 * counted. `items` is the run's final list, validation's findings included.
 */
export function withValidation(
  pre: readonly QAWarning[],
  res: SheetResult,
  sheet: LinedSheet,
  items: readonly Item[],
): SheetResult {
  const structural = pre.filter(
    (w) => w.rule === 'sheet-nodes' || w.rule === 'sheet-format',
  ).length;
  const nodes =
    res.nodes && structural && res.nodes.state !== 'not-applicable'
      ? {
          ...res.nodes,
          state:
            res.nodes.state === 'not-evaluated'
              ? ('not-evaluated' as const)
              : ('checked-with-findings' as const),
          findings: res.nodes.findings + structural,
        }
      : res.nodes;
  const notChecked = unitsNotChecked(sheet);
  const noWidth = widthsNotChecked(res);
  return {
    ...res,
    warnings: inSheetNames(sheet, [
      ...waitingLines(items).map((l): QAWarning => ({
        rule: 'sheet-follow-on',
        severity: 'info',
        message: lineText(l),
        location: '',
      })),
      ...standingFindings(sheet, items, res.warnings, pre),
    ]),
    ...(nodes ? { nodes } : {}),
    ...(notChecked.length ? { unitsNotChecked: notChecked } : {}),
    ...(noWidth ? { widthsNotChecked: noWidth } : {}),
  };
}

/** The checks with the reason each one that gives no number has none, in its item's words. A region
 *  check that the engine cannot test keeps its own reason, which names what it could not read. The
 *  checks are those of the block or the transistor at `path` in the list, or of its own sheet. */
export const withReasons = (
  checks: readonly CheckResult[],
  items: readonly Item[],
  path: readonly string[] = [],
): CheckResult[] =>
  checks.map((r) => {
    if (r.status !== 'na') return r;
    const at = path.join(PATH_SEP);
    const i = items.find(
      (x) => x.kind === 'requirement' && x.path.join(PATH_SEP) === at && x.name === r.id,
    );
    if (r.id === REGION_CHECK_ID && i?.status !== 'withheld') return r;
    // The row stands with the results of its block or transistor, so it doesn't name that again.
    return i && i.status !== 'ok' ? { ...r, detail: rowReason({ ...i, path: [] }, items) } : r;
  });

/** Whether a validation finding is about the sheet as a whole rather than about an entry a run
 *  evaluates: a finding of the netlist check, one about a decision, or one that names no entry. A
 *  range end's list takes the findings about the entries its run evaluates (see runSheet); one
 *  about the sheet as a whole is read in the design point's list. */
export function aboutTheSheet(sheet: LinedSheet, w: QAWarning): boolean {
  if (w.about?.kind === 'netlist' || w.about?.kind === 'decision') return true;
  const ref = aboutRef(sheet, w) ?? locate(sheet, w.location);
  return ref.kind === 'sheet' && ref.path.length === 0;
}

/** The list of a range end the engine does not calculate, because the design point gives no
 *  design: its one sheet item, withheld on each item of the design point's list that is failed
 *  (other than a requirement that fails, which leaves the design standing) or held instead of
 *  solved. */
export function notCalculated(design: readonly Item[]): Item[] {
  const on: WithheldOn[] = design.flatMap((i): WithheldOn[] => {
    return i.status === 'failed' && i.cause.kind !== 'fails'
      ? [{ ...pointerTo(i), frame: 'design' }]
      : [];
  });
  return [{ kind: 'sheet', path: [], name: '', status: 'withheld', on }];
}

/** Whether a run gives a number for one of its named results: the item of that name at the top of
 *  the list is ok. A name with no item of its own, as a value a composed block provides is read by
 *  its parent (`amp__gain`), is read from the run's withheld record. */
export function givesValue(
  res: Pick<SheetResult, 'items' | 'values' | 'withheld'>,
  name: string,
): boolean {
  const own = res.items?.find(
    (i) => i.path.length === 0 && i.name === name && (i.kind === 'value' || i.kind === 'search'),
  );
  if (own) return own.status === 'ok' && res.values[name] !== undefined;
  return res.withheld?.[name] === undefined && res.values[name] !== undefined;
}

/** The equations of a sheet that something reads, directly or through other equations: a value that
 *  the sheet provides, a requirement, or any other expression of the sheet (expressionSites).
 *  `deciding` leaves out what only an advisory requirement reads. */
function readEquations(sheet: LinedSheet, deciding = false): ReadonlySet<string> {
  const tree = treeOf(sheet);
  const asked = [
    ...(Array.isArray(sheet.provides) ? sheet.provides : []),
    ...expressionSites(sheet).flatMap(({ exprs, equation, requirement }) =>
      equation || (deciding && requirement?.kind === 'advisory') ? [] : exprs,
    ),
  ];
  const own = (id: string): boolean => partsOf(id).kind === 'equation' && partsOf(id).path === '';
  const exprs = new Map(sheet.equations.map((e) => [e?.name, e?.expr]));
  const read = reach(
    asked.flatMap((x) => tree.reads(x, '').ids),
    (id) => (own(id) ? tree.reads(exprs.get(partsOf(id).name), '').ids : undefined),
  );
  return new Set([...read].filter(own).map((id) => partsOf(id).name));
}

/** The advisory requirements that a sheet states, by id. */
const advisoryIn = (sheet: LinedSheet): ReadonlySet<string> =>
  new Set(
    [...(Array.isArray(sheet.checks) ? sheet.checks : []), ...leastHeadroomsOf(sheet)].flatMap(
      (c) => (c?.kind === 'advisory' ? [c.id] : []),
    ),
  );

/**
 * The equations of a sheet that no requirement and no output reads, directly or through other
 * equations (readEquations). Whether such a value, where it fails or is withheld, makes the verdict
 * undetermined or only shows as not calculated is not yet ruled (OPEN_RULINGS.unreadValue); this is
 * the one place that says which values it is about. A transistor has no equation.
 */
export function unreadValues(at: At | undefined): ReadonlySet<string> {
  if (!at || isLine(at) || !Array.isArray(at.equations)) return new Set();
  const read = readEquations(at);
  return new Set(at.equations.map((e) => e?.name).filter((n) => !read.has(n)));
}

/** unreadValues for the verdict on `items`, which asks only after a value that gives no number. */
const unreadIn = (at: At | undefined, items: readonly Item[]): ReadonlySet<string> =>
  items.some((i) => i.kind === 'value' && i.status !== 'ok') ? unreadValues(at) : new Set();

/** The equations of a sheet that only advisory requirements read, directly or through other
 *  equations. Where one gives no number, it decides nothing, as those requirements decide nothing
 *  (Status.advisory). */
export function advisoryValues(sheet: LinedSheet): ReadonlySet<string> {
  if (!advisoryIn(sheet).size) return new Set();
  const read = readEquations(sheet, true);
  return new Set([...readEquations(sheet)].filter((n) => !read.has(n)));
}

/** A sheet's own items with each one that decides nothing marked (Status.advisory): an advisory
 *  requirement that fails or gives no number, an equation with no number that only such
 *  requirements read, and an equation withheld only on such equations. An entry that is not well
 *  formed, or that the statements of the sheet do not determine, is a problem of the sheet itself,
 *  so it is not marked. */
function markAdvisory(at: At, items: readonly Item[]): Item[] {
  if (isLine(at)) return [...items];
  const malformed = (i: Item): boolean =>
    i.status === 'failed' &&
    (i.cause.kind === 'not-read' ||
      i.cause.kind === 'not-determined' ||
      (i.cause.kind === 'cannot-evaluate' && i.cause.data.why === 'syntax'));
  const open = items.filter((i) => i.path.length === 0 && i.status !== 'ok' && !malformed(i));
  if (!open.some((i) => i.kind === 'requirement' || i.kind === 'value')) return [...items];
  const advisory = advisoryIn(at);
  const values = open.some((i) => i.kind === 'value') ? advisoryValues(at) : new Set<string>();
  const byRule = open.filter((i) => (i.kind === 'requirement' ? advisory : values).has(i.name));
  const quiet = new Set(byRule.filter((i) => i.kind === 'value').map((i) => i.name));
  // An equation that waits only on those decides nothing either, also where nothing reads it. A
  // critical requirement that reads it would read those too, and then none of them is in `quiet`.
  const waiting = open.filter(
    (i) =>
      i.kind === 'value' &&
      i.status === 'withheld' &&
      i.on.every((o) => !o.frame && o.kind === 'value' && o.path.length === 0 && quiet.has(o.name)),
  );
  const marked = new Set([...byRule, ...waiting]);
  return items.map((i) =>
    i.status !== 'ok' && marked.has(i) && (i.kind === 'requirement' || i.kind === 'value')
      ? { ...i, advisory: true as const }
      : i,
  );
}

/** Whether a list is the one of a range end the engine does not calculate because the design point
 *  gives no design (notCalculated). */
export const isNotCalculated = (items: readonly Item[]): boolean =>
  items.length === 1 &&
  items[0].status === 'withheld' &&
  items[0].on.some((o) => o.frame === 'design');

/** The verdict of a range end, from its list, in a sized design's words (sizedVerdictOf). An end
 *  whose own entry gives no values to run at has one sheet item, failed, so it is undetermined.
 *  Absent where the engine did not calculate the end: its list waits on the design point
 *  (isNotCalculated), or its own entry is not well formed (endEntryNotWellFormed), wherever its sheet
 *  item is in the list. */
export function endVerdict(
  items: readonly Item[] | undefined,
  sheet: At | undefined,
): Verdict<SizedVerdict> | undefined {
  if (!items?.length) return undefined;
  if (items.length === 1 && items[0].kind === 'sheet' && items[0].status === 'withheld')
    return undefined;
  // An end whose own entry is not well formed is not calculated, though the engine ran it.
  if (endEntryNotWellFormed(items)) return undefined;
  return sizedVerdictOf(items, unreadIn(sheet, items));
}

/** How one point was asked. */
interface PointAsked {
  /** The sizes were set elsewhere, so the point checks one design (a range end, a corner check). */
  readonly held?: boolean;
  /** The simplified circuit's items, where the sheet declares a simplification (SimplifiedReport). */
  readonly simplified?: readonly Item[] | undefined;
}

/** The verdict of one point of a sheet or of a block, from its own list, in the words of one point. */
const pointVerdict = (
  items: readonly Item[],
  sheet: At | undefined,
  { held = false, simplified }: PointAsked,
): Verdict<SizedVerdict> | undefined =>
  held ? endVerdict(items, sheet) : atPoint(verdictOf(items, unreadIn(sheet, items), simplified));

/** The items of the block at `path` in a list, named within the block: the list's items under that
 *  path, the path taken off them and off what each withheld one waits on. An item outside the block keeps
 *  its name in the run's list, and the pointer says so. The block's own sheet item waits on its parent,
 *  named as the parent names it, so its pointers are kept as they are. */
function itemsWithin(items: readonly Item[], path: readonly string[]): Item[] {
  const inside = (r: { path: readonly string[] }): boolean =>
    r.path.length >= path.length && path.every((p, k) => r.path[k] === p);
  return items.filter(inside).map((i): Item => {
    const own = { ...i, path: i.path.slice(path.length) };
    if (own.status !== 'withheld' || ownSheet(own)) return own;
    return {
      ...own,
      on: own.on.map((o): WithheldOn =>
        inside(o)
          ? { ...o, path: o.path.slice(path.length) }
          : o.frame
            ? o
            : { ...o, frame: 'run' },
      ),
    };
  });
}

/**
 * Each block report of a run with its own list taken from the run's list (one list: a block's
 * card, its verdict and the sheet's list say the same), and its verdict at this point formed from
 * that list and the block's own sheet, as the verdict of the sheet is there (pointVerdict). No verdict
 * where the block was not calculated: its own sheet item is withheld. Nested blocks the same.
 */
export function blockLists(
  sheet: At | undefined,
  items: readonly Item[] | undefined,
  blocks: readonly SheetBlockReport[] | undefined,
  asked: PointAsked = {},
  path: readonly string[] = [],
): SheetBlockReport[] | undefined {
  if (!blocks || !items) return blocks ? [...blocks] : undefined;
  return blocks.map((b) => {
    const at = [...path, b.name];
    // The block's own sheet item where its parent gives it no value: the run's list says so in the
    // parent's terms; the block's own list keeps the frame that names the inputs it was not given.
    const before = b.items?.find(ownSheet);
    const own = itemsWithin(items, at).map((i) =>
      ownSheet(i) &&
      i.status === 'withheld' &&
      before?.status === 'withheld' &&
      before.on.every((o) => o.frame === 'parent')
        ? before
        : i,
    );
    const member = sheet && placeOf(sheet).members.find((m) => m.name === b.name);
    const inside = member && belowOf(member);
    const { verdict: _v, ...rest } = b;
    const self = own.find(ownSheet);
    const simplified = asked.simplified && itemsWithin(asked.simplified, at);
    const verdict =
      self && self.status !== 'withheld' && pointVerdict(own, inside, { ...asked, simplified });
    const below = blockLists(inside, items, b.blocks, asked, at);
    // What a check waits on can lie outside the block, so its reason is read in the run's list too. A
    // row of a transistor names the transistor, as its sheet does.
    const checks =
      inside && isLine(inside) && inNamesOfSheet(inside)
        ? withReasons(b.checks, itemsWithin(items, path), [b.name])
        : withReasons(b.checks, own);
    return {
      ...rest,
      checks,
      items: own,
      ...(verdict ? { verdict } : {}),
      ...(below ? { blocks: below } : {}),
    };
  });
}

/** What runVerdict reads besides the sheet and the design point's list. */
interface RunVerdictOptions extends PointAsked {
  /** The range ends that the run was asked at. */
  readonly ends?: readonly RangeEndReport[];
}

/** Each item once: at the design point where its list has it, else at the first range end. The sheet
 *  item of a range end is about the entry of that end alone. */
const onceEach = <R extends AtEnd>(items: readonly R[]): R[] => {
  const seen = new Set<string>();
  return items.filter((i) => {
    const own = i.kind === 'sheet' && !i.path.length ? i.end : undefined;
    const key = JSON.stringify([i.kind, i.path, i.name, own]);
    return !seen.has(key) && seen.add(key);
  });
};

/** The verdict of one run and of its design point, from its sheet, its design point's list and its
 *  range ends: the one place where they are formed, so the values that no requirement and no output
 *  reads (unreadValues) are always the sheet's own. Neither is present where the engine calculated
 *  no point. */
export function runVerdict(
  sheet: At | undefined,
  design: readonly Item[],
  { ends = [], simplified, held = false }: RunVerdictOptions = {},
): Pick<SheetResult, 'verdict' | 'designPoint'> {
  const designPoint = pointVerdict(design, sheet, { held, simplified });
  const at = <R extends ItemRef>(end: string, items: readonly R[] = []): AtEnd<R>[] =>
    items.map((i) => ({ ...i, end }));
  // An end that waits for a borderline design point leaves the word to it.
  const isWaiting = (e: RangeEndReport): boolean =>
    designPoint?.verdict === 'borderline' && !!e.items && isNotCalculated(e.items);
  const points: PointChecked<RunPoint>[] = [
    { at: {}, sized: !held, ...(designPoint ? { verdict: designPoint } : {}) },
    ...ends
      .filter((e) => !isWaiting(e))
      .map((e) => ({
        at: { rangeEnd: e.name },
        ...(e.verdict ? { verdict: e.verdict } : {}),
      })),
  ];
  const over = held ? worstOf(points) : sheetVerdictOf(points);
  if (!over) return {};
  const decides = new Set(over.decidedBy.map((p) => p.rangeEnd));
  const failed: Verdict['failed'][number][] = [
    ...(decides.has(undefined) ? (designPoint?.failed ?? []) : []),
    ...ends.flatMap((e): Verdict['failed'][number][] => {
      if (!decides.has(e.name)) return [];
      if (e.verdict) return at(e.name, e.verdict.failed);
      // The entry of the end gives no point to check, so the end's own list says why.
      const own = endEntryNotWellFormed(e.items);
      return own ? at(e.name, [{ kind: own.kind, path: [], name: '', cause: own.cause }]) : [];
    }),
  ];
  const missed = onceEach([
    ...(designPoint?.missed ?? []),
    ...ends.flatMap((e) => at(e.name, e.verdict?.missed)),
  ]);
  const notCalculated = onceEach([
    ...(designPoint?.notCalculated ?? []),
    ...ends.flatMap((e) => at(e.name, e.verdict?.notCalculated)),
  ]);
  return {
    ...(designPoint ? { designPoint } : {}),
    verdict: {
      ...over,
      failed: onceEach(failed),
      ...(designPoint?.imposed ? { imposed: designPoint.imposed } : {}),
      ...(designPoint?.circuit ? { circuit: designPoint.circuit } : {}),
      ...(missed.length ? { missed } : {}),
      ...(notCalculated.length ? { notCalculated } : {}),
    },
  };
}

/** Whether the samples of a sweep are asked at every point of the sheet, so that a sample has the
 *  verdict of the sheet: a sweep that leaves the range ends out has only its design point. */
export const asksEveryPoint = (
  sheet: Parameters<typeof rangePoints>[0],
  range: SheetSweep['range'],
): boolean => range === 'checked' || !rangePoints(sheet).length;
