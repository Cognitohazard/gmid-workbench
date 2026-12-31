// What a result says beside its verdict: the warnings over the sheet, the notes in the Details tab, what is known
// of the table errors, and the results as text with all of these. The words are those of the core.
//
// Call once during component init.

import {
  sameCondition,
  briefLine,
  clauseOf,
  lineText,
  nodeVoltageName,
  isFingerProblem,
  isJudgedBeside,
  isProof,
  isProofOfKnown,
  namingRangeEnds,
  formatEng,
  runCaveats,
  devicesIn,
  VERDICT_WORDS,
  PATH_SEP,
  pathOfItem,
  unresolvedDevice,
  warningMarks,
  unitsNotCheckedText,
  widthsNotCheckedText,
  DEVICE_NAMES,
  sheetFile,
  type LinedSheet,
  type ItemRef,
  type QAWarning,
  type WarningMark,
} from '@gmid/mostab-core';
import type { Calculation } from './calculationHost.svelte';
import type { ErrorPoint } from './errorHost.svelte';
import { gapText } from './errortext';
import type { FileHost } from './fileHost.svelte';
import type { FileValues } from './filevalues';

import type { SheetReport } from './opensheet';
import { toldInFull, type ResultWords } from './resultWords.svelte';
import type { SheetTables } from './sheetTables.svelte';
import { wordOf } from './verdict';
import type { VerdictWords } from './verdictWords.svelte';
import { namesWithoutNumber } from './withoutnumber';

const OTHER_VALUE = 'sheet-other-value';
const UNITS = 'sheet-units';
const INFO_RULES = new Set([
  'sheet-range',
  'sheet-polarity',
  'sheet-nodes',
  'sheet-operating-points',
  OTHER_VALUE,
]);

/** What stands where the table error of a number was not calculated. */
export const ERROR_UNKNOWN = `table error ${VERDICT_WORDS['not-calculated']}`;

/** The names of the values of a sheet and of its blocks. */
const namesIn = (d: LinedSheet): string[] => [
  ...[...d.params, ...d.equations].map((x) => x.name),
  ...(d.blocks ?? []).flatMap((b) => (b.doc ? namesIn(b.doc) : [])),
];

export type ResultNotes = ReturnType<typeof resultNotes>;

