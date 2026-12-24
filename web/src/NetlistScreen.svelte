<script lang="ts">
  // The import of a netlist: what the file does not say, asked once, beside the text of the file. It
  // shows only for a netlist that leaves something to the designer. Everything else goes into the sheet
  // without a question.
  import type { CharacterizedDevice } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import AnswerRow from './AnswerRow.svelte';
  import CircuitDrawing from './CircuitDrawing.svelte';
  import { disabledWhy } from './disabled';
  import { bindingOfDevice, channelOf, type Bench } from './families';
  import type { ModelRow, NetlistImport, NewSheet } from './netlistimport.svelte';
  import NetlistSource from './NetlistSource.svelte';
  import NetlistText from './NetlistText.svelte';
  import Remarks from './Remarks.svelte';

  let {
    netlist,
    bench,
    onMake,
    onCancel,
  }: {
    netlist: NetlistImport;
    bench: Bench;
    onMake: (sheet: NewSheet) => void;
    onCancel: () => void;
  } = $props();

  const id = $props.id();
  /** How the next netlist is given, while the screen asks for one. */
  let asking = $state<'file' | 'paste' | undefined>('file');
  /** The model whose transistors light up in the netlist. */
  let pointed = $state<string>();

  const read = $derived(netlist.read);
  const summary = $derived(netlist.summary);
  const lit = $derived(netlist.models.find((m) => m.key === pointed)?.parts ?? []);

  /** The most transistors that are drawn before the designer asks for the drawing. More take seconds. */
  const MOST_DRAWN = 100;
  const VIEWS = [
    ['drawing', 'Drawing'],
    ['text', 'Netlist'],
  ] as const;
  let picked = $state<'drawing' | 'text'>();
  const isNarrow = new MediaQuery('width < 760px');
  const canDraw = $derived(!isNarrow.current && netlist.drawn.parts.length > 0);
  /** A circuit that the designer opened in the drawing is drawn, whatever its size. */
  const isLarge = $derived(
    !netlist.opened.length && netlist.drawn.parts.filter((p) => 'g' in p).length > MOST_DRAWN,
  );
  const view = $derived(canDraw ? (picked ?? (isLarge ? 'text' : 'drawing')) : 'text');

  let screen = $state<HTMLElement>();
  function take(name: string, text: string): void {
    netlist.open(name, text);
    picked = undefined;
    // A netlist that leaves nothing open is a sheet at once.
    if (netlist.isOpen) void show();
    else make();
  }
  /** Shows the questions, with the focus on the first one that is open. */
  async function show(): Promise<void> {
    asking = undefined;
    await tick();
    const open = screen?.querySelector<HTMLElement>('[data-is-open] :is(select, button)');
    (open ?? screen?.querySelector<HTMLElement>('[data-netlist-make]'))?.focus();
  }
  function make(): void {
    const sheet = netlist.make();
    if (sheet) onMake(sheet);
  }

  const TYPES = [
    ['n', 'NMOS'],
    ['p', 'PMOS'],
  ] as const;
  const nameOf = (type: ModelRow['type']): string => TYPES.find(([t]) => t === type)?.[1] ?? '';
  const labelOf = (device: CharacterizedDevice): string => {
    const binding = bindingOfDevice(device.deviceUid);
    return bench.options.find((o) => o.binding === binding)?.label ?? device.device;
  };
  /** The devices of a channel type. One whose tables declare no type is in both lists. */
  const devicesOf = (type: 'n' | 'p'): CharacterizedDevice[] =>
    bench.devices.filter((d) => (channelOf(d) ?? type) === type);

  /** The value of an entry in the list of a model: its type, and its device where it has one. */
  const valueOf = (type: string, device?: CharacterizedDevice): string =>
    `${type} ${device ? bindingOfDevice(device.deviceUid) : ''}`;
  function pick(model: ModelRow, value: string): void {
    if (value === 'other') {
      netlist.pick(model, 'other');
      return;
    }
    const type = value.startsWith('p') ? 'p' : 'n';
    const binding = value.slice(2);
    netlist.pick(model, { type, ...(binding ? { binding } : {}) });
  }
  /** What the closed list of a model reads where none of its entries says it. */
  const shownAs = (m: ModelRow): string | undefined => {
    if (m.isOther || (m.device && m.type)) return undefined;
    return m.type ? `${nameOf(m.type)} · no table` : 'NMOS or PMOS?';
  };
  const selected = (m: ModelRow): string =>
    m.isOther ? 'other' : shownAs(m) === undefined ? valueOf(m.type!, m.device) : '';

  const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
