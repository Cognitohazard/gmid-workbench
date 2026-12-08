<script lang="ts">
  // Which device property each formula of a sheet leans on, and how hard: one row per named result
  // and per requirement's left side, one column per small-signal property of each sized device,
  // and in each cell the relative change of the row for a 1 % larger property with the design
  // held (devicePropertySensitivities). The view says, beside the table, what it is not: it reads
  // the formulas and does not size or solve the circuit again.
  import {
    deviceWords,
    OWN_DEVICE,
    type PropertyColumn,
    type PropertySensitivities,
  } from '@gmid/mostab-core';
  import { CONTROL_HELP } from './help';
  import { escapeHtml, isRatioZero, qLabel, qPlain, rowLabels, signedRatio } from './labels';
  import Why from './Why.svelte';

  let {
    view,
    checkText,
    isCheck,
  }: {
    view: PropertySensitivities;
    /** A requirement or check in the words the panel shows it in. */
    checkText?: (id: string) => string;
    /** Whether a refused row is a requirement or check, not a result. */
    isCheck?: (name: string) => boolean;
  } = $props();

  /** The scripting names, shown in place of the readable names on a click. */
  let showNames = $state(false);
  /** Every row's readable name, no two alike: a result by its symbol, a block's value as the
   *  quantity of that block, a requirement or check by the panel's words for it. */
  /** The rows in two groups, as the sensitivity table separates them: results (with the refused
   *  results), then requirements and checks (with the refused ones). */
  type Group = 'results' | 'checks';
  const refusedIn = $derived({
    results: view.refused.filter((r) => !isCheck?.(r.name)),
    checks: view.refused.filter((r) => isCheck?.(r.name)),
  });
  /** Every row's readable name, no two alike within its group: a result by its symbol, a block's
   *  value as the quantity of that block, a requirement or check by the panel's words for it. A
   *  clash left inside a group names the row's role in words, never its scripting name. */
  const rowNames = $derived({
    results: rowLabels([...view.rows.results, ...refusedIn.results.map((r) => r.name)]),
    checks: rowLabels(
      [...view.rows.checks, ...refusedIn.checks.map((r) => r.name)],
      (n) => checkText?.(n),
      (n) => (n.includes('.') ? 'check of a block' : 'requirement'),
    ),
  });
  /** A row's name as plain text, as the toggle shows it. */
  const rowText = (name: string, group: Group): string =>
    showNames ? name : (rowNames[group].get(name)?.plain ?? name);

  const held = $derived(view.columns.filter((c) => !c.error));
  /** The columns some formula reads; the others are named in one sentence per device. */
  const read = $derived(
    held.filter(
      (c) =>
        c.results.some((r) => r.relPerPct !== 0 && r.relPerPct !== undefined) ||
        c.checks.some((r) => r.relPerPct !== 0 && r.relPerPct !== undefined),
    ),
  );
  /** Column groups by device, in tree order. */
  const groups = $derived.by(() => {
    const out: { device: string; columns: PropertyColumn[] }[] = [];
    for (const c of read) {
      const g = out.find((x) => x.device === c.device);
      if (g) g.columns.push(c);
      else out.push({ device: c.device, columns: [c] });
    }
    return out;
  });
  /** One sentence per device listing what nothing reads, what its table lacks, or that one sizing
   *  stands in several places. */
  /** A column key as the notes write it: its symbol, or the scripting name the toggle shows. */
  const keyHtml = (k: string): string => (showNames ? `<code>${escapeHtml(k)}</code>` : qLabel(k));
  const listHtml = (keys: string[], last: string): string => {
    const ks = keys.map(keyHtml);
    return ks.length > 1 ? `${ks.slice(0, -1).join(', ')} ${last} ${ks[ks.length - 1]}` : ks[0];
  };
  /** The notes under the table, as markup: what no formula reads, per device; what the tables
   *  lack, one line for every device that lacks the same columns; what could not be read; and one
   *  sizing that stands in several places. */
  const notes = $derived.by(() => {
    const out: string[] = [];
    const devices = [...new Set(view.columns.map((c) => c.device))];
    const lacking: Record<string, string[]> = {};
    const later: string[] = [];
    for (const d of devices) {
      const of = view.columns.filter((c) => c.device === d);
      const unread = of.filter((c) => !c.error && !read.includes(c)).map((c) => c.key);
      const missing = of.filter((c) => c.error?.includes('holds no')).map((c) => c.key);
      const broken = of.filter((c) => c.error && !c.error.includes('holds no'));
      const who = escapeHtml(deviceWords(d));
      if (unread.length) out.push(`No formula reads ${listHtml(unread, 'or')} of ${who}.`);
      if (missing.length) {
        const key = missing.join(' ');
        lacking[key] = [...(lacking[key] ?? []), deviceWords(d)];
      }
      for (const c of broken) later.push(escapeHtml(c.error as string));
      const placed = of.find((c) => c.placements)?.placements;
      if (placed)
        later.push(
          `One sizing of ${who} stands in ${placed} places, so its properties move in all of them together; this view cannot answer for one side of the pair.`,
        );
    }
    for (const [key, who] of Object.entries(lacking)) {
      const names = who.map(escapeHtml);
      const many = names.length > 1;
      const list = many
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        : names[0];
      out.push(
        `The ${many ? 'tables' : 'table'} of ${list} ${many ? 'hold' : 'holds'} no ${listHtml(key.split(' '), 'or')} column.`,
      );
    }
    return [...out, ...later];
  });

  const head = (d: string): string => (d === OWN_DEVICE ? 'this sheet' : d);
  const signed = signedRatio;

  function cell(
    c: PropertyColumn,
    row: { relPerPct?: number; why?: string } | undefined,
    what: string,
  ): { text: string; why: string; zero: boolean } {
    const of = `${showNames ? c.key : qPlain(c.key)} of ${deviceWords(c.device)}`;
    if (row?.relPerPct === 0) return { text: '·', why: `${what} does not read ${of}.`, zero: true };
    if (row?.relPerPct !== undefined)
      return {
        text: signed(row.relPerPct),
        why: `${what} moves ${signed(row.relPerPct)}\u00a0% for 1\u00a0% of ${of}.`,
        zero: isRatioZero(row.relPerPct),
      };
    return { text: '', why: row?.why ?? `${what} has no value with ${of} moved.`, zero: false };
  }
