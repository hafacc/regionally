<script lang="ts">
  import type { Snippet } from "svelte";
  import { GROUP_NAMES, groupFill } from "../palette";

  let {
    counts,
    active,
    flashing,
    onpick,
    after,
  }: {
    /** How much is painted in each color. */
    counts: readonly number[];
    /** The color painted with, null while none is. */
    active: number | null;
    /** Whether to blink the colors not used yet. */
    flashing: boolean;
    /** Called with the color picked. */
    onpick: (color: number) => void;
    /** Put after the last color. */
    after?: Snippet;
  } = $props();
</script>

<!-- The colors to paint with. On a phone they're only swatches with their
     counts, to leave the screen to the map: in one row held upright, in two
     columns on its side, which squeeze before any is cut off. -->
<div
  class="contents short:grid short:min-h-0 short:w-32 short:shrink short:auto-rows-[minmax(1.75rem,2.5rem)] short:grid-cols-2 short:gap-1.5"
>
  <div
    class="flex shrink-0 flex-wrap gap-1.5 upright:flex-nowrap upright:gap-1 short:contents"
    role="toolbar"
    aria-label="Colors"
  >
    {#each counts as count, color (color)}
      <button
        type="button"
        class="flex h-9 shrink-0 items-center gap-1.5 rounded-full border-2 py-1 pr-3 pl-1.5 text-sm font-semibold upright:h-11 upright:min-w-0 upright:flex-1 upright:flex-col upright:justify-center upright:gap-0.5 upright:rounded-xl upright:p-0 upright:text-[0.6875rem] upright:leading-none short:h-full short:min-h-0 short:gap-1 short:px-1.5 short:py-0 short:text-xs {flashing &&
        count === 0
          ? "flash-unused"
          : ""} {active === color
          ? "border-text bg-surface"
          : "border-transparent bg-surface-muted hover:bg-surface-hover"}"
        aria-pressed={active === color}
        onclick={() => onpick(color)}
      >
        <span
          class="h-5 w-5 shrink-0 rounded-full"
          style:background-color={groupFill(color)}
        ></span>
        <span class="phone:sr-only">{GROUP_NAMES[color]}</span>
        <span class="font-normal text-muted tabular-nums">{count}</span>
      </button>
    {/each}
  </div>
  {@render after?.()}
</div>
