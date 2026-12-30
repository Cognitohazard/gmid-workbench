<script lang="ts">
  // The verdict of a design at each condition and at each corner of its operating range: a table of the conditions,
  // where there are several, and under it a list of the corners. The count in the head of the panel is of the same
  // points.
  import {
    addressOf,
    sameCondition,
    conditionKeyId,
    conditionPartText,
    CONDITION_SEP,
    rangePoints,
    namingRangeEnds,
    pointCheck,
    conditionVerdict,
    formatQuantity,
    UNIT_SPACE,
    fallbackSentences,
    noiseSourcesIn,
    deviceName,
    noPointLine,
    checkLabelOf,
    besideText,
    checkMarginText,
    paramLabelOf,
    lineText,
    type RangeEndReport,
    type QAWarning,
    type ConditionKey,
    type ConditionRun,
    type MissedCheck,
    type CompliancePoint,
    type Line,
    type OtherMiss,
    type PointMargin,
    isTypedMiss,
    briefLine,
    briefOf,
  } from '@gmid/mostab-core';
  import { noiseLine } from './approx';
  import type { Calculation } from './calculationHost.svelte';
  import CheckName from './CheckName.svelte';
  import { valueText } from './eng';
  import type { CheckMarks, ErrorMark as Mark, ErrorPoint } from './errorHost.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import type { FileHost } from './fileHost.svelte';
  import { MARKS } from './filerows';
  import { CONTROL_HELP } from './help';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import { escapeHtml } from './labels';
  import BriefValues from './BriefValues.svelte';
  import {
    marksIn,
    SAME_WIDTH,
    keyOf,
    type ResultWords,
    type MarkedLine,
  } from './resultWords.svelte';
  import { partWords, type SheetTables } from './sheetTables.svelte';
  import {
    lookOf,
    shownAs,
    wordOf,
    passes,
    isNear,
    noAnswer,
    misses,
    pointWord,
    type ShownVerdict,
  } from './verdict';
  import VerdictGlyph from './VerdictGlyph.svelte';
  import type { VerdictWords } from './verdictWords.svelte';

  let {
    calculation,
    files,
    tables,
    words,
    verdict,
    links,
  }: {
    calculation: Calculation;
    /** The open sheet. */
    files: FileHost;
    tables: SheetTables;
    words: ResultWords;
    verdict: VerdictWords;
    links: ItemLinks;
  } = $props();

  const { errors, condText, condLabel } = $derived(calculation);
  const { waiting, shownSheet, rrCut, runs, refRun, refKey, result } = $derived(calculation);
  const { multi, holding, agg } = $derived(calculation);
  const { missingDevices, missingTypes } = $derived(tables);
  const { ofWidth, endName, ownLines, pointText, shortReason, checkIdText, withMarks, withinAt } =
    $derived(words);
  const { briefOfMiss, missMarks, missAt, saidAtField, sizedWords, unitOf } = $derived(words);
  const { unfound, endNames } = $derived(words);
  const { reasonLines } = $derived(verdict);
  /** The lines of the sheet, as it is written. */
  const cfg = $derived(files.counted.lines);
  /** The operating axes of this sheet. */
  const sheetAxes = $derived((shownSheet.operatingAxes ?? []).map((a) => a.param));
  const noiseText = $derived(noiseLine(result ? noiseSourcesIn(result) : []));

  /** A condition row's own noise line where it differs from the detail's: a corner table without
   *  `sth` or `gmb` reads its noise figures — and the noise checks — by the estimate or the
   *  no-gmb form there, which the line above the detail does not say. The fallbacks in full are
   *  in the row's tooltip. */
  const rowNoiseNotes = (r: ConditionRun): string[] => {
    const sized = r.result ? noiseSourcesIn(r.result) : [];
    const line = noiseLine(sized);
    if (!line || line === noiseText) return [];
    return [
      `≈ noise at ${condText(r.key)}: ${line}`,
      ...fallbackSentences(sized.flatMap((d) => d.fallbacks)),
    ];
  };
  /** Whether the fields say all of why the design point on the screen is undetermined. */
  const pointSaidAtField = $derived(
    !!result?.designPoint?.failed.length && result.designPoint.failed.every(saidAtField),
  );
  /** Whether the sheet claims an operating range at all — read from the doc, so the range
   *  column is there even when no condition could be evaluated. */
  const hasRange = $derived(rangePoints(rrCut).length > 0);
  /** The one reason that every point of a condition gives where the engine ran none of them. */
  const sharedReason = (r: ConditionRun): Line | undefined => {
    if (r.result) return undefined;
    const whys = r.points.map((pt) => shortReason(r, pt));
    const [first] = whys;
    return first && whys.every((l) => l && lineText(l) === lineText(first)) ? first : undefined;
  };
  /** A checked point can have a verdict where some of its numbers are missing. It has its sizes too. */
  const designCell = (r: ConditionRun): string =>
    r.state === 'evaluated' || (r.design === 'checked' && !noAnswer(r.points[0]))
      ? sizedWords(r)
      : '';
  /** A condition's verdict: the worst of its own points (conditionVerdict). */
  const rowVerdict = (r: ConditionRun): ShownVerdict => shownAs(conditionVerdict(r));
  /** How many of the row's corners comply — the design point and each range end, the same
   *  corners the count beside the selection holds: the count before "corners comply", or '' where the row has
   *  no range ends. */
  const rowCornerCount = (r: ConditionRun): string =>
    r.points.length < 2 ? '' : `${r.points.filter(passes).length} of ${r.points.length}`;
  /** The range cell's tooltip: each range end of the row, named, with its answer. */
  const rangeTitle = (r: ConditionRun): string =>
    r.points
      .slice(1)
      .map((pt) => `${endName(pt.rangeEnd ?? '')}: ${pointText(r, pt)}`)
      .join('\n');
  const runClass = (r: ConditionRun): string => {
    const v = conditionVerdict(r);
    return v?.notCompared ? '' : lookOf(v?.verdict).row;
  };
  /** A condition as the corner table writes it: its corner, then its temperature. */
  const condCell = (key: ConditionKey): string => {
    const parts = Object.entries(key).map(([k, v]) => conditionPartText(k, v));
    return parts.length ? parts.join(CONDITION_SEP) : condText(key);
  };
  /** What a row reports: the check that binds at the design point, where its margin was read
   *  there (pointCheck), and the range end that fails worst, else the one that misses worst within its table
   *  error, else the first that misses without a margin, else the first with no verdict that passes. An end that fails on a width alone repeats the design point, so the row leaves it out. */
  const rowPoints = (r: ConditionRun) => {
    const ends = r.points
      .map((pt, i) => ({ pt, at: pt.rangeEnd === undefined ? undefined : pointCheck(r, i) }))
      .filter(({ pt, at }) => pt.rangeEnd !== undefined && !passes(pt) && !(at && ofWidth(at.id)));
    const failing = ends
      .filter((e) => misses(e.pt) && e.at)
      .sort(
        (x, y) => Number(isNear(x.pt)) - Number(isNear(y.pt)) || x.at!.marginPct - y.at!.marginPct,
      );
    return {
      centre: pointCheck(r, 0),
      end: failing[0] ?? ends.find((e) => misses(e.pt)) ?? ends[0],
    };
  };
  /** Whether a row's own point has no margin to report, so that the row gives the reason. */
  const unread = (r: ConditionRun): boolean => !passes(r.points[0]) && !pointCheck(r, 0);
  /** That no operating point of a circuit with fixed sizes was found at a condition. */
  const noPointIn = ({ points: [{ verdict }] }: ConditionRun): Line | undefined =>
    verdict && noPointLine(verdict);
  /** The miss of a point that has no operating point: a requirement that fails beside a required value. */
  const besideIn = (r: ConditionRun, pt: CompliancePoint): string | undefined => {
    const { ref, fails } = missAt(r, pt) ?? {};
    return (
      fails?.at &&
      `${checkIdText(keyOf(ref!))} ${checkMarginText(fails)} at ${lineText(besideText(fails.at))}`
    );
  };
  /** The row's detail in one line. The verdict has its own cell, so a condition with no margin to
   *  read gives its reason here, and any other gives its margins. The rest of the reason is one
   *  click away (runDetail). */
  const runSummary = (r: ConditionRun): { text: string; within?: CheckMarks['within'] }[] => {
    if (unread(r)) {
      const beside = besideIn(r, r.points[0]);
      if (beside) return [{ text: beside }];
      const why = noPointIn(r) ?? shortReason(r, r.points[0]);
      return why ? [{ text: lineText(why) }] : [];
    }
    const { centre, end } = rowPoints(r);
    const count = operatingPointsAt(r);
    /** A check with its margin, and the table error of that margin where it is the larger. */
    const margin = (c: PointMargin, rangeEnd?: string, lead = '') => {
      if (c.other) {
        return {
          text: `${lead}${otherMissText(c.other)} at another of ${c.other.otherPoint.points} operating points`,
        };
      }
      if (r.design !== 'sized' && ofWidth(c.id))
        return { text: `${lead}${checkIdText(c.id)}${SAME_WIDTH}` };
      const within = withinAt({ key: r.key, rangeEnd }, c.id);
      return {
        text: `${lead}${checkIdText(c.id)} ${within?.margin ?? checkMarginText(c)}`,
        within,
      };
    };
    const lead = end ? `${endName(end.pt.rangeEnd ?? '')}: ` : '';
    return [
      ...(!end
        ? []
        : end.at && misses(end.pt)
          ? [margin(end.at, end.pt.rangeEnd, lead)]
          : [{ text: `${lead}${besideIn(r, end.pt) ?? pointWord(end.pt)}` }]),
      ...(centre ? [margin(centre, undefined, end ? 'with its design values: ' : '')] : []),
      // A miss at another operating point gives the count too.
      ...(count && !centre?.other ? [{ text: `${count} operating points` }] : []),
    ];
  };
  /** What another operating point misses: a requirement with its margin, or a typed value. */
  const otherMissText = ({ ref, fails }: OtherMiss): string =>
    isTypedMiss(ref)
      ? lineText(briefLine(briefOf({ kind: 'fails', data: fails }, ref)!))
      : `${checkIdText(keyOf(ref))} ${checkMarginText(fails)}`;
  /** How many operating points the circuit has at a condition, where it has several. */
  const operatingPointsAt = ({ result }: ConditionRun): number | undefined =>
    result?.operatingPoints?.points.length;
  /** The note a run that held the design carries for each transistor whose current it held as an
   *  ideal source (RangeEndReport / ConditionRun `assumedSource`): the sheet states neither a width
   *  nor a current for it, so the current is held by assumption. */
  const assumedSourceNotes = (paths: readonly string[] | undefined): string[] =>
    paths?.length
      ? [
          `≈ the current of ${paths.map(deviceName).join(', ')} is taken as an ideal source: ` +
            `${paths.length === 1 ? 'its sizing inputs name' : 'their sizing inputs name'} neither a width nor ` +
            `a current, so nothing on the sheet says where the current comes from — state one ` +
            `to model the real source`,
        ]
      : [];
  /** A row's notes. On a held row: that its figures rest on a gate at its design-point value — the
   *  warning a range-end chip carries in its tooltip, here on the row of the condition it was held
   *  at — and on a current held as an ideal source. On any row: where its noise figures come from,
   *  when that is not what the noise line above the detail says (rowNoiseNotes). */
  const rowNotes = (r: ConditionRun): string[] =>
    r.design === 'checked'
      ? [
          ...(r.result?.warnings ?? [])
            .filter((w) => w.rule === 'sheet-ideal-bias')
            .map((w) => `≈ ${w.message}`),
          ...assumedSourceNotes(r.state === 'evaluated' ? r.assumedSource : undefined),
          ...rowNoiseNotes(r),
        ]
      : rowNoiseNotes(r);
  /** The rest of a row's reason, behind its "why": the detail and the fix of the condition's own
   *  reason, or the whole reason of the range end that the row names with no margin. */
  const runDetail = (r: ConditionRun): readonly Line[] => {
    if (unread(r)) {
      const isShort = noPointIn(r) || besideIn(r, r.points[0]);
      return ownLines(r, r.points[0]).slice(isShort ? 0 : 1);
    }
    const { end } = rowPoints(r);
    return end && !end.at ? ownLines(r, end.pt) : [];
  };
  /** The head of the corner table's range column: the operating axes it reads. */
  const cornerAxesWords = $derived(sheetAxes.map(addressOf).join(', '));
  const cornerAxesHead = $derived(cornerAxesWords ? `${cornerAxesWords} corners` : 'Range ends');
  /** A param with its value at a point: `VDD = 1.62 V`. */
  const paramAt = (name: string, v: number): string =>
    `${addressOf(name)}${UNIT_SPACE}=${UNIT_SPACE}${formatQuantity(v, cfg.params.find((q) => q.name === name)?.unit)}`;
  /** The design point as the corners list names it: with the value each operating axis took in
   *  the run on screen. */
  const designPointName = (values: Record<string, number>): string =>
    [
      'design point',
      ...sheetAxes.flatMap((a) => (Number.isFinite(values[a]) ? [paramAt(a, values[a])] : [])),
    ].join(', ');
  /** The verdict a corner chip reads. */
  const cornerVerdict = (pt: CompliancePoint | undefined): ShownVerdict =>
    waiting ? 'not-calculated' : shownAs(pt?.verdict);
  /** The point of a range end at the condition on the screen. */
  const pointOf = (e: RangeEndReport): CompliancePoint | undefined =>
    refRun?.points.find((pt) => pt.rangeEnd === e.name);
  const endMiss = (e: RangeEndReport): MissedCheck | undefined => missAt(refRun, pointOf(e));
  const endLines = (e: RangeEndReport): readonly Line[] => {
    const pt = pointOf(e);
    return pt ? ownLines(refRun!, pt) : [];
  };
  const endReason = (e: RangeEndReport): Line | undefined => {
    const pt = pointOf(e);
    return pt && shortReason(refRun!, pt);
  };
  /** What a corner chip with no reasons under it takes from the table error: the digits of its margin. */
  const cornerMarks = (m: MissedCheck): CheckMarks => ({ within: withinAt(m.at, keyOf(m.ref)) });

  /** A param's value as prose reads it: in its display unit where it has one, with its unit. */
  const paramValueText = (name: string, v: number, trailing = false): string => {
    const p = cfg.params.find((q) => q.name === name);
    return valueText(v, unitOf(name), p?.displayUnit, trailing);
  };

  // Every figure is kept, so the same value at sibling corners reads to the same figures.
  const rangeEndSolved = (e: RangeEndReport): { name: string; text: string; mark?: Mark }[] =>
    Object.entries(e.solved).map(([name, v]) => {
      const p = cfg.params.find((q) => q.name === name);
      return {
        name,
        text: `${paramLabelOf(cfg, name)} ${paramValueText(name, v, true)}`,
        mark: errors.value(`end:${e.name}.${name}`, endPoint(e), name, v, {
          what: `the ${escapeHtml(paramLabelOf(cfg, name))} at ${escapeHtml(endName(e.name))}`,
          unit: unitOf(name),
          display: p?.displayUnit,
        }),
      };
    });
  /** A range end of the condition on the screen, as a point. */
  const endPoint = (e: RangeEndReport): ErrorPoint | undefined =>
    refKey && { key: refKey, rangeEnd: e.name };
  /** The reason line of a range end, with the marks of the values it quotes. */
  const endLine = (e: RangeEndReport, l: Line): MarkedLine =>
    withMarks(l, endPoint(e), `end:${e.name}`);
  /** The notes of the axes that each corner sits on. */
  const rangeEndNote = $derived.by(() => {
    const axisNote = new Map((cfg.operatingAxes ?? []).map((a) => [a.param, a.note]));
    return new Map(
      rangePoints(cfg).map((pt) => [
        pt.name,
        pt.corner
          .map((c) => axisNote.get(c.param))
          .filter(Boolean)
          .join(' · ') || undefined,
      ]),
    );
  });
  /** The run's own non-info diagnostics — a device read beyond its table is not sized there, and
   *  the chip must show why the point has no answer. */
  const rangeEndWarns = (e: RangeEndReport): QAWarning[] =>
    e.warnings.filter((w) => w.severity !== 'info');
  /** A diagnostic's mark: ≈ for a gate at its design-point value, which makes the figures
   *  approximate, and ! for any other warning. */
  const warnMark = (w: QAWarning): string => (w.rule === 'sheet-ideal-bias' ? '≈' : '!');
  /** A range-end chip's mark: ! when the run carries a warning, else ≈ when its figures are
   *  approximate (an ideal bias, or a current held as an ideal source), else none. */
  const rangeEndMark = (e: RangeEndReport): string => {
    const warns = rangeEndWarns(e);
    if (warns.some((w) => warnMark(w) === '!')) return '!';
    return warns.length || e.assumedSource?.length ? '≈' : '';
  };
  // The tooltip carries WHICH point was checked (the resolved overrides), the authored note,
  // any run diagnostics, and — whenever the sized design does not comply there — the full detail, because
  // the chip clamps long solver messages with an ellipsis. The concept-level help lives on the
  // group label.
  const rangeEndTitle = (e: RangeEndReport, lines: readonly Line[]): string => {
    const warns = rangeEndWarns(e)
      .map((w) => `${warnMark(w)} ${namingRangeEnds(w.message, endNames)}`)
      .join('\n');
    // The name the sheet gives the end comes first: it is how a warning or an export refers to it.
    const at = e.corner
      ? `corner at ${endName(e.name)}`
      : `range end "${e.name}": ${endName(e.name)}`;
    return [
      at,
      rangeEndNote.get(e.name),
      warns,
      ...assumedSourceNotes(e.assumedSource),
      lines.map(lineText).join(' '),
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  /** The table roles, stated on the checks and corner tables' elements. A narrow panel lays those
   *  tables out as blocks and flex rows, and a browser that then drops the elements' own table
   *  semantics keeps these. They are written as expressions, not literals, because the
   *  accessibility lint reads a literal role equal to the element's own as redundant. */
  const ROLE = {
    table: 'table',
    rowgroup: 'rowgroup',
    row: 'row',
    columnheader: 'columnheader',
    cell: 'cell',
  } as const;
</script>

<!-- What a corner chip gives of its miss. The design's own point gives the values of a width that is
     too small, and every other corner only its name. -->
{#snippet cornerMiss(m: MissedCheck, marks: CheckMarks, own: boolean)}
  {@const id = keyOf(m.ref)}
  {#if !own && ofWidth(id)}<CheckName
      {id}
      text={checkLabelOf(shownSheet, id)}
      {words}
      {links}
    />{SAME_WIDTH}{:else}<BriefValues
      brief={briefOfMiss(m)}
      check={id}
      {marks}
      isAdvisory={!m.critical}
      {words}
      {links}
    />{/if}
{/snippet}

<!-- What follows a margin that is smaller than its table error. -->
{#snippet withinNote(within: CheckMarks['within'], id = '')}
  {#if within}<span class="within" data-within-error={id}
      >, within its table error of {within.error}</span
    >{/if}
{/snippet}

<!-- An advisory target never decides a corner's verdict, but one that is missed there is
 said beside it, with the mark of a miss, so "compliant" never hides it. -->
<!-- Every corner chip reads one way: its verdict, then a "·" before the next segment. -->
{#snippet advisoryFails(at: CompliancePoint['verdict'])}
  {@const n = waiting || at?.verdict === 'undetermined' ? 0 : (at?.missed?.length ?? 0)}
  {#if n}<span class="advf" data-advisory-fails={n}
      ><span class="g fail">{MARKS.fail[1]}</span>
      {n}
      {n === 1 ? 'target missed' : 'targets missed'}</span
    >
    ·{/if}
{/snippet}

<!-- Every selected condition, each with its own two answers and its own label. The aggregate
 in the verdict sentence is a fold of exactly these rows, and never replaces them. Holding the
 nominal design at one condition is two of them: where it was sized, and in a corner check. -->
{#if multi || holding}
  <div class="gh" data-corner-head>
    Corners{#if agg.base}
      <span class="x">· the design sized at {condText(agg.base)}, checked at each condition</span
      >{/if}
  </div>
  <div class="sscroll">
    <table class="scorntab" role={ROLE.table}>
      <thead role={ROLE.rowgroup}>
        <tr role={ROLE.row}>
          <th role={ROLE.columnheader}>Condition</th>
          <th role={ROLE.columnheader}>Sized</th>
          <th role={ROLE.columnheader}>Verdict</th>
          {#if hasRange}<th role={ROLE.columnheader} data-range-head>{cornerAxesHead}</th>{/if}
          <th role={ROLE.columnheader}>Detail</th>
        </tr>
      </thead>
      <tbody role={ROLE.rowgroup}>
        {#each runs as r (conditionKeyId(r.key))}
          {@const detail = waiting ? [] : runDetail(r)}
          {@const summary = waiting ? [] : runSummary(r)}
          {@const notes = waiting ? [] : rowNotes(r)}
          {@const count = waiting ? '' : rowCornerCount(r)}
          {@const cls = waiting ? '' : runClass(r)}
          {@const verdict = waiting ? 'not-calculated' : rowVerdict(r)}
          <tr
            role={ROLE.row}
            class="st-{cls}"
            class:hl={cls === 'no'}
            data-corner-row={condLabel(r.key)}
          >
            <td role={ROLE.cell} class="ccond">{condCell(r.key)}</td>
            <td role={ROLE.cell} class="cdes" title={CONTROL_HELP.cornerDesign}>{designCell(r)}</td>
            <td role={ROLE.cell} class="ccl"><VerdictGlyph {verdict} /> {wordOf(verdict)}</td>
            {#if hasRange}<td role={ROLE.cell} class="ccv" title={rangeTitle(r)}
                >{#if count}<VerdictGlyph {verdict} />
                  {count}
                  {#if cornerAxesWords}<span class="caxes">{`${cornerAxesWords} `}</span
                    >{/if}corners comply{/if}</td
              >{/if}
            <td role={ROLE.cell} class="ccd"
              >{#if notes.length}≈&nbsp;{/if}{#each summary as s, k (k)}{k
                  ? ' · '
                  : ''}{s.text}{@render withinNote(
                  s.within,
                )}{/each}{#if detail.length || notes.length}
                <details class="swhy cwhy">
                  <summary>why</summary>
                  {#each detail as l, k (k)}<p><ItemLine line={l} {links} /></p>{/each}
                  {#each notes as d, k (k)}<p>{d}</p>{/each}
                </details>{/if}</td
            >
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{#if (multi || holding) && result && refKey}
  <p class="scap sstamp">
    The rows above have the numbers at <b>{condText(refKey)}</b>{#if holding && agg.base}, with the
      hardware sized at <b>{condText(agg.base)}</b>{/if}.
  </p>
{/if}

{#if result?.rangeEnds?.length}
  <!-- The design point's entry reads the same point the compliance count reads. -->
  {@const dpt = refRun?.points[0]}
  {@const dv = cornerVerdict(dpt)}
  {@const dlook = lookOf(dv)}
  {@const dline =
    !dpt || waiting || unfound || passes(dpt)
      ? undefined
      : (reasonLines[0]?.line ?? (pointSaidAtField ? undefined : shortReason(refRun!, dpt)))}
  {@const dmiss = missAt(refRun, dpt)}
  <div class="sedges">
    <span class="glabel" title={CONTROL_HELP.operatingRange}
      >corners{#if runs.length > 1 && refKey}&nbsp;at {condText(refKey)}{/if}</span
    >
    <!-- The design point is a corner too: the compliance count includes it, so the list
     does. -->
    <span class="sedge" data-design-point data-verdict={dv}>
      <span class="vbadge {dlook.cls}"
        ><VerdictGlyph verdict={dv} />
        {wordOf(dv)}</span
      >
      ·
      {@render advisoryFails(dpt?.verdict)}
      {designPointName(result.values)}
      {#if missingDevices.length || missingTypes.length}<i data-load-short
          >· {partWords([...missingDevices, ...missingTypes].flatMap((m) => m.blocks))}</i
        >{:else if dmiss && dline}<i
          >· {@render cornerMiss(dmiss, cornerMarks(dmiss), refRun?.design === 'sized')}</i
        >{:else if dline}<i>· <ItemLine line={dline} {links} /></i>{/if}
    </span>
    {#each result.rangeEnds as e (e.name)}
      {@const lines = waiting ? [] : endLines(e)}
      {@const short = waiting ? undefined : endReason(e)}
      {@const solved = rangeEndSolved(e)}
      {@const v = waiting ? undefined : e.verdict?.verdict}
      {@const miss = waiting ? undefined : endMiss(e)}
      {@const word = waiting ? undefined : shownAs(e.verdict)}
      {@const look = lookOf(word)}
      <span
        class="sedge"
        title={rangeEndTitle(e, lines)}
        data-range-end={e.name}
        data-corner={e.corner && e.name}
        data-verdict={word ?? 'not-calculated'}
      >
        <span class="vbadge {look.cls}"
          ><VerdictGlyph verdict={word} /> {wordOf(word ?? 'not-calculated')}</span
        >
        ·
        {@render advisoryFails(e.verdict)}
        {endName(e.name)}{#if !waiting && rangeEndMark(e)}&nbsp;{rangeEndMark(e)}{/if}
        {#if v === 'compliant'}{#each solved as s (s.name)}<i
              >· {s.text}<ErrorMark mark={s.mark} about={s.name} />&nbsp;</i
            >{/each}{:else if miss}<i
            >· {@render cornerMiss(miss, missMarks(miss, `end:${e.name}`), false)}</i
          >{:else if short}<i>· <ItemLine line={endLine(e, short)} {links} /></i>{/if}
      </span>
    {/each}
  </div>
  {#each result.rangeEnds as e (e.name)}
    {@const v = waiting ? undefined : e.verdict?.verdict}
    {#if v === 'compliant'}
      {#each rangeEndSolved(e) as s (s.name)}<ErrorReason mark={s.mark} />{/each}
    {:else if v && endMiss(e)}
      {@const marks = missMarks(endMiss(e)!, `end:${e.name}`)}
      <ErrorReason mark={marks.lhs} /><ErrorReason mark={marks.rhs} />
    {:else if v}
      {#each endLines(e).slice(0, 1) as l, i (i)}
        {#each marksIn(endLine(e, l)) as mark, k (k)}<ErrorReason {mark} />{/each}
      {/each}
    {/if}
  {/each}
  <!-- Over several conditions the count takes every condition's corners, so the list names
   them all: each other condition's, grouped under it, in the words of its own run. -->
  {#if runs.length > 1}
    {#each runs.filter((r) => !refKey || !sameCondition(r.key, refKey)) as r (conditionKeyId(r.key))}
      {@const shared = sharedReason(r)}
      <div class="sedges" data-corners-at={condLabel(r.key)}>
        <span class="glabel">at {condText(r.key)}</span>
        {#if shared}<span class="sshared" data-shared-reason
            ><ItemLine line={shared} {links} /></span
          >{/if}
        {#each r.points as pt (pt.rangeEnd ?? '')}
          {@const w = cornerVerdict(pt)}
          {@const why = waiting ? undefined : shortReason(r, pt)}
          {@const miss = missAt(r, pt)}
          {@const lk = lookOf(w)}
          <span
            class="sedge"
            data-design-point={pt.rangeEnd === undefined ? '' : undefined}
            data-range-end={pt.rangeEnd}
            data-verdict={w}
          >
            <span class="vbadge {lk.cls}"><VerdictGlyph verdict={w} /> {wordOf(w)}</span>
            ·
            {@render advisoryFails(pt.verdict)}
            {pt.rangeEnd !== undefined
              ? endName(pt.rangeEnd)
              : designPointName(r.result?.values ?? {})}
            {#if why && miss}<i
                >· {@render cornerMiss(
                  miss,
                  cornerMarks(miss),
                  r.design === 'sized' && pt.rangeEnd === undefined,
                )}</i
              >{:else if why && !shared}<i>· <ItemLine line={why} {links} /></i>{/if}
          </span>
        {/each}
      </div>
    {/each}
  {/if}
{/if}

<style>
  .sshared {
    font-size: var(--head);
    color: var(--muted);
  }
  /* The verdicts of a result that is older than the values on the screen. They keep their words. */
  :global(.old) .ccl,
  :global(.old) .ccv {
    color: var(--muted);
  }
  :global(.old) .vbadge {
    background: none;
    border: 1px solid var(--rule);
    box-shadow: none;
    color: var(--muted);
  }
  .sstamp {
    color: var(--muted);
  }

  /* ---------- The corner table */
  .scorntab {
    font-size: var(--row);
  }
  .scorntab td {
    height: auto;
    min-height: var(--h-row);
    line-height: var(--h-row);
  }
  .scorntab th {
    font: var(--t-head);
    font-size: var(--head);
    color: var(--muted);
    text-align: left;
    padding: var(--s-1) var(--s-3) var(--s-0) 0;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  .scorntab td {
    padding: 0 var(--s-3) 0 0;
    border-bottom: 1px solid var(--rule);
  }
  .scorntab td {
    vertical-align: top;
  }
  .scorntab .cdes {
    color: var(--muted);
    white-space: nowrap;
  }
  .scorntab .ccond {
    font-family: var(--mono);
    font-weight: 600;
    white-space: nowrap;
  }
  /* The detail is the run's own words, often long: one line, whole in the row's tooltip. */
  .scorntab .ccd {
    color: var(--muted);
    width: 100%;
    max-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scorntab .ccl,
  .scorntab .ccv {
    white-space: nowrap;
  }
  /* The axes the corners are on: the column head names them wide; narrow, where the head is
     hidden, the row names them itself. */
  .scorntab .caxes {
    display: none;
  }
  .scorntab tr.st-ok .ccl {
    color: var(--ok);
  }
  .scorntab tr.hl {
    background: var(--fail-tint);
  }
  .scorntab tr.st-near .ccl {
    color: var(--near);
  }
  .scorntab tr.st-no .ccl {
    color: var(--fail);
  }
  .scorntab tr.st-skip {
    color: var(--muted);
  }
  /* A table wider than a narrow panel scrolls in its own box, not the whole panel. The box also holds the
     hidden head of the table, which would make the page around the sheet scroll. */
  .sscroll {
    position: relative;
    overflow-x: auto;
    min-width: 0;
  }
  /* The corner table reads the width of the result column, as the checks table does. Where its
     columns do not fit side by side, each row lays out as a line of condition, design, verdict
     and corners, with its detail on a line of its own underneath, whole and wrapped:
     nothing is cut at the edge and nothing scrolls. Wide, it is the table as it is. */
  @container (max-width: 40rem) {
    /* Hidden on the screen and still read by a screen reader. */
    .scorntab thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .scorntab,
    .scorntab tbody {
      display: block;
    }
    .scorntab tr {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: var(--s-3);
      padding: var(--s-1) 0;
      border-bottom: 1px solid var(--rule);
    }
    .scorntab td {
      border-bottom: 0;
      padding: 0;
    }
    /* The axes make the count longer; it wraps inside the line rather than run past the panel. */
    .scorntab .ccv {
      white-space: normal;
    }
    .scorntab .caxes {
      display: inline;
    }
    /* An empty cell (a condition not sized) takes no place and no gap in the line. */
    .scorntab td:empty {
      display: none;
    }
    .scorntab .ccd {
      flex-basis: 100%;
      width: auto;
      max-width: none;
      overflow: visible;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  .scorntab {
    border-collapse: collapse;
    width: 100%;
  }

  /* ---------- Range ends of the operating range */
  .sedges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin-top: var(--s-2);
  }
  /* An advisory target missed at a corner, in the colour that its row in the checks table has. */
  .advf {
    color: var(--fail);
  }
  /* A corner chip holds its reason in full: it wraps, and is never cut. */
  .sedge {
    display: inline-block;
    font-size: var(--head);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid currentColor;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .sedge i {
    font-style: normal;
  }
  .sedge :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
</style>
