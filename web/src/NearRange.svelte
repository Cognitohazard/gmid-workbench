<script lang="ts">
  // The values beside a feasible range that are borderline, in amber: "◐ from 10.32" (nearText).
  import { NEAR_MISS } from './verdict';
  let { text }: { text: string } = $props();
</script>

<span class="within" data-near-range
  ><span role="img" aria-label="borderline">{NEAR_MISS}</span>&nbsp;{text}</span
>
