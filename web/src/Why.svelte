<script lang="ts">
  // The reason a cell of a table of numbers is empty, opened by a click on "why". A disclosure, so
  // it opens and closes from the keyboard and by touch as well; never a reason that shows only
  // under a pointer. Its look is the shared .swhy/.cwhy note (app.css). `about` says what the
  // reason is for ("is margin missing for W of in"), so a screen reader names the marker by it and
  // a column header's own name does not take in a bare "why".
  let { text, about }: { text: string; about: string } = $props();
</script>

<details class="swhy cwhy cell" data-why-note>
  <summary aria-label="why {about}">why</summary>
  <p>{text}</p>
</details>
