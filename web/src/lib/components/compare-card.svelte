<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Progress } from "#lib/analysis/progress.ts";
  import Card from "#lib/components/card.svelte";
  import ProgressBar from "#lib/components/progress-bar.svelte";

  let {
    title,
    mineCaption,
    otherCaption,
    mine,
    other,
    working = false,
    progress = null,
    children,
  }: {
    /** What the card compares. */
    title: string;
    /** What the viewer's map is called. */
    mineCaption: string;
    /** What the other map is called. */
    otherCaption: string;
    /** The viewer's map. */
    mine: Snippet;
    /** The other map; undefined while it is worked out, null for none. */
    other: Snippet | null | undefined;
    /** Whether a newer other map is being worked out, with this one kept up meanwhile. */
    working?: boolean;
    /** How far along the other map is. */
    progress?: Progress | null;
    /** What goes under the maps. */
    children?: Snippet;
  } = $props();
</script>

<!-- The viewer's map and another, side by side. -->
<Card class="flex flex-col gap-4" data-testid="compare-card">
  <h2 class="text-lg font-bold">{title}</h2>
  <div class="grid gap-4 sm:grid-cols-2">
    <figure class="flex flex-col gap-2">
      <figcaption class="text-sm font-semibold">{mineCaption}</figcaption>
      {@render mine()}
    </figure>
    {#if other !== null}
      <figure class="flex flex-col gap-2">
        <figcaption class="text-sm font-semibold">{otherCaption}</figcaption>
        {#if other}
          <div class="relative" aria-busy={working}>
            {#if working}
              <ProgressBar {progress} over />
            {/if}
            <div class="transition-opacity" class:opacity-50={working}>
              {@render other()}
            </div>
          </div>
        {:else}
          <div
            class="flex aspect-[1025/605] w-full items-center justify-center rounded-2xl bg-surface-muted"
          >
            <ProgressBar {progress} class="max-w-3/4" />
          </div>
        {/if}
      </figure>
    {/if}
  </div>
  {@render children?.()}
</Card>
