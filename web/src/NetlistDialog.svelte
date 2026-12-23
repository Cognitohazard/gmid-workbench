<script lang="ts">
  // The comparison of the sheet with a netlist: a dialog that opens a file or takes pasted text,
  // asks what the file does not say, and lists every place where the two circuits differ. It changes
  // nothing in the sheet, and it says nothing about the equations except which ones read a part at a
  // place that differs. The sentences come from the core (differenceTexts, foundTexts), so a script
  // reads the same ones.
  import {
    componentName,
    componentText,
    deviceTypeText,
    differenceTexts,
    foundTexts,
    isSameCircuit,
    nm,
    sizeText,
    transistorName,
    uncheckedPorts,
    undecidedText,
    type ComparedComponent,
    type CircuitQuestion,
    type CircuitRemark,
    type Line,
    type PortPair,
    type Size,
    type SpiceModelFacts,
  } from '@gmid/mostab-core';
  import { untrack } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import { channelInName, PASTED, type NetlistCompare } from './netlistcompare.svelte';

  let { compare, onclose }: { compare: NetlistCompare; onclose: () => void } = $props();

  /** Whether the dialog asks for a netlist, in place of a result. */
  let opening = $state(untrack(() => !compare.file));
  let pasted = $state('');
  let showPairs = $state(false);
  let input: HTMLInputElement | undefined = $state();

  const file = $derived(compare.file);
  const read = $derived(compare.read);
  const result = $derived(compare.result);
  const circuits = $derived(file?.spice.circuits.filter((c) => c.transistors > 0) ?? []);
  /** Why the file is not read at all, as with Spectre syntax. */
  const refused = $derived(file?.spice.circuits.length ? undefined : file?.spice.unread[0]?.reason);
  const plural = (n: number, one: string, many = `${one}s`): string =>
    `${n} ${n === 1 ? one : many}`;

  function take(name: string, text: string): void {
    compare.open(name, text);
    opening = false;
    showPairs = false;
    pasted = '';
    said = {};
    changing = false;
  }
  async function takeFile(files: FileList | null): Promise<void> {
    const f = files?.[0];
    if (f) take(f.name, await f.text());
    if (input) input.value = '';
  }
  function openAnother(): void {
    opening = true;
    input?.click();
  }
  /** The first time, the file picker of the browser opens with the dialog. */
  function pickAtOnce(node: HTMLInputElement): void {
    if (opening) node.click();
  }

  // ── What the file does not say. The channel type is asked for each model. The unit and the width
  // of a finger are asked once, and the answer goes to every model that asks.
  let said: Record<string, string> = $state({});
  /** Whether the designer goes back to questions that have an answer. */
  let changing = $state(false);
  interface Asked {
    readonly key: string;
    readonly text: Line;
    readonly models: readonly string[];
    readonly options: readonly {
      value: string;
      label: string;
      facts: SpiceModelFacts;
      /** The answer as a sentence. */
      told: (model: string) => Line;
    }[];
    /** The answer that the name of the model states, selected until the designer picks another. */
    readonly named?: string;
  }
  /** An answer. A sentence that starts with a space follows the name of the model. */
  const option = (
    value: string,
    label: string,
    facts: SpiceModelFacts,
    text: string,
  ): Asked['options'][number] => ({
    value,
    label,
    facts,
    told: (model) => [...(text.startsWith(' ') ? [nm(model)] : []), { kind: 'text', text }],
  });
  const asked = $derived.by((): Asked[] => {
    const of = (ask: CircuitQuestion['ask']): CircuitQuestion[] =>
      compare.questions.filter((q) => q.ask === ask);
    const [unit] = of('unit');
    const once = (key: 'unit' | 'width', text: string, options: Asked['options']): Asked[] => {
      const models = of(key).map((q) => q.model);
      return models.length ? [{ key, text: [{ kind: 'text', text }], models, options }] : [];
    };
    return [
      ...of('channel').map((q): Asked => ({
        key: q.model,
        text: [
          { kind: 'text', text: 'Is ' },
          nm(q.model),
          { kind: 'text', text: ' n-channel or p-channel?' },
        ],
        models: [q.model],
        options: [
          option('n', 'n-channel', { kind: 'mos', polarity: 'n' }, ' is n-channel.'),
          option('p', 'p-channel', { kind: 'mos', polarity: 'p' }, ' is p-channel.'),
          option('other', 'not a transistor', { kind: 'other' }, ' is not a transistor.'),
        ],
        named: channelInName(q.model),
      })),
      ...once(
        'unit',
        `In what unit are L and W?${unit?.example ? ` The file writes ${unit.example}.` : ''}`,
        [
          option('um', 'µm', { unit: 1e-6 }, 'L and W are in µm.'),
          option('m', 'm', { unit: 1 }, 'L and W are in m.'),
        ],
      ),
      ...once('width', 'Is W the width of one finger or of all fingers?', [
        option('one', 'one finger', { width: 'one-finger' }, 'W is the width of one finger.'),
        option('all', 'all fingers', { width: 'all-fingers' }, 'W is the width of all fingers.'),
      ]),
    ];
  });
  /** The answer that the comparison uses now. A model that is no transistor has no other answer. */
  const given = (q: Asked): Asked['options'][number] | undefined =>
    q.options.find(({ facts }) =>
      q.models.some((m) => {
        const had = compare.answerFor(m);
        return !!had && Object.entries(facts).every(([k, v]) => had[k as keyof typeof had] === v);
      }),
    );
  const answerOf = (q: Asked): string | undefined => said[q.key] ?? given(q)?.value ?? q.named;
  const asking = $derived(changing || !!read?.questions.length);
  const answers = $derived(
    asked.flatMap((q) => {
      const a = given(q);
      return a ? [a.told(q.models[0])] : [];
    }),
  );
  const unanswered = $derived(asked.filter((q) => !answerOf(q)).length);
  function answer(): void {
    const facts: Record<string, SpiceModelFacts> = {};
    for (const q of asked) {
      const { facts: f } = q.options.find((o) => o.value === answerOf(q))!;
      for (const m of q.models) facts[m] = { ...facts[m], ...f };
    }
    compare.answer(facts);
    changing = false;
    said = {};
  }

  // ── The result
  const differences = $derived(
    result && compare.sheet ? differenceTexts(result, compare.sheet.doc) : [],
  );
  const nodeName = (key: string): string => result?.nodes.find((n) => n.key === key)?.name ?? key;
  const extra = $derived(result?.extra.filter((x) => !x.difference) ?? []);
  const componentsOf = (side: 'sheet' | 'netlist'): ComparedComponent[] =>
    extra
      .filter((x) => x.side === side)
      .flatMap((x) => result?.components[side].find((c) => c.id === x.part) ?? []);
  const onlySheet = $derived(componentsOf('sheet'));
  const onlyNetlist = $derived(componentsOf('netlist'));
  const unchecked = $derived(
    result ? uncheckedPorts(result).filter((p) => p.by === 'circuit') : [],
  );
  /** The pairs of device names that only the designer can tell. */
  const deviceTypes = $derived(
    result?.deviceTypes.filter((d) => d.by === 'choice' || d.by === 'none') ?? [],
  );
  const pairs = $derived(
    result?.pairs.map((p) => ({
      ...p,
      a: result.sheet.find((d) => d.id === p.sheet)!,
      b: result.netlist.find((d) => d.id === p.netlist)!,
    })) ?? [],
  );
  const size = (s: Size | undefined): Line =>
    s ? sizeText(s, 'm') : [{ kind: 'text', text: '–' }];

  const how = (p: PortPair): string =>
    p.by === 'names'
      ? 'same name'
      : p.by === 'choice'
        ? 'your choice'
        : p.by === 'exchange'
          ? `exchanged with ${result?.misnamed.find((r) => r.includes(p.port))?.[0]}`
          : p.by === 'undecided'
            ? 'not decided'
            : p.by === 'none'
              ? 'not found'
              : p.signal
                ? 'from the circuit, not checked'
                : 'from the circuit';
  /** The note on the names without a value, and the other notes. */
  const unknown = $derived(read?.notes.find((n) => n.missing));
  const notes = $derived(read?.notes.filter((n) => !n.missing) ?? []);
  /** The other files that the netlist reads, without the libraries of the process: a name without a
   *  value is often set in one of them. */
  const otherFiles = $derived([
    ...new Set(
      file?.spice.files.filter((f) => !f.library).map((f) => f.path.split(/[\\/]/).pop()!) ?? [],
    ),
  ]);
  /** The transistors of the netlist that one of the sheet can be paired with, by its type. */
  const candidates = (polarity: 'n' | 'p') =>
    result?.netlist.filter((d) => d.polarity === polarity) ?? [];
  const chosen = (sheet: string): string =>
    result?.pairs.find((p) => p.sheet === sheet && p.by === 'choice')?.netlist ?? '';
