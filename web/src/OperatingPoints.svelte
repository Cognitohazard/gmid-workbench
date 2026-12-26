<script lang="ts">
  // The operating points of one circuit under the line of its verdict: why the sheet shows one of them, and the
  // voltage of each node that tells them apart.
  import { ordinal, type Line, type PointsText } from '@gmid/mostab-core';
  import type { Snippet } from 'svelte';

  let {
    text,
    isShown,
    where,
    line,
  }: {
    text: PointsText;
    /** Whether the sheet shows one of them. Its values then stand first. */
    isShown: boolean;
    /** The condition of these points, where the sheet is checked at several. */
    where?: string;
    line: Snippet<[Line]>;
  } = $props();
</script>

<div class="points" data-operating-points-list>
  <p>
    {#if where}At {where},{/if}
    {#each text.sentences as sentence, k (k)}{k ? ' ' : ''}{@render line(sentence)}{/each}
  </p>
  {#if text.rows.length}
    <table>
      <thead>
        <tr>
          <th>node</th>
          {#each text.rows[0].values as _, k (k)}<th class="n" class:own={isShown && !k}
              >{isShown && !k ? 'shown' : ordinal(k + 1)}</th
            >{/each}
        </tr>
      </thead>
      <tbody>
        {#each text.rows as row (row.name)}
          <tr>
            <th scope="row">{row.name}</th>
            {#each row.values as value, k (k)}<td class="n" class:own={isShown && !k}>{value}</td
              >{/each}
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</div>

<style>
  .points {
    margin: var(--s-1) 0 var(--s-3);
    color: var(--muted);
    overflow-x: auto;
  }
  p {
    margin: 0 0 var(--s-2);
  }
  table {
    border-collapse: collapse;
    font: var(--t-value);
  }
  thead {
    font: var(--t-row);
  }
  th,
  td {
    padding: var(--s-1) 0;
    border-bottom: 1px solid var(--rule);
    font-weight: 400;
    text-align: left;
  }
  tbody {
    color: var(--ink);
  }
  .n {
    padding-left: var(--s-5);
    text-align: right;
    white-space: nowrap;
  }
  .own {
    color: var(--ink);
    font-weight: 650;
  }
</style>