</script>

<section
  class="screen"
  aria-labelledby="{id}-title"
  data-netlist-screen={asking ?? 'questions'}
  bind:this={screen}
>
  <header>
    <h2 id="{id}-title">New sheet from a netlist</h2>
    {#if !asking && netlist.source}
      <span class="file" data-netlist-name>{netlist.source.name}</span>
      <span class="acts">
        <button class="btn" onclick={() => (asking = 'file')} data-netlist-another
          >Open another file</button
        >
        <button class="btn" onclick={() => (asking = 'paste')} data-netlist-another="paste"
          >Paste</button
        >
      </span>
    {/if}
  </header>

  {#if asking}
    {#key asking}
      <NetlistSource action="Open the text" start={asking} onTake={take}>
        {#snippet back()}
          <button
            class="btn quiet"
            onclick={() => (netlist.source ? show() : onCancel())}
            data-netlist-cancel
            >{netlist.source ? `Back to ${netlist.source.name}` : 'Cancel'}</button
          >
        {/snippet}
      </NetlistSource>
    {/key}
  {:else if netlist.source}
    <div class="cols">
      <div class="text">
        {#if canDraw}
          <div class="seg views" role="group" aria-label="Show">
            {#each VIEWS as [key, label] (key)}<button
                type="button"
                aria-pressed={view === key}
                onclick={() => (picked = key)}
                data-netlist-view={key}>{label}</button
              >{/each}
          </div>
        {/if}
        {#if view === 'drawing'}
          <CircuitDrawing {netlist} lit={lit.map((p) => p.name)} />
        {:else}
          <NetlistText
            text={netlist.source.text}
            unused={netlist.source.spice.unusedLines}
            lit={lit.map((p) => p.line)}
          >
            {#snippet heading(hasGrey: boolean)}
              {@const grey = 'grey text is not used: simulation commands and layout parameters'}
              {#if !canDraw}<h3>
                  Netlist
                  {#if hasGrey}<span class="hint">{grey}</span>{/if}
                </h3>{:else if hasGrey}<p class="muted">{grey}</p>{/if}
            {/snippet}
          </NetlistText>
        {/if}
      </div>
      <div class="asked">
        {#if netlist.refused}
          <p data-netlist-refused>{netlist.refused}</p>
        {:else}
          <section>
            <h3>Circuit</h3>
            <p
              class="circuit"
              data-is-open={(netlist.source.spice.candidates.length > 1 &&
                netlist.circuits.length > 1) ||
                undefined}
            >
              {#if netlist.circuits.length > 1}
                <select
                  class="sel"
                  aria-label="circuit of the file"
                  bind:value={netlist.circuit}
                  data-netlist-circuit
                >
                  {#each netlist.circuits as c (c.name)}<option value={c.name}
                      >{c.name || 'top level'}</option
                    >{/each}
                </select>
              {:else}<code>{netlist.circuit || 'top level'}</code>{/if}
              <span class="muted"
                >{plural(summary?.transistors ?? 0, 'transistor')}{summary?.ports.length
                  ? `, ${plural(summary.ports.length, 'port')}`
                  : ''}</span
              >
            </p>
          </section>
          {#if netlist.models.length}
            <section>
              <h3>Tables</h3>
              {#each netlist.models as m (m.key)}
                <!-- Pointing at a row only lights up its transistors, which the row also names. -->
                <div
                  class="model"
                  role="group"
                  aria-label={m.model}
                  onpointerenter={() => (pointed = m.key)}
                  onpointerleave={() => (pointed = undefined)}
                  onfocusin={() => (pointed = m.key)}
                  onfocusout={() => (pointed = undefined)}
                  data-netlist-model={m.model}
                  data-is-open={(!m.device && !m.isOther) || undefined}
                >
                  <div>
                    <code>{m.model}</code>
                    <div class="muted parts">{m.parts.map((p) => p.name).join(' ')}</div>
                  </div>
                  <div>
                    <select
                      class="sel"
                      class:open={!m.type && !m.isOther}
                      aria-label="table and type of {m.model}"
                      value={selected(m)}
                      onchange={async (e) => {
                        const list = e.currentTarget;
                        pick(m, list.value);
                        // The closed list reads "NMOS · no table", and its entry "no table".
                        await tick();
                        list.value = selected(m);
                      }}
                    >
                      {#if shownAs(m)}<option value="" hidden disabled>{shownAs(m)}</option>{/if}
                      {#each TYPES.filter(([t]) => (m.stated ?? t) === t) as [type, label] (type)}
                        <optgroup {label}>
                          {#each devicesOf(type) as d (d.deviceUid)}<option value={valueOf(type, d)}
                              >{labelOf(d)}</option
                            >{/each}
                          <option value={valueOf(type)}>no table</option>
                        </optgroup>
                      {/each}
                      {#if m.canBeOther}<option value="other">not a transistor</option>{/if}
                    </select>
                    {#if m.isGuess}<div class="muted" data-guess>
                        type guessed from the name
                      </div>{/if}
                  </div>
                </div>
              {/each}
            </section>
          {/if}
          {#if netlist.questions.length}
            <section class="sizes">
              {#each netlist.questions as q (q.key)}
                <AnswerRow
                  options={q.options}
                  value={netlist.answerTo(q)}
                  onPick={(value) => netlist.answer(q, value)}
                  data-netlist-question={q.key}
                  data-is-open={netlist.answerTo(q) === undefined ? '' : undefined}
                >
                  {#snippet question()}{q.text}{/snippet}
                </AnswerRow>
              {/each}
            </section>
          {/if}
          {#if read?.unread.length}
            <section data-not-read>
              <h3>Not read <span class="hint">{plural(read.unread.length, 'line')}</span></h3>
              <Remarks remarks={read.unread} />
            </section>
          {/if}
          {#if read?.notes.length}
            <details data-netlist-notes>
              <summary>{plural(read.notes.length, 'note')}</summary>
              <Remarks remarks={read.notes} />
            </details>
          {/if}
        {/if}
        <div>
          <p class="acts">
            <button
              class="btn primary"
              use:disabledWhy={{ reason: netlist.waitsFor, by: `${id}-waits` }}
              onclick={make}
              data-netlist-make>Make the sheet</button
            >
            <button class="btn" onclick={onCancel} data-netlist-cancel>Cancel</button>
          </p>
          {#if netlist.waitsFor}<p class="why-disabled" id="{id}-waits">{netlist.waitsFor}</p>{/if}
        </div>
      </div>
    </div>
  {/if}
</section>

<style>
  .screen {
    display: grid;
    gap: var(--s-3);
    align-content: start;
    padding: var(--s-4);
    border: 1px solid var(--rule);
    border-radius: var(--r-panel);
    font: var(--t-row);
  }
  header,
  .acts,
  .circuit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  header .acts {
    margin-left: auto;
  }
  h2 {
    margin: 0;
    font: var(--t-title);
  }
  h3 {
    margin: 0 0 var(--s-2);
    padding-bottom: var(--s-1);
    border-bottom: 1px solid var(--muted);
    font: var(--t-head);
    font-size: 0.8125rem;
  }
  .views {
    margin-bottom: var(--s-2);
  }
  .hint {
    margin-left: var(--s-1);
    color: var(--muted);
    font-weight: 400;
  }
  p {
    margin: 0;
  }
  .file,
  code {
    font: var(--t-value);
    overflow-wrap: anywhere;
  }
  .file,
  .muted,
  summary {
    color: var(--muted);
  }
  summary {
    cursor: pointer;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    gap: var(--s-4) var(--s-5);
    align-items: start;
  }
  .asked,
  .sizes {
    display: grid;
    gap: var(--s-4);
  }
  .model {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: var(--s-2);
    align-items: start;
    padding: var(--s-1) 0;
  }
  .model + .model {
    border-top: 1px solid var(--rule);
  }
  .parts {
    overflow-wrap: anywhere;
  }
  .model select {
    max-width: 100%;
  }
  /* An empty field is open, so its edge is dashed. */
  .open {
    border: 1px dashed var(--accent);
    background: var(--accent-tint);
  }
  .why-disabled {
    margin-top: var(--s-1);
  }
  @media (width < 760px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
    .screen {
      padding: var(--s-3);
    }
  }
</style>
