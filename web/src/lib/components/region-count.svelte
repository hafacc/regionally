<script lang="ts">
  import Segmented from "#lib/components/segmented.svelte";
  import { MAX_COLORS, MIN_COLORS } from "#lib/maps.ts";

  let {
    colorCount,
    onpick,
  }: {
    /** How many regions there are now, each a color. */
    colorCount: number;
    /** Called with another number picked. */
    onpick: (colorCount: number) => void;
  } = $props();

  const choices = Array.from(
    { length: MAX_COLORS - MIN_COLORS + 1 },
    (_, index) => [MIN_COLORS + index, String(MIN_COLORS + index)] as const,
  );
</script>

<!-- How many regions to paint a test with. -->
<Segmented
  label="Regions"
  place="regions"
  {choices}
  bind:value={
    () => colorCount,
    (count) => {
    if (count !== colorCount) onpick(count);
  }
  }
/>
