<script lang="ts">
  // The lengths that the requirements of a sheet allow, on a bar from the shortest to the longest
  // length of the range. Clear is what they allow, grey is what they remove, and hatched is what the
  // search did not try. A bracket is a limit, the diamond is the found length, and the arrow at one
  // end shows which end the designer prefers. The large form names each limit and marks the lengths
  // of the table that were tried.
  import {
    allowedRows,
    lengthText,
    lineText,
    PREFERRED,
    type FindWords,
    type LengthFound,
  } from '@gmid/mostab-core';
  let {
    name,
    prefer,
    found,
    value,
    range,
    words,
    large = false,
  }: {
    /** The length in the designer's words. */
    name: string;
    prefer: 'min' | 'max';
    /** What the search found. Without it, nothing is known of the lengths and the bar is hatched. */
    found: LengthFound | undefined;
    /** The length that belongs to its inputs, where there is one. */
    value: number | undefined;
    /** The ends of the bar where the search did not say them. */
    range: readonly [number, number] | undefined;
    words: FindWords;
    large?: boolean;
  } = $props();

  const lo = $derived(found?.range?.lo ?? range?.[0] ?? 0);
  const hi = $derived(found?.range?.hi ?? range?.[1] ?? 0);
  /** A length as a place on the bar, in percent: lengths of a table are spread in equal ratios. */
  const at = (l: number): number =>
    hi > lo ? Math.min(Math.max((100 * Math.log(l / lo)) / Math.log(hi / lo), 0), 100) : 50;

  type Kind = 'removed' | 'allowed' | 'open' | 'gap';
  interface Span {
    kind: Kind;
    from: number;
    to: number;
  }
  const conflict = $derived(found?.none?.why === 'conflict' ? found.none : undefined);
  /** The two ends of a conflict: what one side allows up to, and what the other allows from. */
  const gap = $derived(
    conflict && {
      from: conflict.near.to ?? conflict.far.to ?? lo,
      to: conflict.near.from ?? conflict.far.from ?? hi,
    },
  );
  const spans = $derived.by((): Span[] => {
    if (!found)
      return value === undefined
        ? [{ kind: 'open', from: 0, to: 100 }]
        : [
            { kind: 'open', from: 0, to: at(value) },
            { kind: 'open', from: at(value), to: 100 },
          ];
    if (gap)
      return [
        { kind: 'removed', from: 0, to: at(gap.from) },
        { kind: 'gap', from: at(gap.from), to: at(gap.to) },
        { kind: 'removed', from: at(gap.to), to: 100 },
      ];
    if (found.none) {
      const tried = found.none.why === 'never' || found.none.why === 'no-answer';
      return [{ kind: tried ? 'removed' : 'open', from: 0, to: 100 }];
    }
    if (found.value === undefined) return [];
    // From the preferred end: what is removed, the found length, what is allowed, and the rest.
    const start = prefer === 'min' ? 0 : 100;
    const end = 100 - start;
    const here = at(found.value);
    const { reasons } = found;
    const steps: [Kind, number, number][] = [['removed', start, here]];
    if (!reasons) steps.push(['open', here, end]);
    else if (!reasons.far) steps.push(['allowed', here, end]);
    else {
      const { at: last, fails, again } = reasons.far;
      const stop = again === undefined ? end : at(fails);
      steps.push(['allowed', here, at(last)], ['removed', at(last), stop], ['open', stop, end]);
    }
    return steps
      .map(([kind, a, b]) => ({ kind, from: Math.min(a, b), to: Math.max(a, b) }))
      .filter((s) => s.to > s.from);
  });

  interface Bracket {
    x: number;
    /** Which side of the bracket is allowed. */
    opens: 'left' | 'right';
    name: string;
    length: string;
    strong: boolean;
  }
  const rows = $derived(found && large ? allowedRows(found, words) : []);
  const allowed = $derived(
    conflict
      ? [conflict.near, conflict.far].filter((a) => a.id !== undefined)
      : (found?.reasons?.allowed ?? []).filter((a) => a.id !== undefined),
  );
  /** The limits drawn: each one on the large bar, and on the small one only those that end what is
   *  allowed. */
  const brackets = $derived.by((): Bracket[] => {
    if (!found) return [];
    const bracket = (x: number, opens: 'left' | 'right', label = '', strong = false): Bracket => ({
      x: at(x),
      opens,
      name: label,
      length: `${!conflict ? '' : opens === 'left' ? 'up to ' : 'from '}${lengthText(x)}`,
      strong,
    });
    if (!large) {
      if (gap) return [bracket(gap.from, 'left'), bracket(gap.to, 'right')];
      const far = found.reasons?.far?.at;
      return far === undefined ? [] : [bracket(far, prefer === 'min' ? 'left' : 'right')];
    }
    return allowed
      .flatMap((a, i) => {
        const label = lineText(rows[i].name);
        return [
          ...(a.from === undefined
            ? []
            : [bracket(a.from, 'right', label, !!conflict || a.from === found.value)]),
          ...(a.to === undefined
            ? []
            : [bracket(a.to, 'left', label, !!conflict || a.to === found.value)]),
        ];
      })
      .sort((a, b) => a.x - b.x);
  });

  let width = $state(0);
  /** A narrow bar shows only the lengths: the table under it names each requirement. */
  const short = $derived(width < 400);
  /** The labels over the large bar, each on the first line where it does not cover another. */
  const labels = $derived.by(() => {
    const ends: number[] = [];
    return brackets.map((b) => {
      // About the width of a letter in the row size; a label near an end grows inwards from it.
      const w = ((short ? 0 : b.name.length + 1) + b.length.length) * 6 + 8;
      const x = (b.x / 100) * width;
      // The two names of a conflict stand on the sides that they allow, clear of each other.
      const start = !conflict ? x - w / 2 : b.opens === 'left' ? x - w : x;
      const left = Math.min(Math.max(start, 0), Math.max(width - w, 0));
      let line = ends.findIndex((e) => left >= e);
      if (line < 0) line = ends.length;
      ends[line] = left + w;
      return { ...b, left, w, line };
    });
  });
  const lines = $derived(Math.max(1, ...labels.map((l) => l.line + 1)));

  /** The bar in words, for a reader who does not see it. */
  const spoken = $derived(
    [
      `${name}, ${PREFERRED[prefer]} preferred`,
      ...(hi > lo ? [`${lengthText(lo)} to ${lengthText(hi)}`] : []),
      ...(value === undefined ? [] : [`found at ${lengthText(value)}`]),
      ...(gap ? [`no length between ${lengthText(gap.from)} and ${lengthText(gap.to)}`] : []),
    ].join(', '),
  );
