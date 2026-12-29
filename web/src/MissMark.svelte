<script lang="ts">
  // The mark of a value that is found outside its range: ✗, or ◐ where it misses it by less than the table error.
  import { MARKS } from './filerows';
  import type { RangeMiss } from './outsidevoltages';

  let { miss }: { miss: RangeMiss } = $props();
  const [look, glyph] = $derived(MARKS[miss.isNear ? 'borderline' : 'fail']);
</script>

<span
  class="g {look}"
  role="img"
  aria-label={miss.isNear ? 'outside, by less than the table error' : 'outside'}
  data-range-miss>{glyph}</span
>

<style>
  .g {
    width: auto;
  }
</style>
