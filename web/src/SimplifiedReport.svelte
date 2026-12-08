<script lang="ts">
  // The sheet solved on its simplified circuit, in a place of its own below the checks: a step
  // toward the design, never the design. Every value here is drawn as approximate and carries no
  // status colour; only the values it found sit beside the design's, and none of them appears in a
  // field, a check row or an export. The sentences are the engine's (simplifiedText), less the
  // values and the misses, which the two tables carry.
  import {
    formatQuantity,
    formatTick,
    simplifiedText,
    type RelationField,
    type SheetBlockReport,
    type SheetDoc,
    solvedValuesIn,
    type SheetResult,
    type SimplifiedReport,
  } from '@gmid/mostab-core';
  import { declaredWords } from './labels';

  let { report, result, doc }: { report: SimplifiedReport; result: SheetResult; doc: SheetDoc } =
    $props();

  const text = $derived(simplifiedText(report, { tables: true }));

  const declaredText = $derived(declaredWords(report.declared));

  /** The blocks whose devices a declaration covers but leaves as they are: diode-connected. */
  const diodes = $derived.by((): string[] => {
    const out: string[] = [];
    const walk = (list: readonly SheetBlockReport[] | undefined, at: string): void => {
      for (const b of list ?? []) {
        if (b.simplification?.read && b.simplification.diode) out.push(at + b.name);
        walk(b.blocks, `${at}${b.name}.`);
      }
    };
    walk(result.blocks, '');
    return out;
  });

  /** The head's note: the declarations, and the devices they leave as they are. */
  const headNote = $derived(
    diodes.length
      ? `${declaredText} · ${diodes.join(', ')} ${diodes.length === 1 ? 'is' : 'are'} diode-connected and the same on both circuits`
      : declaredText,
  );

  /** Each solved param's value on the full circuit, keyed as the report keys its own. */
  const design = $derived(solvedValuesIn(doc, result));

  const values = $derived(
    Object.entries(report.values).map(([k, v]) => ({
      name: k,
      simplified: v,
      design: design[k],
      unit: report.units?.[k] ?? '',
    })),
  );

  const KIND: Record<RelationField, string> = {
    designConstraint: 'design constraint',
    solveFor: 'equation',
    hold: 'hold',
  };

  /** A number in the report's own unit, with a true minus; where the engine gives none, the
   *  number with its prefix set off by a space, as the axes write it ("9.467 µ"). */
  const q = (v: number, unit: string | undefined): string =>
    !Number.isFinite(v)
      ? '—'
      : (unit && unit !== '1' ? formatQuantity(v, unit) : formatTick(v, 4)).replace(/^-/, '−');
  /** A found value: with its unit, or a plain number for a ratio. */
  const qv = (v: number, unit: string): string =>
    (unit && unit !== '1') || !Number.isFinite(v) ? q(v, unit) : String(Number(v.toPrecision(4)));

  /** How far a relation misses, as a multiple of its tolerance, to two significant figures. */
  const ratio = (miss: number, tol: number): string => {
    const r = Math.abs(miss) / tol;
    if (!Number.isFinite(r)) return '—';
    return Number(r.toPrecision(2)).toLocaleString('en-US').replace(/,/g, ' ');
  };
</script>