</script>

{#snippet line(l: Line)}{#each l as seg, k (k)}{#if seg.kind === 'text'}{seg.text}{:else}<code
        >{seg.text}</code
      >{/if}{/each}{/snippet}

{#snippet names(list: readonly string[])}{#each list as name, k (name)}{k
      ? k === list.length - 1
        ? ' and '
        : ', '
      : ''}<code>{name}</code>{/each}{/snippet}

{#snippet remark(r: CircuitRemark)}
  <div class="remark">
    <code>{r.text}</code>
    <p>{r.reason}</p>
  </div>
{/snippet}

{#snippet group(title: string, note = '')}
  <h3>
    {title}{#if note}<span class="hn">{note}</span>{/if}
  </h3>
{/snippet}

{#snippet components(list: readonly ComparedComponent[], side: 'sheet' | 'netlist')}
  <dl class="parts" data-only-in={side}>
    {#each list as c (c.id)}
      <dt>{@render line(side === 'sheet' ? componentName(c.id) : [nm(c.id)])}</dt>
      <dd>
        {@render line(
          c.nodes.length === 2
            ? componentText(c, (w) => [nm(side === 'sheet' ? w : nodeName(w))])
            : [{ kind: 'expr', text: c.lines[0]?.text ?? '' }],
        )}
      </dd>
    {/each}
  </dl>
{/snippet}

<Dialog
  title="Compare {compare.sheet?.title ?? 'the sheet'} with a netlist"
  width={960}
  {onclose}
  data-netlist-dialog={opening
    ? 'open'
    : asking
      ? 'questions'
      : result
        ? result.state
        : 'no-transistor'}
>
  {#snippet head()}
    {#if file && !opening}
      <span class="file" data-netlist-file>{file.name}</span>
      {#if circuits.length > 1}
        <select
          class="sel"
          aria-label="circuit of the file"
          value={compare.circuit}
          onchange={(e) => {
            compare.choose(e.currentTarget.value);
            showPairs = false;
          }}
          data-netlist-circuit
        >
          {#each circuits as c (c.name)}<option value={c.name}>{c.name || 'top level'}</option
            >{/each}
        </select>
      {/if}
      <button class="btn another" onclick={openAnother} data-netlist-another
        >Open another file</button
      >
    {/if}
    <input
      type="file"
      class="hidden"
      bind:this={input}
      use:pickAtOnce
      tabindex="-1"
      aria-label="SPICE netlist"
      onchange={(e) => takeFile(e.currentTarget.files)}
    />
  {/snippet}

  {#if opening}
    <div class="take">
      <p>
        <button class="btn primary" onclick={() => input?.click()} data-netlist-open
          >Open a file</button
        >
      </p>
      <label for="netlist-text">Or paste a SPICE netlist:</label>
      <textarea id="netlist-text" rows="8" spellcheck="false" bind:value={pasted} data-netlist-paste
      ></textarea>
      <p class="acts">
        <button
          class="btn"
          use:disabledWhy={pasted.trim() ? null : { reason: 'no text is pasted yet', inline: true }}
          title={pasted.trim() ? undefined : 'no text is pasted yet'}
          onclick={() => take(PASTED, pasted)}
          data-netlist-take>Compare</button
        >
        {#if file}<button class="btn quiet" onclick={() => (opening = false)}
            >Back to {file.name}</button
          >{/if}
      </p>
    </div>
  {:else if asking}
    <div class="asked">
      {#each asked as q (q.key)}
        <div class="q" data-netlist-question={q.key}>
          <span id="ask-{q.key}">{@render line(q.text)}</span>
          <span class="seg" role="group" aria-labelledby="ask-{q.key}">
            {#each q.options as o (o.value)}<button
                type="button"
                aria-pressed={answerOf(q) === o.value}
                onclick={() => (said[q.key] = o.value)}
                data-answer={o.value}>{o.label}</button
              >{/each}
          </span>
          {#if q.named && !said[q.key]}<span class="muted">from the name</span>{/if}
        </div>
      {/each}
      <p>
        <button
          class="btn primary"
          use:disabledWhy={unanswered
            ? `${unanswered === 1 ? '1 question has' : `${unanswered} questions have`} no answer yet`
            : null}
          onclick={answer}
          data-netlist-answer>Compare</button
        >
      </p>
    </div>
  {:else if result && read}
    <div class="cols">
      <div class="col">
        {#if result.state === 'another-circuit'}
          <section data-another-circuit>
            <p class="lead">This netlist is another circuit, or too much differs to compare it.</p>
            <p>
              {circuits.length > 1
                ? 'Choose another circuit from the file, or pair the parts that you recognize.'
                : 'Pair the parts that you recognize.'}
            </p>
            <table>
              <thead><tr><th>sheet</th><th>type</th><th>netlist</th></tr></thead>
              <tbody>
                {#each result.sheet as d (d.id)}
                  <tr data-pair-part={d.id}>
                    <td>{@render line(transistorName(d.id))}</td>
                    <td class="muted">{d.polarity}-channel</td>
                    <td>
                      <select
                        class="sel"
                        aria-label="the part of the netlist that {d.id || 'the device'} is"
                        value={chosen(d.id)}
                        onchange={(e) => compare.pairPart(d.id, e.currentTarget.value)}
                      >
                        <option value="">no partner</option>
                        {#each candidates(d.polarity) as n (n.id)}<option value={n.id}
                            >{n.id}</option
                          >{/each}
                      </select>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if result.onlyNetlist.length}
              <p data-no-partner>
                {@render names(result.onlyNetlist)}
                {result.onlyNetlist.length === 1 ? 'has' : 'have'} no partner in the sheet.
              </p>
            {/if}
          </section>
        {:else}
          <section data-different>
            {@render group('Different', differences.length ? String(differences.length) : '')}
            {#each differences as d, k (k)}
              <div class="diff" data-difference>
                <p class="lead">{@render line(d.head)}</p>
                <dl>
                  {#each [['sheet', d.sheet], ['netlist', d.netlist]] as const as [side, lines] (side)}
                    {#if lines.length}
                      <dt>{side}</dt>
                      <dd>
                        {#each lines as l, j (j)}<p>{@render line(l)}</p>{/each}
                      </dd>
                    {/if}
                  {/each}
                </dl>
                {#if d.look.length}
                  <p class="look">
                    {#each d.look as l, j (j)}{j ? ' ' : ''}{@render line(l)}{/each}
                  </p>
                {/if}
              </div>
            {:else}
              <p>
                {isSameCircuit(result)
                  ? 'The sheet and the netlist are the same circuit.'
                  : result.undecidedDifference
                    ? 'The two circuits differ in a place that depends on what is not decided.'
                    : 'No difference was found in what was compared.'}
              </p>
            {/each}
            {#if unchecked.length}
              <p class="look" data-unchecked>
                {@render names(unchecked.map((p) => p.port))}
                {unchecked.length === 1 ? 'is' : 'are'} paired from the connections alone, so
                {unchecked.length === 1
                  ? "a wrong name doesn't show"
                  : "exchanged names don't show"}. Confirm {unchecked.length === 1 ? 'it' : 'them'} under
                Ports.
              </p>
            {/if}
          </section>
          {#if deviceTypes.length}
            <section data-device-types>
              {@render group('Device types')}
              {#each deviceTypes as d (`${d.sheet} ${d.netlist}`)}
                <div class="q" data-device-type={d.netlist}>
                  <span>{@render line(deviceTypeText(d))}</span>
                  {#if d.sheet !== undefined}
                    <span class="seg" role="group" aria-label="{d.sheet} and {d.netlist}">
                      {#each [[true, 'same device'], [false, 'another device']] as const as [same, text] (text)}<button
                          type="button"
                          aria-pressed={d.same === same}
                          onclick={() => compare.sameDevice(d.sheet!, d.netlist, same)}
                          data-same-device={same}>{text}</button
                        >{/each}
                    </span>
                  {/if}
                </div>
              {/each}
            </section>
          {/if}
          {#if result.undecided.length}
            <section data-undecided>
              {@render group('Not decided')}
              {#each result.undecided as g (g.sheet[0])}
                <p>{@render line(undecidedText(g))}</p>
                <ul class="choose">
                  {#each g.sheet as id (id)}
                    <li>
                      <label
                        >{@render line(transistorName(id))}
                        <select
                          class="sel"
                          value=""
                          onchange={(e) => compare.pairPart(id, e.currentTarget.value)}
                          data-decide={id}
                        >
                          <option value="">choose</option>
                          {#each g.netlist as n (n)}<option value={n}>{n}</option>{/each}
                        </select></label
                      >
                    </li>
                  {/each}
                </ul>
              {/each}
            </section>
          {/if}
          {#if onlySheet.length}
            <section>
              {@render group('Not in the netlist', 'sources and loads, often in the testbench')}
              {@render components(onlySheet, 'sheet')}
            </section>
          {/if}
          {#if onlyNetlist.length}
            <section>
              {@render group(
                'Only in the netlist',
                read.top
                  ? 'sources and loads of the testbench'
                  : 'the circuit of the sheet has no capacitor or resistor',
              )}
              {@render components(onlyNetlist, 'netlist')}
            </section>
          {/if}
        {/if}
      </div>

      <div class="col">
        {#if result.ports.length}
          <section>
            {@render group('Ports')}
            <ul class="ports">
              {#each result.ports as p (p.port)}
                <li data-port={p.port} data-port-by={p.by}>
                  <code>{p.port}</code>
                  <select
                    class="sel"
                    aria-label="the node of the netlist that {p.port} is"
                    value={p.named ?? p.node ?? ''}
                    onchange={(e) => compare.pairPort(p.port, e.currentTarget.value)}
                  >
                    {#if p.by === 'choice'}<option value="">as the circuit gives it</option>
                    {:else if !(p.named ?? p.node)}<option value="">no node</option>{/if}
                    {#each result.nodes as n (n.key)}<option value={n.key}>{n.name}</option>{/each}
                  </select>
                  <span class="muted"
                    >{how(p)}{#if p.by === 'circuit' && p.signal}<button
                        class="link"
                        onclick={(e) => {
                          // The button goes away, so its list takes the focus.
                          e.currentTarget.closest('li')?.querySelector('select')?.focus();
                          compare.pairPort(p.port, p.node!);
                        }}
                        aria-label="confirm {p.port}"
                        data-confirm>confirm</button
                      >{/if}</span
                  >
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if result.state === 'compared'}
          <section data-same>
            {@render group('The same')}
            {#each foundTexts(result) as l, k (k)}<p>{@render line(l)}</p>{/each}
            {#if pairs.length}
              <p>
                <button
                  class="link"
                  aria-expanded={showPairs}
                  onclick={() => (showPairs = !showPairs)}
                  data-show-pairs>{showPairs ? 'Hide' : 'Show'} which is which</button
                >
              </p>
            {/if}
            {#if showPairs}
              <table class="which" data-pairs>
                <thead><tr><th>sheet, then netlist</th><th>W</th><th>L</th></tr></thead>
                {#each pairs as p (p.sheet)}
                  <tbody>
                    <tr>
                      <td
                        >{@render line(transistorName(p.sheet))}
                        <span class="muted">{p.a.model}</span></td
                      >
                      <td>{@render line(size(p.a.W))}</td>
                      <td>{@render line(size(p.a.L))}</td>
                    </tr>
                    <tr>
                      <td
                        ><code>{p.b.names.join(', ')}</code>
                        <span class="muted">{p.b.model}</span></td
                      >
                      <td>{@render line(size(p.b.W))}</td>
                      <td>{@render line(size(p.b.L))}</td>
                    </tr>
                  </tbody>
                {/each}
              </table>
            {/if}
          </section>
        {/if}
        {#if read.unread.length || file?.spice.unused}
          <section data-not-read>
            {@render group(
              'Not read',
              read.unread.length ? plural(read.unread.length, 'line') : '',
            )}
            {#each read.unread as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
            {#if file?.spice.unused}
              <p class="muted">
                {plural(file.spice.unused, read.unread.length ? 'other line' : 'line')}
                {file.spice.unused === 1 ? 'describes' : 'describe'} no part, such as simulation commands
                and options.
              </p>
            {/if}
          </section>
        {/if}
        {#if unknown}
          <section data-unknown>
            {@render group('Names without a value')}
            <p>{unknown.reason}</p>
            {#if otherFiles.length}
              <p>
                The netlist also reads {@render names(otherFiles)}, which the app doesn't open.
              </p>
            {/if}
          </section>
        {/if}
        {#if notes.length}
          <section data-notes>
            {@render group('Notes')}
            {#each notes as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
          </section>
        {/if}
        {#if answers.length}
          <section data-your-answers>
            {@render group('Your answers')}
            <p>
              {#each answers as l, k (k)}{k ? ' ' : ''}{@render line(l)}{/each}
            </p>
            <p>
              <button class="link" onclick={() => (changing = true)} data-change-answers
                >change</button
              >
            </p>
          </section>
        {/if}
      </div>
    </div>
  {:else if file}
    <p class="lead" data-no-transistor>
      {refused ?? 'This file has no transistor that can be read. Open a SPICE netlist.'}
    </p>
    {#if !refused}
      {#each read?.unread ?? [] as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
    {/if}
  {/if}

  {#snippet foot()}
    <span class="muted" title={CONTROL_HELP.netlistCompare}
      >The sheet doesn't change. The netlist is not stored, and it stays on this computer.</span
    >
  {/snippet}
</Dialog>

<style>
  .file {
    font: var(--t-value);
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .another {
    margin-left: auto;
  }
  /* The file button and Close stand together at the end of the head. */
  .another ~ :global(.close) {
    margin-left: 0;
  }
  .hidden {
    display: none;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s-4) var(--s-5);
    align-items: start;
  }
  .col {
    display: grid;
    gap: var(--s-4);
  }
  section {
    min-width: 0;
  }
  h3 {
    margin: 0 0 var(--s-1);
    padding-bottom: var(--s-1);
    border-bottom: 1px solid var(--ink);
    font: var(--t-head);
  }
  .hn {
    margin-left: var(--s-2);
    font-weight: 400;
    color: var(--muted);
  }
  p {
    margin: 0;
  }
  code {
    font-family: var(--mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--muted);
  }
  .lead {
    font-weight: 600;
  }
  .diff {
    padding: var(--s-2) 0;
  }
  .diff + .diff {
    border-top: 1px solid var(--rule);
  }
  dl {
    display: grid;
    grid-template-columns: 4rem minmax(0, 1fr);
    gap: 0 var(--s-2);
    margin: 0;
  }
  dt {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .parts {
    grid-template-columns: minmax(4rem, max-content) minmax(0, 1fr);
  }
  .parts dt {
    color: inherit;
  }
  .parts dd {
    color: var(--muted);
  }
  .look {
    margin-top: var(--s-1);
  }
  .ports,
  .choose {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .ports li {
    display: grid;
    grid-template-columns: 4.5rem 7.5rem minmax(0, 1fr);
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-0) 0;
    border-bottom: 1px solid var(--rule);
  }
  .ports .sel {
    width: 100%;
  }
  .ports .link {
    margin-left: var(--s-1);
  }
  .choose li {
    padding: var(--s-0) 0;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th {
    font: var(--t-head);
    color: var(--muted);
    text-align: left;
  }
  th,
  td {
    padding: var(--s-0) var(--s-2) var(--s-0) 0;
  }
  table:not(.which) tr,
  .which tbody {
    border-bottom: 1px solid var(--rule);
  }
  .which :is(th, td):not(:first-child) {
    text-align: right;
    white-space: nowrap;
  }
  .remark {
    margin-bottom: var(--s-1);
  }
  .remark p {
    color: var(--muted);
  }
  .take,
  .asked {
    display: grid;
    gap: var(--s-2);
  }
  textarea {
    width: 100%;
    font: var(--t-value);
    padding: var(--s-1) var(--s-2);
    resize: vertical;
  }
  .acts,
  .q {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  section .q + .q {
    margin-top: var(--s-3);
  }
  @media (width < 760px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