export function resultNotes(o: {
  /** The open sheet. */
  readonly files: FileHost;
  readonly calculation: Calculation;
  readonly tables: SheetTables;
  readonly words: ResultWords;
  readonly verdict: VerdictWords;
  /** The numbers at their places in the Design tab. */
  readonly values: () => FileValues;
  /** What the conversion of the design from an earlier format changed. It counts as a note. */
  readonly report: () => SheetReport | undefined;
}) {
  const { files } = o;
  const { errors, condText } = o.calculation;
  const { firstRun, homeRun, refRun, refKey, result, runs } = $derived(o.calculation);
  const { shownPoint, shownSheet, shownVerdict, badgeVerdict } = $derived(o.calculation);
  const { answeredRun, isComparing, several } = $derived(o.calculation);
  const { boundNote } = o.tables;
  const { boundGroups, missingDevices, missingTypes, unchosenTypes, toCorrect } = $derived(
    o.tables,
  );
  const { atPoint, saidAtField, unitOf, worstAt } = o.words;
  const { endNames, sizedDesign, missed } = $derived(o.words);
  const { openPoints, verdictPlace, outdatedText } = $derived(o.verdict);
  const values = $derived(o.values());
  const rows = $derived(files.rows);
  /** The lines of the sheet, as it is written. */
  const cfg = $derived(files.counted.lines);

  const allWarn = $derived.by(() => result?.warnings ?? []);
  /** The names of what another place on the screen tells: the verdict and its "why", a field, the prompt for a table,
   *  or the note about the direction of a current. */
  const toldNames = $derived.by((): readonly string[] => {
    const items = result?.items ?? [];
    const failed = refRun === homeRun ? (shownVerdict?.failed ?? []) : [];
    const prompted = firstRun ? [] : [...missingDevices, ...missingTypes, ...unchosenTypes];
    const told: readonly ItemRef[] = [
      ...failed.filter(toldInFull),
      // The row of a transistor has the mark of what is found about it.
      ...o.verdict.findings.filter(({ end, text }) => end === undefined && text.brief?.row),
      ...(result?.designPoint?.failed ?? []).filter(saidAtField),
      // The "why" of a requirement that was judged beside a required value tells how far the circuit goes to it.
      ...(missed.some(({ fails }) => fails?.at) ? items.filter(isJudgedBeside) : []),
      ...items.filter((i) => {
        const device = i.status === 'failed' ? unresolvedDevice(i) : undefined;
        return device && isFingerProblem(device.problem);
      }),
    ];
    return [
      ...told.map(pathOfItem),
      ...toCorrect.map(({ path, param }) => [...path, param].join(PATH_SEP)),
      ...prompted.flatMap((m) => m.blocks),
      ...rows.directionNotes.flatMap(({ isReason, part }) => (isReason ? part : [])),
    ];
  });
  /** Whether known values alone prove what the verdict says (isProofOfKnown). No search can then succeed, so
   *  what one says to change would not help. */
  const provedByKnown = $derived.by(
    () =>
      shownVerdict !== undefined &&
      shownVerdict.verdict !== 'undetermined' &&
      shownVerdict.failed.some(({ cause }) => isProofOfKnown(cause)),
  );
  /** Whether it is proved that no voltages fit the circuit as a whole. No other table of a transistor can then
   *  give one, so a warning that asks for it would not help. */
  const provedForCircuit = $derived(
    shownVerdict?.failed.some(({ cause }) => cause.kind === 'no-point' && isProof(cause)) ?? false,
  );
  /** Whether another place on the screen tells a warning: one of `toldNames`, the mark ≈ of a value, or the field for
   *  the drain voltage of a simplification. A search or a table that would not help says nothing. */
  const isTold = ({ warning: w, items, failed }: WarningMark): boolean =>
    (failed || w.severity === 'error' || w.rule === 'sheet-param'
      ? (failed ? [failed] : items).some((ref) => toldNames.includes(pathOfItem(ref)))
      : w.rule === 'sheet-node-capacitance' && values.marksAll(w.symbol ?? '')) ||
    (w.rule === 'sheet-solve' && provedByKnown) ||
    (w.rule === 'sheet-transistor' && provedForCircuit) ||
    (w.about?.kind === 'entry' && w.about.field === 'vds');
  const allMarks = $derived(
    warningMarks(
      shownSheet,
      // A warning that quotes a range end says where that end is (rangeEndNames).
      allWarn.map((w) => ({ ...w, message: namingRangeEnds(w.message, endNames) })),
      result?.items,
    ),
  );
  /** The warnings that the line under the title counts, each with a mark at the row of what it is about. */
  const marks = $derived(allMarks.filter((mark) => !isTold(mark)));

  // The range-end notes are INFO, not warnings: a mirrored current that is different at a
  // range end is the circuit behaving as drawn, not a fault — and an author claiming that range
  // should still see it. So is a device read as n-channel because its sheet declares no polarity:
  // a default the result rests on, said where it is taken. Their own quiet line, in the core's
  // words. So is a comparison that the wiring check left out. The blocks bound by their channel type
  // follow them (boundGroups), one line per device.
  // So is another value that meets the same target as the one that was found, which stands under the row of
  // the choice or of the node where the sheet has such a row, or in a row under its transistor.
  const infoNotes = $derived(
    allWarn.filter((w) => w.severity === 'info' && INFO_RULES.has(w.rule)),
  );
  const noteText = (w: QAWarning): string => namingRangeEnds(w.message, endNames);
  const isInRow = (w: QAWarning): boolean =>
    w.rule === OTHER_VALUE &&
    (cfg.params.some((p) => p.name === w.location) ||
      rows.nodes.some((n) => nodeVoltageName(n.name) === w.location) ||
      [...values.fits.values()].some(({ param }) => param === w.location));
  const rangeNotes = $derived(infoNotes.filter((w) => !isInRow(w)).map(noteText));

  const unitsNote = $derived.by(() => unitsNotCheckedText(result?.unitsNotChecked ?? []));
  // The tables that give no smallest width, so the widths on them are not checked.
  const widthsNote = $derived.by(() =>
    result?.widthsNotChecked ? widthsNotCheckedText(result.widthsNotChecked) : undefined,
  );
  const unitNames = $derived.by(() =>
    unitsNote || marks.some(({ warning }) => warning.rule === UNITS)
      ? [
          ...DEVICE_NAMES,
          ...namesIn(shownSheet),
          ...(result?.unitsNotChecked ?? []).flatMap((u) => u.without),
        ]
      : [],
  );
  const isShown = (p: ErrorPoint): boolean =>
    refKey !== undefined && sameCondition(p.key, refKey) && p.rangeEnd === undefined;
  /** What the headings of the numbers say about their errors: of every number (`all`), and of the
   *  numbers of the point on the screen (`here`). A missing mark says that an error is small, so a
   *  heading says when it is only not known yet. */
  const errorState = $derived.by(() => {
    const none = { all: '', here: '' } as const;
    const stale = runs.length > 0 && !answeredRun && (sizedDesign || isComparing);
    if (stale) return { all: 'calculating', here: 'calculating' } as const;
    if (errors.state === 'none' || !shownPoint) return none;
    const why =
      errors.failed !== undefined
        ? `The calculation stopped: ${errors.failed}.`
        : errors.points.some((p) => isShown(p) && p.errors.gaps.some((g) => g.why === 'no-answer'))
          ? 'The engine evaluated the sized design a second time, and that evaluation gave no result.'
          : undefined;
    if (why)
      return {
        all: 'failed',
        here: errors.failed && errors.at(shownPoint) ? '' : 'failed',
        why,
      } as const;
    return {
      all: errors.state === 'calculating' ? 'calculating' : '',
      here: errors.at(shownPoint) ? '' : 'calculating',
    } as const;
  });
  /** What the errors leave out, each said once. A note that is only about other points than the one
   *  on the screen names them. */
  const errorNotes = $derived.by((): string[] => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, ErrorPoint[]>();
    for (const p of errors.points)
      for (const text of p.errors.gaps.flatMap((g) => gapText(g) ?? []))
        by.set(text, [...(by.get(text) ?? []), p]);
    return [...by].map(([text, at]) =>
      at.some(isShown)
        ? text
        : `At ${at.map((p) => worstAt(p.key, p.rangeEnd)).join('; ')}: ${text}`,
    );
  });
  /** The pass-through columns the sized devices read, each once: numbers at the characterization
   *  width rather than the sized one, which the line beside the noise line names. */
  const unscaled = $derived(
    result
      ? devicesIn(result, (t) => t.sizing?.passthrough ?? []).filter(
          (k, i, all) => all.indexOf(k) === i,
        )
      : [],
  );
  /** Why the design has its verdict, in the parts that the line under the title gives. A missed requirement is among
   *  the values. */
  const reason = $derived.by((): string[] => {
    const { finding, nearHint, noPointAt, verdictParts } = o.verdict;
    const { kind, line } = o.verdict.reason;
    if (kind === 'checks') return [];
    const where =
      noPointAt && kind === 'no-point-at'
        ? `${noPointAt.said ? lineText(noPointAt.said.line) : VERDICT_WORDS['no-operating-point']}${atPoint(noPointAt.at)}`
        : undefined;
    const fix = finding?.text.fix;
    const { because } = (kind === 'no-value' && finding?.text) || {};
    const said = line ? [line, ...(because ? [because.line] : [])] : verdictParts.lead;
    const hint = nearHint
      ? !nearHint.isChoice && lineText(nearHint.said.line)
      : fix && lineText(clauseOf(fix));
    return [...(where ? [where] : []), ...said.map(lineText), ...(hint ? [hint] : [])];
  });
  /** The results as text: the values under comment lines carrying what the panel says beside
   *  them — the verdict and the condition it was asked at, what the run rests on that the document
   *  did not state (runCaveats: a noise source other than the table's own and every fallback, a
   *  corner or temperature a table filled in, a bias left at its default, an assumed DC input), the
   *  numbers read at the characterization width, and every warning and note. A pasted number then
   *  carries its caveats with it. The values without a number are named too. */
  function resultsText(): string {
    const rows = Object.entries(result?.values ?? {})
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
      .map(([k, v]) => {
        const mark = errors.value('', shownPoint, k, v, { what: '', unit: unitOf(k) });
        return `${sheetFile.withDots(k)}\t${formatEng(v)}${mark ? ` ${mark.text.replace(/\u00a0/g, ' ')} table error` : ''}`;
      });
    const without = result ? namesWithoutNumber(result) : [];
    const plain = (text: string): string => text.replace(/\u00a0/g, ' ');
    // A finding that is the reason is not repeated as a warning.
    const isReason = (w: string): boolean => reason.some((x) => plain(w).includes(plain(x)));
    const warnings = allMarks.map(({ warning, text: { brief, fixText } }) =>
      brief ? [lineText(briefLine(brief)), fixText].filter(Boolean).join(' · ') : warning.message,
    );
    const head = [
      `# ${cfg.title}`,
      `# ${wordOf(badgeVerdict)}${verdictPlace}${refKey && (several || openPoints.length) ? ` · values at ${condText(refKey)}` : ''}`,
      ...(reason.length ? [`# reason: ${plain(reason.join(' · '))}`] : []),
      ...(result ? runCaveats(result, { isOutsideSaid: true }).sentences : []).map(
        (c) => `# rests on: ${c}`,
      ),
      ...(unscaled.length ? [`# at w0, not scaled: ${unscaled.join(', ')}`] : []),
      // The text has no "why" and no load prompt, so it lists what the banner leaves to them.
      ...warnings.filter((w) => !isReason(w)).map((w) => `# warning: ${w}`),
      ...(outdatedText ? [`# warning: ${outdatedText}`] : []),
      // The text has no hatch, so it names each value without a number.
      ...(without.length ? [`# ${VERDICT_WORDS['not-calculated']}: ${without.join(', ')}`] : []),
      // Such a number is none of the design, so it is not in the list below.
      ...missed.flatMap(({ ref, fails }) =>
        fails?.at ? [`# not met: ${lineText(briefLine(o.words.briefIn(ref, fails)))}`] : [],
      ),
      // The text has no row beside a note, so the note names its value.
      ...infoNotes.map((w) => `# note: ${isInRow(w) ? `${w.location}: ` : ''}${noteText(w)}`),
      ...(unitsNote ? [`# note: ${unitsNote}`] : []),
      ...(widthsNote ? [`# note: ${widthsNote}`] : []),
      ...boundGroups.map((g) => `# note: ${boundNote(g)}`),
      ...errorNotes.map((n) => `# note: ${n}`),
      ...(errorState.here ? [`# ${ERROR_UNKNOWN}`] : []),
    ];
    return [...head, ...rows].join('\n');
  }
  /** The DC wiring check's verdict on the run shown, in a few words and the badge's class — none
   *  for a sheet that says it is not a circuit or names no wiring (see NodesReport.state). */
  const wiring = $derived.by((): { text: string; cls: string } | null => {
    const n = result?.nodes;
    if (!n || n.state === 'not-applicable') return null;
    if (n.state === 'not-evaluated') return { text: 'wiring not checked', cls: 'skip' };
    if (n.state === 'checked-clean') return { text: 'wiring clean', cls: 'ok' };
    return {
      text: `${n.findings} wiring ${n.findings === 1 ? 'finding' : 'findings'}`,
      cls: 'warn',
    };
  });

  /** How many notes the Details tab has. */
  const count = $derived(
    rangeNotes.length +
      boundGroups.length +
      errorNotes.length +
      (unitsNote ? 1 : 0) +
      (widthsNote ? 1 : 0) +
      (o.report() ? 1 : 0),
  );

  return {
    resultsText,
    get marks() {
      return marks;
    },
    get rangeNotes() {
      return rangeNotes;
    },
    get unitsNote() {
      return unitsNote;
    },
    get widthsNote() {
      return widthsNote;
    },
    get unitNames() {
      return unitNames;
    },
    get errorState() {
      return errorState;
    },
    get errorNotes() {
      return errorNotes;
    },
    get unscaled() {
      return unscaled;
    },
    get count() {
      return count;
    },
    get wiring() {
      return wiring;
    },
  };
}
