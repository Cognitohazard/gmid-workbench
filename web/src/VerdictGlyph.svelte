<script lang="ts">
  // The glyph of a verdict, before its word.
  import { lookOf, type ShownVerdict } from './verdict';

  let { verdict }: { verdict: ShownVerdict | undefined } = $props();
</script>

<span class:nearglyph={verdict === 'borderline'}>{lookOf(verdict).glyph}</span>
