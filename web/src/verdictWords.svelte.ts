// What the line under the title of a sheet panel says of the verdict: where it holds, the values that decide it or
// the reason, and what settles it. The words are those of the core (verdictText, describe).
//
// Call once during component init (it registers $effect).

import {
  addressOf,
  briefLine,
  limitText,
  sameCondition,
  lengthText,
  claimLines,
  openLength,
  nodeVoltageName,
  simulateClause,
  simulateHint,
  sourceOfMiss,
  stopOf,
  PREFERRED,
  heldIn,
  noPointLine,
  nodeWithoutLoop,
  VERDICT_WORDS,
  paramLabel,
  lineText,
  nearProofLine,
  nearestLines,
  findingsOf,
  findingLines,
  missedTarget,
  judgedLines,
  chooseHint,
  unknownName,
  type ConditionRun,
  type MissedCheck,
  type CompliancePoint,
  type ItemRef,
  type Line,
  type Verdict,
} from '@gmid/mostab-core';
import type { Calculation } from './calculationHost.svelte';
import { closedIn, decidesVerdict } from './designresults';
import { clauseOf, markOf } from './finding';
import type { CheckMarks, ErrorPoint } from './errorHost.svelte';
import type { Bench } from './families';
import type { FileHost } from './fileHost.svelte';
import type { OpenEntries } from './filerows';
import { pointsShown } from './operatingpoints';
import {
  detailOf,
  distinct,
  keyOf,
  inLine,
  notOpen,
  devicesOf,
  type ReasonLine,
  type ResultWords,
  type MarkedLine,
} from './resultWords.svelte';
import type { SheetTables } from './sheetTables.svelte';
import { passes, fails, isNear, noAnswer } from './verdict';
import { andWords, capital } from './words';

/** The longest opening of a reason, about two lines of text. */
const LEAD_CHARS = 200;

/** The verdict sentence's opening: how many of the reason's first lines read as one
 *  sentence (LEAD_CHARS), stopping before a finding's detail; the rest follow
 *  under it in the row size. */
const leadCount = (lines: readonly ReasonLine[]): number => {
  let n = 0;
  let i = 0;
  for (; i < lines.length; i++) {
    const len = lineText(lines[i].line).length;
    if (i > 0 && (n + len > LEAD_CHARS || lines[i].isDetail)) break;
    n += len;
  }
  return i;
};

/** How long the last verdict stays as it is after a change. A result that arrives sooner replaces it
 *  directly, so the badge doesn't flicker while a number is typed or dragged. */
const OLD_VERDICT_MS = 200;

/** What settles a borderline verdict. */
type NearHint =
  | { readonly text: string; readonly isDesign: boolean; readonly choose?: undefined }
  | { readonly choose: Line };

/** The voltage that names one of several operating points, by its path and name. */
const idOfFirst = ({ members: [{ path, unknown }] }: NonNullable<MissedCheck['otherPoint']>) =>
  keyOf({ kind: 'search', path, name: unknown });

export type VerdictWords = ReturnType<typeof verdictWords>;

/** The reason in the line under the title. `line` is its words, where they are not the parts of the whole reason. */
interface VerdictReason {
  readonly kind:
    | 'finding'
    | 'no-point'
    | 'no-value'
    | 'checks'
    | 'stopped'
    /** The sized design has no operating point at a corner. */
    | 'no-point-at'
    /** The error of the tables alone allows an operating point. */
    | 'near'
    | 'sentence'
    /** Another corner has no answer. */
    | 'open'
    | 'words';
  readonly line?: Line | undefined;
}