</script>

{#snippet rowHead(name: string, group: Group)}
  <th data-row={name} data-row-group={group}
    >{#if showNames}<code>{name}</code>{:else}<span class="words"
        >{@html rowNames[group].get(name)?.html ?? name}</span
      >{/if}</th
  >
{/snippet}

{#snippet refusedRows(group: Group)}
  {#each refusedIn[group] as r}
    <tr class="refused">
      {@render rowHead(r.name, group)}
      <!-- One reason for the row, opened by a click; the rest of the row stays empty. -->
      <td class="none" data-refused={r.name} colspan={read.length}
        ><Why text={r.why} about="is {rowText(r.name, group)} not read" /></td
      >
    </tr>
  {/each}
{/snippet}

<div class="sview" data-properties-view>
  <div class="shead">
    <span class="glabel" title={CONTROL_HELP.propertiesView}>results by device property</span>
    <span class="seg"
      ><button
        type="button"
        aria-pressed={showNames}
        data-show-names
        onclick={() => (showNames = !showNames)}>scripting names</button
      ></span
    >
  </div>
  <p class="scap" data-properties-statement>
    This view reads the sheet’s formulas. It does not size or solve the circuit again, so it is not
    what the hardware does when a property changes: a real change of gds moves the operating point,
    and that is not in these numbers. Each cell gives how many percent a result moves when that one
    property of that one device is 1&nbsp;% larger; a dot marks a formula that does not read it. A
    requirement’s cell is for its left side, and a cell marked R is for its right side, where only
    that side moves.
  </p>
  {#if view.error}
    <p class="snote">{view.error}</p>
  {:else}
    {#each view.solvedReads as name}
      <p class="snote warn" data-solved-reads>
        {name} is solved by a relation that reads a small-signal property, and this view holds it; in
        the hardware it would move with that property, so every number here is a reading of the formulas
        alone.
      </p>
    {/each}
    {#if groups.length}
      <div class="stable">
        <table>
          <thead>
            <tr>
              <th></th>
              {#each groups as g}<th colspan={g.columns.length} class="dev">{head(g.device)}</th
                >{/each}
            </tr>
            <tr>
              <th></th>
              {#each groups as g}{#each g.columns as c}<th data-column={c.key}
                    >{#if showNames}<code>{c.key}</code>{:else}<span class="words"
                        >{@html qLabel(c.key)}</span
                      >{/if}</th
                  >{/each}{/each}
            </tr>
          </thead>
          <tbody>
            <tr class="grp" data-group="results"><th colspan={read.length + 1}>results</th></tr>
            {#each view.rows.results as name}
              <tr>
                {@render rowHead(name, 'results')}
                {#each read as c}
                  {@const x = cell(
                    c,
                    c.results.find((r) => r.name === name),
                    rowText(name, 'results'),
                  )}
                  {#if x.text}
                    <td class:zero={x.zero} title={x.why}>{x.text}</td>
                  {:else}
                    <td class="none" data-empty-cell
                      ><Why
                        text={x.why}
                        about="is {rowText(name, 'results')} empty for {showNames
                          ? c.key
                          : qPlain(c.key)} of {deviceWords(c.device)}"
                      /></td
                    >
                  {/if}
                {/each}
              </tr>
            {/each}
            {@render refusedRows('results')}
            <tr class="grp" data-group="checks"
              ><th colspan={read.length + 1}>requirements and checks</th></tr
            >
            {#each view.rows.checks as id}
              <tr>
                {@render rowHead(id, 'checks')}
                {#each read as c}
                  {@const k = c.checks.find((r) => r.id === id)}
                  {@const right = k?.side === 'right'}
                  {@const x = cell(
                    c,
                    k,
                    `The ${right ? 'right' : 'left'} side of ${rowText(id, 'checks')}`,
                  )}
                  {#if x.text}
                    <td class:zero={x.zero} title={x.why}
                      >{x.text}{#if right}<sup>R</sup>{/if}</td
                    >
                  {:else}
                    <td class="none" data-empty-cell
                      ><Why
                        text={x.why}
                        about="is {rowText(id, 'checks')} empty for {showNames
                          ? c.key
                          : qPlain(c.key)} of {deviceWords(c.device)}"
                      /></td
                    >
                  {/if}
                {/each}
              </tr>
            {/each}
            {@render refusedRows('checks')}
          </tbody>
        </table>
      </div>
    {:else}
      <p class="snote">No formula on this sheet reads a small-signal property of any device.</p>
    {/if}
    {#each notes as n}<p class="snote" data-note>{@html n}</p>{/each}
  {/if}
</div>

<style>
  .sview {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.25rem 0.45rem;
    border: 1px solid var(--rule);
    border-radius: 4px;
    min-width: 0;
  }
  .glabel {
    font-size: calc(0.66rem * var(--text-scale));
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
  }
  .scap,
  .snote {
    margin: 0;
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
  .snote.warn {
    color: var(--near);
  }
  .stable {
    overflow-x: auto;
    max-width: 100%;
  }
  table {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: calc(0.72rem * var(--text-scale));
  }
  th,
  td {
    padding: 0.08rem 0.4rem;
    text-align: right;
    white-space: nowrap;
    border-bottom: 1px solid var(--rule);
  }
  tbody th {
    text-align: left;
    font-weight: normal;
  }
  thead th {
    font-weight: 600;
  }
  thead th.dev {
    text-align: center;
    border-bottom: 1px solid var(--rule);
  }
  td.none {
    background: var(--sunk);
  }
  td.zero {
    color: var(--faint);
    text-align: center;
  }
  tr.refused th {
    color: var(--faint);
  }
  /* A refused row's one reason reads from the left, under the row's name. */
  td[data-refused] {
    text-align: left;
  }
  .shead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  /* Names in words read in the text face; a scripting name stays in the code face. */
  .words {
    font-family: var(--sans);
  }
  /* A group's head spans the table, as the checks table heads its groups. */
  tr.grp th {
    text-align: left;
    font-family: var(--sans);
    font-weight: 600;
    color: var(--muted);
    padding-top: 0.35rem;
    border-bottom: 1px solid var(--ink);
  }
</style>
