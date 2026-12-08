<script lang="ts">
  // The reason a cell of a table of numbers is empty, opened by a click on "why". A disclosure, so it opens and
  // closes from the keyboard and by touch as well; never a reason that shows only under a
  // pointer. Its look is the shared .swhy/.cwhy note (app.css).
  let { text }: { text: string } = $props();
</script>

<details class="swhy cwhy cell" data-why-note>
  <summary>why</summary>
  <p>{text}</p>
</details>
