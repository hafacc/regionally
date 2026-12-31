<script lang="ts">
  import Button from "#lib/components/button.svelte";

  let {
    onsubmit,
    onback,
  }: {
    /** Called to use the painting as the test. */
    onsubmit: () => void;
    /** Called to go back to the results without it. */
    onback: () => void;
  } = $props();
</script>

<!-- In Submit's place while an admin paints a test: above the map, or on a
     phone on its side, across the top of the rail. -->
<div class="flex items-center gap-1 short:w-full short:shrink-0">
  <Button
    variant="ghost"
    class="px-4 max-sm:h-10 max-sm:px-3 short:h-10 short:w-8 short:shrink-0 short:px-0"
    aria-label="Back"
    onclick={onback}
  >
    <span class="short:hidden">Back</span>
    <span class="hidden short:inline" aria-hidden="true">←</span>
  </Button>
  <Button
    class="max-sm:h-10 max-sm:px-4 short:h-10 short:flex-1 short:px-2 short:text-sm"
    onclick={onsubmit}
  >
    Submit test
  </Button>
</div>
