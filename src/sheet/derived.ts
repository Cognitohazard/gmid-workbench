// The outcome record of a failed search (SheetResult.solve), read from the cause of its item
// (states.ts). The record is computed from the cause by one function here, never the other way, so
// the two cannot drift.

import { causeMessage } from './describe';
import { setOf, withoutSet, type Cause, type NoSolutionRead } from './states';
import type { NoSolutionWhy, SolveFailure } from './types';

/** How a search that found no solution ended, in the words of the record (NoSolutionWhy). */
const becauseOf = (d: NoSolutionRead): NoSolutionWhy =>
  d.ended.kind === 'sign' ? 'no-crossing' : d.ended.kind === 'step' ? 'step' : 'undetermined';

/** A failed search as the engine carries it: its record, and the cause it was derived from, side by
 *  side, so a reader of the cause never looks it up from the record. */
export const failOn = (cause: Cause): { failure: SolveFailure; cause: Cause } => ({
  failure: solveFailureOf(cause),
  cause,
});

/** A cause that is not the outcome of a search reaching the solve record: no search writes
 *  one, so this is never reached, but the evaluator never throws. It reads as a set that is not
 *  well formed, with its message. */
const notASearchOutcome = (c: Cause, message: string): SolveFailure => ({
  kind: 'not-settled',
  unknowns: [],
  why: 'malformed',
  message: message || c.kind,
});

/** The solve outcome of a failed search, from its cause: the same kind, the same unknowns and the
 *  same message. */
export function solveFailureOf(c: Cause): SolveFailure {
  // A member of a set that failed where the others were held: the set did not settle, in the words
  // of the member's own cause.
  const set = setOf(c);
  if (set)
    return {
      kind: 'not-settled',
      unknowns: set.map((m) => m.unknown),
      why: 'member',
      message: causeMessage({
        kind: 'did-not-settle',
        data: {
          members: set,
          simplifications: [],
          why: { kind: 'member', failure: withoutSet(c) },
        },
      }),
    };
  const message = causeMessage(c);
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return {
        kind: 'no-solution',
        unknown: c.data.unknown,
        range: [c.data.ends[0].x, c.data.ends[1].x],
        message,
        from: c.data.range.from,
        because: becauseOf(c.data),
        endsRead: c.kind === 'no-solution' ? true : c.data.endsRead,
      };
    case 'no-point':
      return {
        kind: 'not-settled',
        unknowns: c.data.members.map((m) => m.unknown),
        why: 'no-point',
        message,
      };
    case 'several-points':
      return {
        kind: 'not-settled',
        unknowns: c.data.members.map((m) => m.unknown),
        why: 'several-points',
        message,
      };
    case 'did-not-settle':
      return {
        kind: 'not-settled',
        unknowns:
          c.data.why.kind === 'verification'
            ? c.data.why.off.map((o) => o.name)
            : c.data.members.map((m) => m.unknown),
        why: c.data.why.kind,
        message,
      };
    case 'limit':
      return {
        kind: 'not-settled',
        unknowns: (c.data.set ?? c.data.members).map((m) => m.unknown),
        why: c.data.limit === 'evaluations' ? 'budget' : 'probes',
        message,
      };
    case 'not-determined':
      if (c.data.beyond)
        return {
          kind: 'no-solution',
          unknown: c.data.names[0],
          range: [...c.data.beyond.wires],
          message,
          from: 'wiring',
          because: 'no-crossing',
          endsRead: true,
        };
      return {
        kind: 'not-settled',
        unknowns: [...c.data.names],
        why: 'malformed',
        message,
      };
    case 'statement-false':
      return { kind: 'declaration-false', param: c.data.param, message };
    case 'cannot-evaluate':
      // A hold that gives no number where the design is sized is a false declaration.
      if (c.data.hold) return { kind: 'declaration-false', param: c.data.hold.param, message };
      // A relation that gives no number across the stretch is a search that did not settle.
      if (c.data.unevaluable)
        return {
          kind: 'not-settled',
          unknowns: [c.data.unevaluable.member.unknown],
          why: 'unevaluable',
          message,
        };
      if (c.data.why === 'syntax')
        return { kind: 'not-settled', unknowns: [c.data.name], why: 'malformed', message };
      return notASearchOutcome(c, message);
    default:
      return notASearchOutcome(c, message);
  }
}
