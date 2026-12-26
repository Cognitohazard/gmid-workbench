<script lang="ts">
  // What the Details tab of a sheet panel gives of the calculation: the value of each equation, and the
  // operating point of each device that is sized.
  import {
    BASE_QUANTITIES,
    DERIVED_QUANTITIES,
    VERDICT_WORDS,
    describe as describeItem,
    findingLines,
    formatDisplay,
    hasNumber,
    isPureNumberUnit,
    lineText,
    type Item,
    type ItemRef,
    type LinedSheet,
    type SheetBlockReport,
  } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';
  import type { Calculation } from './calculationHost.svelte';
  import Equation from './Equation.svelte';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import { hasList } from './filerows';
  import type { FileValues } from './filevalues';
  import FileValue from './FileValue.svelte';
  import { CONTROL_HELP } from './help';
  import { escapeHtml, mathText, qLabel } from './labels';
  import { numberText } from './sumlist';

  let {
    calculation,
    doc,
    unitOf,
    howFor,
    itemKey,
    errorLine,
    clamp,
  }: {
    calculation: Calculation;
    howFor: FileValues['howFor'];
    /** The sheet as the designer wrote it. */
    doc: LinedSheet;
    /** The unit that a value of the sheet is calculated in, by its name. */
    unitOf: (name: string) => string | undefined;
    /** The key by which a link finds the row of an item. */
    itemKey: (ref: ItemRef) => string;
    /** What a heading says while the errors of the numbers under it are not known. */
    errorLine: Snippet<['all' | 'here', boolean?]>;
    /** A long text on one line until it is opened: its key, its text and its class. */
    clamp: Snippet<[string, string, string]>;
  } = $props();

  const { result, errors, shownPoint } = $derived(calculation);

  /** An item's own text, as one string: a title for the place that shows the item. */
  const itemTitle = (item: Item | undefined): string | undefined =>
    item && item.status !== 'ok'
      ? findingLines(describeItem(item)).map(lineText).join(' ')
      : undefined;
  /** A top-level value of the result by its name: an equation's value, or a solved param's. */
  const valueItem = (name: string): Item | undefined =>
    result?.items?.find(
      (i) => !i.path.length && i.name === name && (i.kind === 'value' || i.kind === 'search'),
    );
  /** Whether a value has no number to show: its item is withheld, or failed with no number. */
  const noNumber = (name: string): boolean => {
    const item = valueItem(name);
    return item !== undefined && !hasNumber(item);
  };
  /** A namespace unit as a reader writes it: Ω, √Hz, squares, and a ratio of like units as none. */
  const unitText = (u: string): string =>
    isPureNumberUnit(u)
      ? ''
      : u.replace('ohm', 'Ω').replace('sqrt(Hz)', '√Hz').replace('^2', '²').replace('1/V', 'V⁻¹');
  /** Each quantity's unit, base and derived; a pass-through column has none. */
  const QUANTITY_UNIT: ReadonlyMap<string, string> = new Map([
    ...BASE_QUANTITIES.map((q): [string, string] => [q.key, unitText(q.unit)]),
    ...DERIVED_QUANTITIES.map((q): [string, string] => [q.key, unitText(q.unit)]),
  ]);
  /** Rows that repeat another under the same name: the gain twice, and the noise densities the
   *  table's own data gives where the rows read in the sheet (`_m`) carry the same figures. */
  const POINT_HIDDEN = new Set(['av0', 'svth', 'vnth']);
  const pointRows = (pt: Record<string, number>): [string, string][] =>
    Object.entries(pt)
      .filter(([k]) => !POINT_HIDDEN.has(k))
      // A ratio reads as a plain number: an SI prefix on one (`200m`) reads as a length.
      .map(([k, v]) => [k, numberText(v, QUANTITY_UNIT.get(k))]);

  /** The operating point of each block, nested blocks included, for the Details tab. */
  const blockPoints = $derived.by(() => {
    const out: { key: string; name: string; point: Record<string, number> }[] = [];
    const walk = (blocks: readonly SheetBlockReport[] | undefined, at: string[]): void => {
      for (const b of blocks ?? []) {
        const path = [...at, b.name];
        if (b.point) out.push({ key: path.join('/'), name: path.join('.'), point: b.point });
        walk(b.blocks, path);
      }
    };
    walk(result?.blocks, []);
    return out;
  });
</script>