<section class="simrep" data-simplified data-outcome={report.outcome}>
  <div class="shd">
    <b>Simplified circuit — not the design</b>
    <span class="note" data-simplified-declared>{headNote}</span>
  </div>
  <div class="sbd">
    <div class="lbl">How it was found</div>
    {#each text.segments as l, k (k)}<p class="how">
        {#each l as seg, j (j)}{#if seg.kind === 'text'}{seg.text}{:else}<code>{seg.text}</code
            >{/if}{/each}
      </p>{/each}
    {#if values.length}
      <div class="lbl">Found values, beside the design’s</div>
      <div class="scroll">
        <table data-simplified-values>
          <thead>
            <tr>
              <th class="l">Unknown</th>
              <th>Simplified circuit</th>
              <th>Design (full circuit)</th>
            </tr>
          </thead>
          <tbody>
            {#each values as v (v.name)}
              <tr data-value={v.name}>
                <td class="l"><code>{v.name}</code></td>
                <td><span class="sv">{qv(v.simplified, v.unit)}</span></td>
                <td>{v.design === undefined ? '—' : qv(v.design, v.unit)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if report.cost?.length}
      <div class="lbl">What the simplification costs, relation by relation</div>
      <p class="cap">
        Each relation as the sheet writes it, both sides read on the full circuit at the simplified
        values, and how far they miss against the engine’s tolerance for that relation.
      </p>
      <div class="scroll">
        <table class="cost" data-simplified-cost>
          <thead>
            <tr>
              <th class="l">Solves</th>
              <th class="l">Relation</th>
              <th class="l">Kind</th>
              <th>Left side</th>
              <th>Right side</th>
              <th>Miss</th>
              <th>Tolerance</th>
              <th>Miss ÷ tolerance</th>
            </tr>
          </thead>
          <tbody>
            {#each report.cost as c (c.name + c.field)}
              {@const miss = c.lhs - c.rhs}
              <tr data-cost={c.name}>
                <td class="l"><code>{c.name}</code></td>
                <td class="l"><code>{c.relation.lhs} = {c.relation.rhs}</code></td>
                <td class="l kind wrap">{KIND[c.field]}</td>
                <td>{q(c.lhs, c.unit)}</td>
                <td>{q(c.rhs, c.unit)}</td>
                <td>{q(miss, c.unit)}</td>
                <td>{q(c.tolerance, c.unit)}</td>
                <td>
                  {#if Math.abs(miss) < c.tolerance}within{:else}<span class="approx"
                      >{ratio(miss, c.tolerance)}</span
                    >{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</section>

<style>
  /* A dotted edge in the simplified circuit's own hue over a hatched ground: never a status. */
  .simrep {
    margin: var(--s-1, 0.4rem) 0;
    border: 1.5px dotted var(--sim);
    border-radius: 6px;
    background: repeating-linear-gradient(135deg, var(--sunk) 0 10px, var(--bg) 10px 20px);
    min-width: 0;
  }
  .shd {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.7rem;
    align-items: baseline;
    padding: 0.35rem 0.6rem;
    border-bottom: 1.5px dotted var(--sim);
    background: var(--sim-tint);
    color: var(--sim);
  }
  .shd b {
    font-size: calc(0.85rem * var(--text-scale));
  }
  .note,
  .cap {
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
  .cap {
    margin: 0 0 0.2rem;
  }
  .sbd {
    padding: 0.4rem 0.6rem 0.5rem;
  }
  .lbl {
    margin: 0.35rem 0 0.15rem;
    font-size: calc(0.72rem * var(--text-scale));
    font-weight: 600;
    color: var(--muted);
  }
  .lbl:first-child {
    margin-top: 0;
  }
  .how {
    margin: 0 0 0.15rem;
    font-size: calc(0.82rem * var(--text-scale));
  }
  .scroll {
    overflow-x: auto;
    max-width: 100%;
  }
  table {
    border-collapse: collapse;
    font-size: calc(0.78rem * var(--text-scale));
    background: var(--bg);
  }
  th {
    font-size: calc(0.72rem * var(--text-scale));
    font-weight: 600;
    color: var(--muted);
    text-align: right;
    padding: 0.15rem 0.35rem 0.15rem 0.7rem;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  td {
    font-family: var(--mono);
    text-align: right;
    padding: 0.1rem 0.35rem 0.1rem 0.7rem;
    border-bottom: 1px solid var(--rule);
    white-space: nowrap;
  }
  .l {
    text-align: left;
    padding-left: 0.35rem;
  }
  .kind {
    font-family: var(--sans);
  }
  /* The cost table fits the card: the relation and its kind wrap, the numbers stay on one line. */
  table.cost {
    width: 100%;
  }
  .cost th,
  .cost td {
    padding-left: 0.45rem;
  }
  .wrap {
    white-space: normal;
  }
  /* A rounded ratio: approximate, but a reading of the full circuit, so upright. */
  .approx::before {
    content: '≈ ';
    color: var(--muted);
  }
  /* A value of the simplified circuit: italic, muted, approximate. */
  .sv {
    font-style: italic;
    color: var(--muted);
  }
  .sv::before {
    content: '≈ ';
    font-style: normal;
    color: var(--sim);
  }
  code {
    font-family: var(--mono);
  }
</style>
