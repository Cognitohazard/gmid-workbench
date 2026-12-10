<script lang="ts">
  // The SPICE export: a dialog over the sheet that previews the netlist written from the run's
  // sized netlist (core `spiceText`), with the verdict in its header comment, and offers Copy and
  // Download. It writes a netlist only for a design the engine found — feasible, or non-compliant
  // with the verdict stated — and otherwise refuses, quoting the engine's reason as the sheet
  // panel shows it. Nothing leaves the machine: Download saves a file the browser makes here.
  import {
    spiceText,
    VERDICT_WORDS,
    type Line,
    type SizedNetlist,
    type SpiceTextOptions,
  } from '@gmid/mostab-core';
  import { lookOf, type AnyVerdict } from './verdict';
  import { disabledWhy } from './disabled';
  import { copyText, download } from './export';

  let {
    title,
    verdict,
    net,
    options,
    refusal,
    table,
    generic,
    onclose,
  }: {
    /** The sheet's title, for the dialog's head and the file name. */
    title: string;
    /** The verdict the panel shows for the run the netlist is written from; undefined where there
     *  was no run. */
    verdict: AnyVerdict | undefined;
    /** The sized netlist, where one can be written. */
    net: SizedNetlist | undefined;
    /** How it is written: model names, the condition, the verdict's reason. */
    options: Omit<SpiceTextOptions, 'operatingPoint'>;
    /** Why no netlist is written, with the engine's reason in the panel's words; undefined when one
     *  is. */
    refusal: { why: string; reasons: readonly Line[] } | undefined;
    /** The device whose tables the sheet runs on, for the intro line. */
    table?: string;
    /** Whether a device is written with a generic nmos or pmos model name. */
    generic?: boolean;
    onclose: () => void;
  } = $props();

  const NUMBERS = [
    'No',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
  ];
  /** A count spelt out at the start of a sentence, in digits past twelve. */
  const spelt = (n: number): string => NUMBERS[n] ?? String(n);

  let withPoint = $state(false);
  let copied = $state(false);
  /** Why Copy and Download cannot be used: there is no netlist to copy or save. With a refusal,
   *  its banner is their reason, read with each of them; otherwise it is said in their tooltip. */
  const whyNot = $derived(
    refusal
      ? { reason: 'no netlist is written for this result', by: 'spice-why' }
      : { reason: 'the netlist is not written yet', inline: true },
  );
  const text = $derived(
    !refusal && net ? spiceText(net, { ...options, operatingPoint: withPoint }) : undefined,
  );
  const look = $derived(lookOf(verdict));
  const file = $derived(
    `${
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'sheet'
    }.sp`,
  );
  const devices = $derived(net?.devices.reduce((n, d) => n + d.placements.length, 0) ?? 0);
  /** The intro line: how many transistors, on what, at which condition. */
  const intro = $derived(
    `${spelt(devices)} ${devices === 1 ? 'transistor' : 'transistors'}${table ? ` on the ${table} tables` : ''}${options.condition ? ` at ${options.condition}` : ''}.`,
  );
  /** Wires the netlist holds or leaves to the outside that the sheet gives no level: the text says
   *  so in a comment, and a simulator needs a source there. */
  const unleveled = $derived(
    text && net
      ? [
          ...net.levels.filter((l) => l.value === undefined).map((l) => l.wire),
          ...net.ports.filter((p) => p.level === undefined).map((p) => p.wire),
        ]
      : [],
  );
  let box: HTMLElement | undefined = $state();

  function save(): void {
    if (!text) return;
    download(file, URL.createObjectURL(new Blob([text], { type: 'text/plain' })), true);
  }
  function onkey(e: KeyboardEvent): void {
    if (e.key === 'Escape') onclose();
    else if (e.key === 'Tab' && box) {
      // Keep focus inside the dialog: Tab from the last control returns to the first.
      const all = [
        ...box.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), pre'),
      ];
      if (!all.length) return;
      const [first, last] = [all[0], all[all.length - 1]];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
  /** The dialog takes focus when it opens, so Escape and Tab start inside it. */
  function grab(node: HTMLElement): void {
    node.focus();
  }
</script>

<div class="spicebg" role="presentation" onclick={onclose}></div>
<div
  class="spice"
  role="dialog"
  aria-modal="true"
  aria-labelledby="spice-title"
  tabindex="-1"
  bind:this={box}
  data-spice-export={refusal ? 'refused' : 'netlist'}
  onkeydown={onkey}
  use:grab
>
  <div class="dh">
    <h2 id="spice-title">SPICE netlist · {title}</h2>
    {#if verdict}<span class="vchip {look.cls}" data-spice-verdict={verdict}
        ><span aria-hidden="true">{look.glyph}</span> {VERDICT_WORDS[verdict]}</span
      >{/if}
    <span class="sp"></span>
    <button class="btn quiet" onclick={onclose} aria-label="Close" data-spice-close>✕</button>
  </div>
  <div class="db">
    {#if refusal}
      <div class="banner err" id="spice-why" data-spice-refusal>
        <span class="g fail" aria-hidden="true">✗</span>
        <p>
          <b>No netlist for this result.</b>
          {refusal.why} A netlist is written only for a design the engine found.{refusal.reasons
            .length
            ? " The engine's reason, as the sheet panel shows it:"
            : ''}
        </p>
      </div>
      {#if refusal.reasons.length}
        <blockquote class="quote" data-spice-reason>
          <!-- A name from the sheet is set apart from the words around it, as on the sheet panel,
               so a block called "in" never reads as the English word. -->
          {#each refusal.reasons as r, k (k)}<p>
              {#each r as seg, j (j)}{#if seg.kind === 'text'}{seg.text}{:else}<code
                    class:name={seg.kind === 'name'}>{seg.text}</code
                  >{/if}{/each}
            </p>{/each}
        </blockquote>
      {/if}
    {:else if text}
      <p class="note" data-spice-intro>
        {intro} The netlist keeps the sheet's node names; gnd is written as 0.{generic
          ? ' Devices bound to no device of their channel type carry a generic nmos or pmos model name, which the netlist notes.'
          : ''} Confirm by simulation.
      </p>
      {#if unleveled.length}
        <div class="banner warn" data-spice-unleveled>
          <span class="g near" aria-hidden="true">!</span>
          <p>
            The sheet holds no voltage on {unleveled.join(', ')}: the netlist leaves {unleveled.length ===
            1
              ? 'it'
              : 'them'} without a source. Give {unleveled.length === 1 ? 'it' : 'them'} one before simulating.
          </p>
        </div>
      {/if}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre data-spice-text tabindex="0" aria-label="SPICE netlist">{text}</pre>
    {/if}
  </div>
  <div class="df">
    {#if !refusal}
      <label class="pt">
        <input type="checkbox" bind:checked={withPoint} data-spice-op />
        include the operating point as comments
      </label>
    {/if}
    <span class="sp"></span>
    <span class="act">
      <button
        class="btn"
        use:disabledWhy={text ? null : whyNot}
        onclick={() => text && copyText(text, (on) => (copied = on))}
        data-spice-copy>{copied ? 'Copied ✓' : 'Copy'}</button
      >
      <button
        class="btn primary"
        use:disabledWhy={text ? null : whyNot}
        onclick={save}
        data-spice-download>Download .sp</button
      >
    </span>
  </div>
</div>

<style>
  .spicebg {
    position: fixed;
    inset: 0;
    z-index: 49;
    background: color-mix(in srgb, var(--ink) 18%, transparent);
  }
  .spice {
    position: fixed;
    z-index: 50;
    top: 6vh;
    left: 50%;
    transform: translateX(-50%);
    width: min(760px, calc(100vw - 2rem));
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 8px;
    box-shadow: 0 8px 32px var(--shadow);
    font: var(--t-row);
  }
  .dh,
  .df {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
  }
  .dh {
    border-bottom: 1px solid var(--rule);
  }
  .df {
    border-top: 1px solid var(--rule);
  }
  h2 {
    margin: 0;
    font: 650 0.9375rem/1.3 var(--sans);
    overflow-wrap: anywhere;
  }
  .sp {
    flex: 1;
  }
  .act {
    display: flex;
    gap: var(--s-2);
  }
  .db {
    padding: var(--s-2) var(--s-3);
    overflow: auto;
    min-height: 0;
  }
  .note {
    margin: 0 0 var(--s-2);
    color: var(--muted);
  }
  pre {
    margin: 0;
    font: 0.75rem/1.5 var(--mono);
    background: var(--sunk);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    padding: var(--s-2) var(--s-3);
    overflow: auto;
    max-height: 52vh;
  }
  .banner {
    margin-bottom: var(--s-2);
  }
  .quote {
    margin: var(--s-2) 0 0;
    padding: var(--s-2) var(--s-3);
    border-left: 3px solid var(--rule);
    background: var(--sunk);
    font: 0.71875rem/1.45 var(--mono);
    overflow-wrap: anywhere;
    max-height: 40vh;
    overflow: auto;
  }
  .quote p {
    margin: 0 0 var(--s-1);
  }
  .quote code {
    font: inherit;
  }
  /* A name from the sheet, marked as the sheet panel marks one. */
  .quote code.name {
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  .pt {
    display: flex;
    gap: var(--s-1);
    align-items: center;
    font-size: 0.78125rem;
  }
  .vchip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--h-chip);
    padding: 0 8px;
    border-radius: var(--r-chip);
    font: var(--t-head);
    white-space: nowrap;
  }
</style>
