<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    children,
  }: {
    /** The buttons. */
    children: Snippet;
  } = $props();
</script>

<!-- Buttons of a painter's toolbar that wrap together; in the rail of a phone
     on its side, a row of it. -->
<div class="flex gap-1.5 upright:gap-1 short:h-10 short:min-h-7 short:shrink">
  {@render children()}
</div>
