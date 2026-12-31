<script lang="ts">
  // One row of fields: the name of each value stands above it, small and grey. The row breaks between its groups first,
  // and in a narrow window each group has a line of its own. The fields come as data (fieldrow.ts), so the row knows
  // nothing of what they are about.
  import type { Snippet } from 'svelte';
  import { CONTROL_HELP } from './help';
  import { groupsOf, type RowAction, type RowField, type RowPart } from './fieldrow';
  import type { ListOf } from './filevalues';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import Listed from './Listed.svelte';
  import OpenNames from './OpenNames.svelte';

  let {
    fields,
    links,
    onAction,
    onGo,
    listOf = () => undefined,
    labelOf = (key) => key,
    tail,
  }: {
    fields: readonly RowField[];
    links: ItemLinks;
    /** Does what a press on a field asks for. `from` gets the cursor back. */
    onAction: (action: RowAction, from: HTMLElement) => void;
    /** Brings the field or the row of a name into view. */
    onGo: (to: string) => void;
    /** The lists that the fields open, by their keys, and what each one is for a screen reader. */
    listOf?: ListOf;
    labelOf?: (key: string) => string;
    /** What stands at the end of the row. */
    tail?: Snippet;
  } = $props();

  const groups = $derived(groupsOf(fields));
</script>

{#snippet part({ line, html, action, isButton, list, title, spoken }: RowPart)}
  {#snippet words()}{#if line}<ItemLine {line} {links} />{:else}{@html html}{/if}{/snippet}
  {#if list !== undefined}<button
      type="button"
      class="list"
      class:lact={!line}
      data-list-of={list}
      aria-label={spoken}
      aria-expanded="false">{@render words()}</button
    >{:else if action}<button
      type="button"
      class={isButton ? 'btn' : 'lact'}
      data-do={action.do}
      {title}
      aria-label={spoken}
      onclick={(e) => onAction(action, e.currentTarget)}>{@render words()}</button
    >{:else}{@render words()}{/if}
{/snippet}

<Listed {listOf} {labelOf}
  ><div class="fields" data-fields>
    <div class="line">
      {#each groups as group, g (g)}<dl>
          {#each group as cell, c (c)}
            <div class="cell" class:bare={cell[0].isNameHidden} title={cell[0].title}>
              {#each cell as { name, isNameHidden }, k (k)}
                <dt class:unseen={isNameHidden}>
                  {#each name as p, i (i)}{@render part(p)}{/each}
                </dt>
              {/each}
              {#each cell as { mark, small, error, ...field }, k (k)}
                <dd class:words={field.isWords}>
                  {#if mark}<span class="g {mark[0]}" aria-hidden="true">{mark[1]}</span>{/if}
                  {#if field.isOpen}<span class="hatch" aria-hidden="true"></span>{/if}
                  {#if field.items}<span><OpenNames items={field.items} {onGo} /></span>{/if}
                  {#if field.value}<span
                      >{#each field.value as p, i (i)}{@render part(p)}{/each}</span
                    >{/if}
                  {#if small}<small>{small}</small>{/if}
                  {#if error}{#if error.of}<button
                        type="button"
                        class="within"
                        title={CONTROL_HELP.withinTableError}
                        aria-label="table error of {error.about}, {error.text}"
                        aria-expanded={error.of.open}
                        data-table-error="within"
                        onclick={error.of.toggle}>{error.text}</button
                      >{:else}<small class="within" title={CONTROL_HELP.withinTableError}
                        >{error.text}</small
                      >{/if}{/if}
                </dd>
              {/each}
            </div>
          {/each}
        </dl>{/each}
      {#if tail}<div class="tail">{@render tail()}</div>{/if}
    </div>
  </div></Listed
>

<style>
  /* The line before the first field of each text line lies left of the row, where nothing shows it. */
  .fields {
    --pad: 1rem;
    clip-path: inset(-100vh -100vw -100vh 0);
  }
  .line,
  dl {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    row-gap: 0.625rem;
    margin: 0;
  }
  .line {
    margin-left: calc(-1px - var(--pad));
  }
  dl {
    max-width: 100%;
  }
  .cell,
  .tail {
    box-sizing: border-box;
    display: grid;
    align-content: end;
    column-gap: var(--pad);
    max-width: 100%;
    min-height: 2.375rem;
    padding: 0 var(--pad);
    border-left: 1px solid var(--rule);
  }
  .tail,
  .bare {
    border-left-color: transparent;
  }
  dt {
    grid-row: 1;
    min-height: 1rem;
    font: var(--t-note);
    line-height: 1rem;
    color: var(--muted);
  }
  /* A subscript or a name in another font makes no line higher, and a button keeps the height of its lines. */
  dt :global(*),
  dd :global(sub) {
    line-height: 0;
  }
  dt :global(button) {
    line-height: 1rem;
    vertical-align: top;
  }
  /* The place above a value without a name stays empty. */
  .unseen {
    height: 1rem;
    overflow: hidden;
    white-space: nowrap;
    color: transparent;
    width: 0;
  }
  dd {
    grid-row: 2;
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    margin: 0;
    min-height: 1.375rem;
    font: var(--t-value);
    font-size: 0.9375rem;
    line-height: 1.375rem;
    color: var(--ink);
    white-space: nowrap;
  }
  .words {
    font: var(--t-row);
    font-size: 0.9375rem;
    line-height: 1.375rem;
    white-space: normal;
  }
  /* The names of a row stand on one line, and so do its values, also where a value has two fonts. */
  dd:not(.words) {
    height: 1.375rem;
  }
  dd :global(b.vw) {
    font-family: var(--sans);
    font-size: 1.0625rem;
    line-height: 0;
  }
  .g {
    width: auto;
  }
  small,
  button.within {
    font-size: 0.8125rem;
  }
  small:not(.within) {
    color: var(--muted);
  }
  button.within,
  .list {
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  button.within {
    font-family: inherit;
  }
  .list {
    font: inherit;
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  .list.lact {
    color: var(--accent);
    text-decoration: none;
  }
  .btn {
    white-space: nowrap;
  }
  .tail {
    font: var(--t-row);
    font-size: 0.9375rem;
    line-height: 1.375rem;
  }
  .tail:not(:has(*)) {
    display: none;
  }
  .tail :global(.count)::before {
    content: none;
  }
  @media (max-width: 40rem) {
    .fields {
      --pad: 0.5rem;
    }
    .line {
      row-gap: 0.5rem;
    }
    dl {
      flex: 0 0 100%;
    }
    /* These have no name, so nothing stands above them. */
    .tail,
    .bare {
      min-height: 0;
    }
    .unseen {
      height: 0;
      min-height: 0;
    }
    dt {
      font-size: 0.6875rem;
    }
    dd,
    .words,
    .tail {
      font-size: 0.8125rem;
    }
    small,
    button.within {
      font-size: 0.6875rem;
    }
  }
</style>
