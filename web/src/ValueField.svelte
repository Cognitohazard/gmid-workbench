<script lang="ts">
  // A value of the sheet in a field, with one set of rules for what is typed: the text is read with SI
  // prefixes, and text that cannot be read keeps the value in force and says why (commitEng). The
  // field shows the unit only where no label beside it does.
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { commitEng, fieldMark, fieldText, unitText } from './eng';
  let {
    value,
    unit,
    display,
    withUnit = false,
    text,
    class: classes,
    onSet,
    ...rest
  }: Omit<HTMLInputAttributes, 'value' | 'onchange'> & {
    value: number;
    unit?: string;
    display?: string;
    withUnit?: boolean;
    /** What the field shows in place of the value, for example where none is known. */
    text?: string;
    onSet: (v: number) => void;
  } = $props();

  const form = $derived(withUnit ? unitText : fieldText);
</script>

<input
  {...rest}
  class={['num', classes]}
  type="text"
  inputmode="text"
  spellcheck="false"
  use:fieldMark={value}
  value={text ?? form(value, unit, display)}
  onchange={(e) =>
    commitEng(e.currentTarget, value, (v) => v != null && onSet(v), false, unit, display, form)}
/>