</script>

<div class="lbar" class:large data-length-bar={large ? 'large' : 'small'}>
  {#if large && labels.length}
    <div class="names" style:height="calc({lines} * var(--h-row))">
      {#each labels as l, k (k)}
        <span
          class="lab"
          class:strong={l.strong}
          style:left="{l.left}px"
          style:width="{l.w}px"
          style:bottom="calc({l.line} * var(--h-row))">{short ? '' : `${l.name} `}{l.length}</span
        >
      {/each}
    </div>
  {/if}
  <div class="track" bind:clientWidth={width} role="img" aria-label={spoken}>
    <span class="arrow {prefer}" aria-hidden="true"></span>
    {#each spans as s, k (k)}
      <span
        class="span {s.kind}"
        data-span={s.kind}
        style:left="{s.from}%"
        style:width="{s.to - s.from}%"
      ></span>
    {/each}
    {#each brackets as b, k (k)}
      <span class="br {b.opens}" style:left="{b.x}%"></span>
    {/each}
    {#if value !== undefined}
      <span class="here" data-found-mark style:left="{at(value)}%"></span>
    {/if}
  </div>
  {#if large && found}
    {#if found.tried.length}
      <div class="ticks" aria-hidden="true">
        {#each found.tried as t (t.at)}
          <span style:left="{at(t.at)}%" data-tried={t.passes ? 'passes' : 'fails'}
            >{t.passes ? '✓' : '✗'}</span
          >
        {/each}
      </div>
    {/if}
    <div class="ends"><span>{lengthText(lo)}</span><span>{lengthText(hi)}</span></div>
  {/if}
</div>

<style>
  .lbar {
    --bar: 0.375rem;
    padding: 0 0.5rem;
    width: 100%;
    box-sizing: border-box;
  }
  .lbar.large {
    padding: 0 0.75rem;
  }
  .track {
    position: relative;
    height: 1rem;
  }
  .track > span {
    position: absolute;
    box-sizing: border-box;
  }
  .span {
    top: calc(50% - var(--bar) / 2);
    height: var(--bar);
  }
  .removed {
    background: var(--field-edge);
  }
  .allowed {
    background: var(--field);
    border: 1px solid var(--field-edge);
  }
  /* Hatched: no value exists here, because the search did not try these lengths. */
  .open {
    border: 1px solid var(--field-edge);
    background: repeating-linear-gradient(135deg, var(--field) 0 2px, var(--field-edge) 2px 3px);
  }
  .gap {
    border: 1px dashed var(--ink);
    border-width: 1px 0;
  }
  .br {
    top: 0;
    height: 100%;
    width: 0.3125rem;
    border: 2px solid var(--muted);
  }
  .br.left {
    border-left: 0;
    transform: translateX(-100%);
  }
  .br.right {
    border-right: 0;
  }
  .here {
    top: 50%;
    width: 0.625rem;
    height: 0.625rem;
    background: var(--ink);
    outline: 1px solid var(--bg);
    transform: translate(-50%, -50%) rotate(45deg);
  }
  .arrow {
    top: calc(50% - 0.25rem);
    border: 0.25rem solid transparent;
  }
  .arrow.min {
    left: -0.5rem;
    border-right-color: var(--muted);
    border-left-width: 0;
  }
  .arrow.max {
    right: -0.5rem;
    border-left-color: var(--muted);
    border-right-width: 0;
  }
  .names {
    position: relative;
  }
  .lab {
    position: absolute;
    text-align: center;
    white-space: nowrap;
    font: var(--t-row);
    font-size: var(--note);
    color: var(--muted);
  }
  .lab.strong {
    color: var(--ink);
    font-weight: 600;
  }
  .ticks {
    position: relative;
    height: 1rem;
    font-size: var(--note);
    color: var(--muted);
  }
  .ticks span {
    position: absolute;
    transform: translateX(-50%);
  }
  .ends {
    display: flex;
    justify-content: space-between;
    font-size: var(--note);
    color: var(--faint);
  }
</style>
