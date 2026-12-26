<script lang="ts">
  // The netlist export of a sheet panel: the run on screen written as a netlist, or why none is written. The
  // dialog itself is SpiceExport.svelte.

  import {
    stopOf,
    noPointLine,
    VERDICT_WORDS,
    simplifiedHint,
    paramLabel,
    lineText,
    sizedNetlist,
    spiceNameClashes,
    type NetlistDevice,
    type SizedNetlist,
  } from '@gmid/mostab-core';
  import type { Calculation } from './calculationHost.svelte';
  import { outsideText } from './correct';
  import type { FileHost } from './fileHost.svelte';
  import type { ResultWords } from './resultWords.svelte';
  import type { SheetTables } from './sheetTables.svelte';
  import SpiceExport from './SpiceExport.svelte';
  import { wordOf } from './verdict';
  import type { VerdictWords } from './verdictWords.svelte';
  import { capital } from './words';

  let {
    calculation,
    files,
    tables,
    words,
    verdict,
    isCalculating,
    onclose,
  }: {
    calculation: Calculation;
    /** The open sheet. */
    files: FileHost;
    tables: SheetTables;
    words: ResultWords;
    verdict: VerdictWords;
    /** Whether the values on the screen are still calculated. */
    isCalculating: boolean;
    onclose: () => void;
  } = $props();

  const { condLabel } = $derived(calculation);
  const { waiting, rrCut, holding, result, refKey, isUnanswered, badgeVerdict } =
    $derived(calculation);
  const { boundBy, spiceModel, spiceTable, spiceTableOf } = $derived(tables);
  const { outsideFields } = $derived(tables);
  const { untoldAtField, reasonOf } = $derived(words);
  const { verdictPlace, outdatedText } = $derived(verdict);
  const cfg = $derived(files.counted.lines);

  /** What the export dialog shows: the netlist and how it is written, or why none is. The verdict and
   *  its reason are the ones the panel shows for the run on screen (the sized design's, while it is held
   *  at another condition); the header carries the verdict and the condition, and the process the tables
   *  declare loads its models. */
  const spice = $derived.by(() => {
    const verdict = badgeVerdict === 'not-calculated' ? undefined : badgeVerdict;
    // The run on screen has a design to write where its own point has one, whatever a corner says.
    const own = result?.designPoint;
    // As segments for the dialog's quote, which marks the names in them. A reason that the panel
    // gives at a field is quoted from there.
    const reasonLines = [
      ...reasonOf(untoldAtField(own), result?.items).map(({ line }) => line),
      ...(own ? simplifiedHint(own) : []),
    ];
    const atFields = cfg.params.flatMap((p) => {
      const out = outsideFields.get(p.name);
      return out ? [{ field: paramLabel(p), html: outsideText(out, p) }] : [];
    });
    const refused = (why: string) => ({
      verdict,
      net: undefined,
      options: {},
      refusal: { why, atFields, reasons: reasonLines },
    });
    if (waiting)
      return refused(
        'A length is being found; the netlist is written once the design is calculated.',
      );
    if (outdatedText)
      return refused(`${outdatedText} Find the length again, or type a number in its field.`);
    if (isCalculating)
      return refused('The sheet is being evaluated; the netlist is written once it is done.');
    if (!result || isUnanswered) return refused('The sheet was not evaluated at this condition.');
    if (own?.verdict === 'no-operating-point')
      return refused(`The design has ${VERDICT_WORDS[own.verdict]}${holding ? ' here' : ''}.`);
    if (own?.verdict === 'non-compliant' && stopOf(own)) {
      const none = noPointLine(own);
      const why = `The design is ${VERDICT_WORDS[own.verdict]}, and not every value was found.`;
      return refused(none ? `${capital(lineText(none))}.` : why);
    }
    if (!own || own.verdict === 'undetermined')
      return refused(`The design is ${VERDICT_WORDS.undetermined}.`);
    if (own.verdict === 'borderline' && stopOf(own))
      return refused('No design was found, although the table error allows one.');
    if (result.withheld && Object.keys(result.withheld).length)
      return refused('Part of the design is withheld, so no design was found.');
    // The netlist names each block's device as the run bound it (bindDeclaredPolarity).
    const net: SizedNetlist = sizedNetlist(boundBy(rrCut).doc, result);
    if (!net.circuit) return refused(net.noCircuit ?? 'This sheet is not a circuit.');
    const unsized = net.devices.filter((d) => !d.sized).map((d) => d.path || 'the sheet’s device');
    if (unsized.length) return refused(`Not every device is sized: ${unsized.join(', ')}.`);
    const clashes = spiceNameClashes(net);
    if (clashes.length)
      return refused(
        `SPICE reads node names without case, so ${clashes.map((g) => `nodes ${g.join(' and ')}`).join(', and ')} would be one node. Rename one of each in the sheet.`,
      );
    const corner = refKey?.corner;
    const temp = refKey?.temp;
    const options = {
      model: spiceModel,
      table: spiceTable,
      pdk: (d: NetlistDevice) => spiceTableOf(d)?.pdk,
      ...(refKey ? { condition: condLabel(refKey) } : {}),
      ...(typeof corner === 'string' ? { corner } : {}),
      ...(typeof temp === 'number' ? { temp } : {}),
      ...(verdict ? { verdict: `${wordOf(verdict)}${verdictPlace}` } : {}),
    };
    return { verdict, net, options, refusal: undefined };
  });
</script>

<SpiceExport
  title={cfg.title}
  verdict={spice.verdict}
  net={spice.net}
  options={spice.options}
  tableOf={spiceTableOf}
  refusal={spice.refusal}
  {onclose}
/>