<!-- A sized device's full operating point, collapsed: every table quantity at its point. -->
{#snippet opPoint(pt: Record<string, number>, name: string)}
  {@const rows = pointRows(pt).map(([k, v]) => {
    const what = `${qLabel(k)} of ${escapeHtml(name)}`;
    const of = `${name}.${k}`;
    const html = escapeHtml(v);
    const unit = QUANTITY_UNIT.get(k);
    const mark = errors.value(`point:${of}`, shownPoint, of, pt[k], { what, unit });
    return { k, what, value: { html, mark, list: howFor(of, html) } };
  })}
  {@const first = rows.find(({ value }) => hasList(value))?.k}
  <details class="sop" data-op-point={name}>
    <summary title={CONTROL_HELP.operatingPoint}>{name}</summary>
    <div class="sopgrid">
      {#each rows as { k, what, value } (k)}<span class="sopq">{@html qLabel(k)}</span><span
          class="sopv"><FileValue {what} {value} isNext={k !== first} isInText /></span
        ><ErrorReason mark={value.mark} />{/each}
    </div>
  </details>
{/snippet}

{#if result}
  {@const res = result}
  {#if doc.equations.length}
    <details class="svalues" data-values>
      <summary class="gh"
        ><span class="glabel">Values</span><span class="x">· {doc.equations.length}</span
        >{@render errorLine('here', true)}</summary
      >
      <div class="srows">
        {#each doc.equations as eq}
          {@const mark = errors.value(
            `value:${eq.name}`,
            shownPoint,
            eq.name,
            noNumber(eq.name) ? undefined : res.values[eq.name],
            { what: qLabel(eq.name), unit: unitOf(eq.name) },
          )}
          <div class="srow" data-item={itemKey({ kind: 'value', path: [], name: eq.name })}>
            <div class="seq">
              <span><b>{@html qLabel(eq.name)}</b> =</span>
              <Equation expr={eq.expr} />
              {#if noNumber(eq.name)}
                <span class="seqv sval v-none" title={itemTitle(valueItem(eq.name))}
                  >— {VERDICT_WORDS['not-calculated']}</span
                >
              {:else}
                <span class="seqv"
                  ><span class="sval"
                    >{formatDisplay(
                      res.values[eq.name],
                      unitOf(eq.name),
                      undefined,
                      false,
                      true,
                    )}</span
                  ><ErrorMark {mark} about={eq.name} /></span
                >
              {/if}
            </div>
            <ErrorReason {mark} />
            {#if eq.note}{@render clamp(`eq:${eq.name}`, mathText(eq.note), 'snote')}{/if}
          </div>
        {/each}
      </div>
    </details>
  {/if}
  {#if blockPoints.length}
    <div class="spoints" data-op-points>
      <div class="gh">
        <span class="glabel">Operating points</span><span class="x"
          >· {blockPoints.length} {blockPoints.length === 1 ? 'device' : 'devices'}</span
        >{@render errorLine('here')}
      </div>
      {#each blockPoints as b (b.key)}{@render opPoint(b.point, b.name)}{/each}
    </div>
  {/if}
{/if}

<style>
  .sop summary {
    cursor: pointer;
    color: var(--muted);
  }
  /* ---------- Operating points, folded */
  .sop {
    font-size: var(--head);
  }
  .sopgrid {
    display: grid;
    /* A value has room for its table error, which comes later, so no value moves then. */
    grid-template-columns: repeat(auto-fill, 5rem minmax(10rem, 1fr));
    column-gap: var(--s-1);
    grid-auto-flow: dense; /* the values after an open reason stay beside the one it explains */
  }
  .sopgrid :global(.terrwhy) {
    grid-column: 1 / -1;
  }
  .sopv {
    font-family: var(--mono);
  }

  /* ---------- Values the sheet calculates */
  .srows {
    display: flex;
    flex-direction: column;
  }
  .srow {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: var(--s-0) 0;
    border-bottom: 1px solid var(--rule);
  }
  /* The name, the equation, and the value in a column of its own. */
  .seq {
    display: grid;
    /* On a wide screen the space past 48rem is a column of its own, so the value stays near its
       equation. An equation on its own line can use it. */
    grid-template-columns: auto minmax(0, 1fr) auto max(0px, 100% - 48rem);
    align-items: baseline;
    color: var(--ink);
  }
  .seq :global(.eqbox) {
    justify-self: start;
    margin-left: var(--s-2);
    max-width: calc(100% - var(--s-2));
  }
  /* An equation too long for the line of its name takes the next line, over the whole row. */
  .seq :global(.eqbox.long) {
    grid-area: 2 / 1 / auto / -1;
  }
  .seqv {
    grid-area: 1 / 3;
    margin-left: var(--s-3);
  }
  .seq .sval {
    font-family: var(--mono);
    font-weight: 600;
  }
  .v-none {
    font-style: normal;
  }

  /* The rest of the evaluation, one click away. */
  .svalues > summary {
    cursor: pointer;
    list-style-position: inside;
  }
</style>