export function verdictWords(o: {
  readonly bench: () => Bench;
  /** The open sheet. */
  readonly files: FileHost;
  readonly calculation: Calculation;
  readonly tables: SheetTables;
  readonly words: ResultWords;
}) {
  const bench = $derived(o.bench());
  const { files, tables, words } = o;
  const { search, condText } = o.calculation;
  const { waiting, runs, several, homeRun, keys, baseKey } = $derived(o.calculation);
  const { agg, openItems, isClosed, isOld, lastAnswer: runsAnswer } = $derived(o.calculation);
  const { sheetVerdict, shownVerdict, isComparing } = $derived(o.calculation);
  const { missingDevices, missingTypes, unchosenTypes, toCorrect } = $derived(tables);
  const { missed, headrooms, findWords, unfound, unfoundText } = $derived(words);
  const { endName, worstAt, pointLines, reasonOf, untoldAtField, withMarks } = words;
  const { missMarks, sharedRowOf } = words;

  /** The operating points that the line under the title speaks of. */
  const points = $derived(pointsShown(waiting ? [] : runs));
  /** Whether the line gives the values: what decides the verdict is a check that has a number. Every
   *  other verdict keeps its reason in words, such as a value outside its typed range. */
  const byValues = $derived(
    sheetVerdict === 'compliant' || (!!missed.length && decidesVerdict(missed[0], sheetVerdict)),
  );
  /** Whether a check that is missed has a row on this sheet. The line names the first one, and its
   *  count leads to the others, so no reason repeats them. The line also says that another operating point
   *  misses it. */
  const saidByLine = (f: ItemRef): boolean => {
    const id = keyOf(f);
    if (f.kind === 'search')
      return missed.some((m) => m.otherPoint && idOfFirst(m.otherPoint) === id);
    return (
      f.kind === 'requirement' &&
      missed.some((m) => keyOf(m.ref) === id) &&
      (!f.path.length || sharedRowOf(id) !== undefined)
    );
  };
  const reasonLines = $derived.by((): readonly ReasonLine[] => {
    if (unfound?.none && unfoundText && shownVerdict?.verdict === 'undetermined') {
      const simulate = simulateClause(unfound);
      const lead = simulate ? `${unfoundText} · ${lineText(simulate)}` : `${unfoundText}.`;
      return [
        { line: [{ kind: 'text', text: lead }] },
        ...claimLines(unfound, findWords).map(detailOf),
      ];
    }
    const { items, rangeEnds } = homeRun?.result ?? {};
    const untold = untoldAtField(tables.promptedVerdict(shownVerdict));
    // The line names the field of such a number, and the message there gives the reason.
    const isTold = (f: Verdict['failed'][number]): boolean => !!openItems && !!missedTarget(f);
    const reasons = reasonOf(
      untold && { ...untold, failed: untold.failed.filter((f) => !isTold(f)) },
      items,
      rangeEnds,
      byValues ? saidByLine : undefined,
    );
    // A requirement can be calculated beside a value that the design just misses. The line gives the number.
    const beside = missed.flatMap(({ ref, fails }) =>
      fails?.at ? [...nearestLines(fails.at), ...judgedLines(fails, ref)] : [],
    );
    return distinct([...reasons, ...beside.map((line) => ({ line }))], ({ line }) => line);
  });
  /** The corners with no answer, where they leave the verdict undetermined although the design has
   *  its answer where it is sized. The ones of a condition that share a reason are said once, and by
   *  the condition alone where every point of it does. */
  const openPoints = $derived.by(
    (): {
      where: string;
      at: ErrorPoint;
      lines: readonly Line[];
      verdict: CompliancePoint['verdict'];
    }[] => {
      if (sheetVerdict !== 'undetermined' || !homeRun || noAnswer(homeRun.points[0])) return [];
      return runs.flatMap((r) => {
        const place = ({ rangeEnd }: CompliancePoint): string =>
          several ? inLine(worstAt(r.key, rangeEnd)) : endName(rangeEnd ?? '');
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- grouping scratch, discarded on return
        const groups = new Map<string, { pts: CompliancePoint[]; lines: readonly Line[] }>();
        for (const pt of r.points.filter(noAnswer)) {
          const [lead = [], ...rest] = pointLines(r, pt);
          const g = groups.get(lineText(lead)) ?? { pts: [], lines: [lead, ...rest] };
          g.pts.push(pt);
          groups.set(lineText(lead), g);
        }
        const absent = absentTables(r);
        return [...groups.values()].map(({ pts, lines }) => ({
          where:
            pts.length === r.points.length ? inLine(condText(r.key)) : andWords(pts.map(place)),
          at: {
            key: r.key,
            ...(pts[0].rangeEnd === undefined ? {} : { rangeEnd: pts[0].rangeEnd }),
          },
          lines: absent ? [absent, ...lines] : lines,
          verdict: absent ? undefined : pts[0].verdict,
        }));
      });
    },
  );
  /** The devices that have no table at a condition, in a few words that follow its name. */
  const absentTables = (r: ConditionRun): Line | undefined => {
    const absent = (r.state === 'not-evaluated' ? r.issues : []).filter(
      (i) => i.kind === 'absent-condition' && i.missing === 'condition',
    );
    if (!absent.length) return undefined;
    const closed = closedIn(r, bench.isClosed);
    const text =
      closed.length === absent.length
        ? `${notOpen(closed)} there`
        : `no table of ${devicesOf(absent.filter((i) => !closed.includes(i)))} there`;
    return [{ kind: 'text', text }];
  };
  /** The first point where it is proved that the design has no operating point, or none with a value that the
   *  sheet requires, which `text` then gives. The line names it where no requirement fails with a value.
   *  `isOfSizes` says that no feedback loop has to hold such a value, so the typed sizes limit it. */
  const noPointAt = $derived.by(
    ():
      | {
          at: ErrorPoint;
          text?: Line;
          isOfSizes: boolean;
          lines: readonly Line[];
          verdict: CompliancePoint['verdict'];
        }
      | undefined => {
      for (const r of runs)
        for (const pt of r.points) {
          const { verdict, rangeEnd } = pt;
          if (!fails(pt) || !stopOf(verdict)) continue;
          const text = noPointLine(verdict!);
          const isOfSizes = verdict!.failed.some(({ cause }) =>
            heldIn(cause).some(({ by }) => by === undefined),
          );
          const lines = pointLines(r, pt);
          if (text || verdict?.verdict === 'no-operating-point')
            return { at: { key: r.key, rangeEnd }, text, isOfSizes, lines, verdict };
        }
      return undefined;
    },
  );
  /** The node that needs a feedback loop, where the corner that decides the verdict has no voltage for it. */
  const nodeToLoop = $derived.by((): string | undefined => {
    const at = sheetVerdict === 'non-compliant' ? noPointAt : openPoints[0];
    return byValues || !at?.verdict ? undefined : nodeWithoutLoop(at.verdict);
  });
  /** What else can give such a corner an operating point, in a sheet file. The input that has to hold a voltage
   *  can't, so another one is named. Where a feedback loop is missing, the advice is to add it. */
  const mayGiveOne = $derived.by((): Line | undefined => {
    if (!noPointAt || sheetVerdict !== 'non-compliant' || byValues) return undefined;
    if (nodeToLoop !== undefined) return undefined;
    const text = (text: string) => ({ kind: 'text', text }) as const;
    if (noPointAt.isOfSizes)
      return [text('Other sizes, another supply or another input voltage may give one.')];
    // The other input of a differential pair has a name that says enough. Other voltages have none.
    const [input, ...others] = files.rows.outside.filter((row) => row.use === 'input' && row.nodes);
    if (!noPointAt.text || !input || others.length)
      return [text('Another supply or input voltage may give one.')];
    const name = { kind: 'name', text: nodeVoltageName(input.nodes![0]) } as const;
    return [text('Another supply or '), name, text(' may give one.')];
  });
  /** Whether `Find how far each can go` has a value to change. It changes only a value with a name. */
  const canFindReach = $derived(!!files.rows.outside.some((row) => row.param !== undefined));
  /** The first point that is borderline because no search finds a result, although the table error allows one.
   *  Any other borderline point has a design, so the line gives its values instead. */
  const nearProof = $derived.by(
    ():
      | {
          text: Line;
          place: string;
          lines: readonly Line[];
          verdict: CompliancePoint['verdict'];
        }
      | undefined => {
      if (sheetVerdict !== 'borderline' || byValues) return undefined;
      for (const r of runs)
        for (const pt of r.points) {
          if (!isNear(pt) || !stopOf(pt.verdict)) continue;
          const where = several ? inLine(worstAt(r.key, pt.rangeEnd)) : endName(pt.rangeEnd ?? '');
          const isSized = r.design === 'sized' && pt.rangeEnd === undefined;
          return {
            text: nearProofLine(pt.verdict!, isSized ? undefined : where),
            place: isSized ? '' : ` at ${where}`,
            lines: pointLines(r, pt),
            verdict: pt.verdict,
          };
        }
      return undefined;
    },
  );
  /** What settles a borderline verdict: a transistor to simulate at its length, the whole design, or a point
   *  that the table needs. Where another operating point misses a requirement, one more requirement settles it
   *  (`choose`). */
  const nearHint = $derived.by((): NearHint | undefined => {
    if (sheetVerdict !== 'borderline' || isComparing) return undefined;
    const other = byValues ? missed[0].otherPoint : undefined;
    if (other) return { choose: chooseHint(unknownName(other.members[0])) };
    const at = byValues ? missed[0].at : undefined;
    const points = runs.flatMap((r) =>
      r.points.filter(
        (pt) =>
          isNear(pt) && (!at || (sameCondition(r.key, at.key) && pt.rangeEnd === at.rangeEnd)),
      ),
    );
    const source = points.map((pt) => sourceOfMiss(pt.verdict!)).find((x) => x);
    return (
      source && { text: lineText(simulateHint(source)), isDesign: source.simulate === 'design' }
    );
  });
  /** Where the verdict was asked, after its word: at how many of several conditions, else the one
   *  condition, or the corners that leave it open. */
  const verdictPlace = $derived.by((): string => {
    const count = (of: (r: ConditionRun) => boolean): string =>
      ` at ${runs.filter(of).length} of ${runs.length} conditions`;
    if (openPoints.length) return ` at ${openPoints[0].where}`;
    if (several && sheetVerdict === 'compliant') return count((r) => r.points.every(passes));
    if (several && sheetVerdict === 'non-compliant') return count((r) => r.points.some(fails));
    if (several && sheetVerdict === 'borderline') return count((r) => r.points.some(isNear));
    const at = agg.base ?? homeRun?.key ?? baseKey ?? keys[0];
    return at ? ` at ${inLine(condText(at))}` : '';
  });
  /** Whether a table that is not there or a part without a law keeps numbers of a sheet file away. */
  const isStopped = $derived(
    isClosed ||
      missingDevices.length +
        missingTypes.length +
        unchosenTypes.length +
        files.rows.unsupported.length >
        0,
  );
  /** The verdict that the line under the title gives the reason of, in a sheet file that nothing else stops. */
  const openVerdict = $derived(
    sheetVerdict !== 'undetermined' || openItems || isStopped
      ? undefined
      : openPoints.length
        ? openPoints[0].verdict
        : shownVerdict,
  );
  /** That a circuit with fixed sizes has no operating point, where only this keeps the verdict undetermined. */
  const noPoint = $derived(openVerdict && noPointLine(openVerdict));
  /** The values of a sheet file for which no search has a result, where only they keep the verdict
   *  undetermined. One that was found outside its range has a number, and the reason names both. */
  const noValueFor = $derived.by((): OpenEntries['items'] => {
    if (noPoint) return [];
    const failed = openVerdict?.failed ?? [];
    const isMissing = ({ kind, path, cause }: (typeof failed)[number]): boolean =>
      kind === 'search' && !path.length && cause.kind !== 'outside-range';
    if (!failed.every(isMissing)) return [];
    return failed.map(({ name }) => files.rows.itemFor(name));
  });
  /** What the verdict rests on, each with its mark, for the line under the title and for the rows of the transistors.
   *  `where` is the corner of it, where the numbers in the rows are those of another one. */
  const findings = $derived.by(() => {
    if (waiting) return [];
    const isElsewhere = !byValues && noPointAt && sheetVerdict === 'non-compliant';
    const verdict = isElsewhere
      ? noPointAt.verdict
      : (nearProof?.verdict ??
        openVerdict ??
        (sheetVerdict === 'compliant' ? undefined : shownVerdict));
    const place = isElsewhere
      ? words.atPoint(noPointAt.at)
      : nearProof
        ? nearProof.place
        : openPoints.length
          ? ` at ${openPoints[0].where}`
          : '';
    // The message at the field of a typed value gives the reason there.
    const untold = untoldAtField(verdict);
    return (untold ? findingsOf(untold) : []).map((found) => ({
      ...found,
      mark: markOf(found.cause),
      where: found.text.brief ? place : '',
    }));
  });
  /** The one that the line gives as values, or that opens from its "why". */
  const finding = $derived(
    byValues || isStopped || (sheetVerdict === 'undetermined' && !openVerdict)
      ? undefined
      : findings[0],
  );
  /** Which reason the line gives after the word of the verdict and its place, and its words. The copied results give the
   *  same one. */
  const reason = $derived.by((): VerdictReason => {
    const { brief, why } = finding?.text ?? {};
    const sentence = why && clauseOf(why.sentence);
    const values = brief && briefLine(brief);
    const isElsewhere = noPointAt && sheetVerdict === 'non-compliant';
    if (values && !isElsewhere) return { kind: 'finding', line: values };
    if (noPoint) return { kind: 'no-point', line: noPoint };
    if (noValueFor.length) return { kind: 'no-value', line: sentence };
    if (byValues) return { kind: 'checks' };
    if (isStopped) return { kind: 'stopped' };
    if (isElsewhere) return { kind: 'no-point-at', line: values ?? sentence };
    if (nearProof) return { kind: 'near', line: nearProof.text };
    if (sentence) return { kind: 'sentence', line: sentence };
    return { kind: openPoints.length ? 'open' : 'words' };
  });
  /** What the line, or the list behind its "why", already says of it. */
  const isSaid = $derived.by(() => {
    const said = finding ? findingLines(finding.text).map(lineText) : [];
    return (l: Line): boolean => said.includes(lineText(l));
  });
  /** What the line says in words after the verdict and its place, and what opens from its "why". */
  const verdictParts = $derived.by((): Record<'lead' | 'rest', readonly MarkedLine[]> => {
    const { lead, rest } = partsOfReason;
    return { lead: finding ? [] : lead, rest: rest.filter((l) => !isSaid(l)) };
  });
  const partsOfReason = $derived.by((): Record<'lead' | 'rest', readonly MarkedLine[]> => {
    const marked = (lines: readonly Line[], at: ErrorPoint | undefined, place: string) =>
      lines.map((l, k) => withMarks(l, at, `verdict:${place}.${k}`));
    const home = homeRun && { key: homeRun.key };
    if (byValues || isStopped)
      return {
        lead: [],
        rest: marked(
          reasonLines.map(({ line }) => line),
          home,
          '1',
        ),
      };
    if (noPointAt && sheetVerdict === 'non-compliant') return { lead: [], rest: noPointAt.lines };
    if (nearProof) return { lead: [], rest: nearProof.lines };
    const [first, ...others] = openPoints;
    // The list of the operating points says what the reason would.
    if (
      openVerdict?.failed.every((f) => f.cause.kind === 'several-points' && !f.cause.data.untried)
    )
      return { lead: [], rest: [] };
    const nLead = noPoint || noValueFor.length || finding ? 0 : 1;
    if (first)
      return {
        lead: marked(first.lines.slice(0, nLead), first.at, '0'),
        rest: [
          ...marked(first.lines.slice(nLead), first.at, '1'),
          ...others.map(({ where, lines }): Line => [
            { kind: 'text', text: `At ${where}, the result is ${VERDICT_WORDS.undetermined}. ` },
            ...(lines[0] ?? []),
          ]),
        ],
      };
    // The values to correct take the place of the reason in the line.
    const isNamed = toCorrect.length > 0 || !!noPoint || noValueFor.length > 0;
    // The line itself says what to simulate.
    const told = nearHint && 'text' in nearHint && `${capital(nearHint.text)}.`;
    const reasons = reasonLines.filter(({ line }) => lineText(line) !== told);
    const n = isNamed || finding ? 0 : leadCount(reasons);
    const lines = reasons.map(({ line }) => line);
    return {
      lead: marked(lines.slice(0, n), home, '0'),
      rest: marked(lines.slice(n), home, '1'),
    };
  });
  /** What moves an input towards its limit, where the line names that input. */
  const limitHint = $derived.by((): Line | undefined => {
    const [line] = verdictParts.lead;
    if (!line || !homeRun || isComparing) return undefined;
    const names = line.flatMap((part) => (part.kind === 'name' ? [addressOf(part.text)] : []));
    const { inputs = [] } = o.calculation.errors.at({ key: homeRun.key }) ?? {};
    const moves = inputs.find(({ name }) => names[0] === addressOf(name));
    return moves && limitText(moves);
  });
  /** The requirement that is closest to its limit, and the least headroom, over every corner
   *  measured. The line gives them where nothing is missed. */
  const tightest = $derived(agg.tightest);
  const leastHeadroom = $derived(headrooms.find((d) => d.worst));
  /** The marks of the miss in the line, whose reasons open under it: only where the table error is
   *  larger than the margin. */
  const lineMarks = (m: MissedCheck | undefined): CheckMarks => {
    const marks = m ? missMarks(m, 'verdict') : {};
    return marks.within ? marks : {};
  };
  const lineReasons = $derived.by(() => {
    const { lhs, rhs } = lineMarks(missed[0]);
    return [lhs, rhs];
  });
  /** The open length as prose names it, "the shortest L of ld", and the one on the screen while it is not
   *  known: "505 nm, the length before your edit". */
  const wanted = $derived.by(() => {
    const p = openLength(files.counted.lines);
    return {
      length: p ? `the ${PREFERRED[p.prefer]} ${paramLabel(p)}` : '',
      earlier: `${lengthText(search.before ?? NaN)}, the length ${p?.found ? 'before your edit' : 'you typed'}`,
    };
  });
  /** The sentence in the verdict's place while the numbers wait for a length. */
  const waitingText = $derived(
    search.state === 'found'
      ? `Calculating the design at ${wanted.length}.`
      : `Finding ${wanted.length}. The numbers below are at ${wanted.earlier}.`,
  );
  /** The sentence after the verdict where the designer stopped the search. */
  const outdatedText = $derived(
    search.state === 'stopped'
      ? `${capital(wanted.length)} was not found, because the search stopped. The design is at ${wanted.earlier}.`
      : undefined,
  );

  let isLate = $state(false);
  $effect(() => {
    if (!isOld) {
      isLate = false;
      return;
    }
    // Each answer is of newer values than the one before it, so the time starts again.
    void runsAnswer;
    const timer = setTimeout(() => (isLate = true), OLD_VERDICT_MS);
    return () => clearTimeout(timer);
  });
  /** Whether the badge says that the verdict of the present values is being calculated. */
  const isUpdating = $derived(isOld && isLate && o.calculation.busy('run'));
  /** Whether the list of the operating points is open. */
  let isPointsOpen = $state(false);

  return {
    lineMarks,
    get points() {
      return points;
    },
    get byValues() {
      return byValues;
    },
    get findings() {
      return findings;
    },
    get finding() {
      return finding;
    },
    get reason() {
      return reason;
    },
    get reasonLines() {
      return reasonLines;
    },
    get openPoints() {
      return openPoints;
    },
    get noPointAt() {
      return noPointAt;
    },
    get nodeToLoop() {
      return nodeToLoop;
    },
    get mayGiveOne() {
      return mayGiveOne;
    },
    get canFindReach() {
      return canFindReach;
    },
    get nearProof() {
      return nearProof;
    },
    get nearHint() {
      return nearHint;
    },
    get verdictPlace() {
      return verdictPlace;
    },
    get isStopped() {
      return isStopped;
    },
    get noPoint() {
      return noPoint;
    },
    get noValueFor() {
      return noValueFor;
    },
    get verdictParts() {
      return verdictParts;
    },
    get limitHint() {
      return limitHint;
    },
    get tightest() {
      return tightest;
    },
    get leastHeadroom() {
      return leastHeadroom;
    },
    get lineReasons() {
      return lineReasons;
    },
    get waitingText() {
      return waitingText;
    },
    get outdatedText() {
      return outdatedText;
    },
    get isUpdating() {
      return isUpdating;
    },
    get isPointsOpen() {
      return isPointsOpen;
    },
    set isPointsOpen(isOpen) {
      isPointsOpen = isOpen;
    },
  };
}
