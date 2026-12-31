<script lang="ts">
  import type { Snippet } from "svelte";
  import ColorButtons from "#lib/components/color-buttons.svelte";
  import { GROUP_NAMES, groupFill, UNPAINTED } from "#lib/palette.ts";
  import { phoneOnSide } from "#lib/screen.ts";
  import type { Viewport } from "#lib/viewport.svelte.ts";

  let {
    viewport,
    counts,
    active,
    flashing,
    onpick,
    named = null,
    nameInRail = false,
    hint = "",
    notice = "",
    announcement,
    map,
    tools,
    regions,
    actions,
    help,
    helpText,
  }: {
    /** The view of the map, which this gives its size. */
    viewport: Viewport;
    /** How much is painted in each color. */
    counts: readonly number[];
    /** The color painted with, null while none is. */
    active: number | null;
    /** Whether to blink the colors not used yet. */
    flashing: boolean;
    /** Called with the color picked. */
    onpick: (color: number) => void;
    /** The state or county to name, and its color. */
    named?: { name: string; color: number } | null;
    /** Whether the name goes above the tools on a phone on its side, off the map. */
    nameInRail?: boolean;
    /** What to do next, in the name's place, if not empty. */
    hint?: string;
    /** A message shown over the top of the map, if not empty. */
    notice?: string;
    /** Said to screen readers after a change. */
    announcement: string;
    /** The map, filling its box. */
    map: Snippet;
    /** The painter's tools. */
    tools: Snippet;
    /** The number of regions, where it's theirs to pick, on a phone on its side. */
    regions?: Snippet;
    /** Shown above the tools on a phone on its side, where nothing sits above the map. */
    actions?: Snippet;
    /** Shown after the colors on a phone on its side. */
    help?: Snippet;
    /** Put over the map, whose box it is to stay in. */
    helpText?: Snippet;
  } = $props();

  const railName = $derived(nameInRail && phoneOnSide.current);
</script>

<!-- The colors, the map and the tools, one above the other: the map takes all
     the height the rest leaves, up to its own shape, and scrolls the page
     rather than be tiny. On a phone on its side it takes the middle, between a
     rail with the colors and help and a rail with the actions and the tools. -->
<div
  class="flex flex-1 flex-col gap-2.5 phone:min-h-0 short:grid short:grid-cols-[auto_minmax(0,1fr)_8.5rem] short:grid-rows-[minmax(0,1fr)] short:gap-3"
>
  <div class="contents short:flex short:min-h-0 short:flex-col short:gap-2">
    {#if phoneOnSide.current}
      {@render regions?.()}
    {/if}
    <ColorButtons
      {counts}
      {active}
      {flashing}
      {onpick}
      after={phoneOnSide.current ? help : undefined}
    />
  </div>

  <div
    class="relative max-h-[calc((min(100vw,64rem)-2rem)*0.62)] min-h-80 w-full flex-1 overflow-hidden rounded-2xl bg-surface-muted phone:max-h-none phone:min-h-0 short:h-full short:min-w-0"
    bind:clientWidth={viewport.boxWidth}
    bind:clientHeight={viewport.boxHeight}
  >
    {@render helpText?.()}
    <!-- It never blocks a tap. Always displayed, even empty, so screen readers
         announce what fills it. -->
    <p
      class="pointer-events-none absolute top-1.5 left-1/2 z-10 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 text-center text-xs font-semibold text-danger sm:text-sm short:text-xs"
      role="status"
      data-testid="missing"
    >
      {#if notice}
        <span
          class="inline-block rounded-full bg-surface/95 px-3 py-1 shadow-sm"
        >
          {notice}
        </span>
      {/if}
    </p>
    {#if !railName && !notice}
      {@render label()}
    {/if}
    {@render map()}
  </div>

  <div class="contents short:flex short:min-h-0 short:flex-col short:gap-2">
    {#if phoneOnSide.current}
      {@render actions?.()}
    {/if}
    {#if railName}
      {@render label()}
    {/if}
    <!-- Each group of tools wraps as a whole. -->
    <div
      class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 upright:justify-between upright:gap-1.5 short:mt-auto short:min-h-0 short:shrink short:flex-col short:flex-nowrap short:items-stretch short:gap-1.5"
      role="toolbar"
      aria-label="Tools"
    >
      {@render tools()}
    </div>
  </div>

  <p class="sr-only" aria-live="polite">{announcement}</p>
</div>

<!-- Over the corner of the map above Maine, where there is no land. -->
{#snippet label()}
  {#if named || hint}
    <p
      class="pointer-events-none z-10 flex items-center gap-1.5 rounded-full bg-surface/90 px-2.5 py-1 text-sm text-muted shadow-sm short:text-xs {railName
        ? "shrink-0"
        : "absolute top-1.5 right-2 max-w-[calc(100%-1rem)]"}"
      data-testid={named ? "named" : "hint"}
    >
      {#if named}
        <span
          class="h-3 w-3 shrink-0 rounded-full"
          style:background-color={groupFill(named.color)}
        ></span>
        <span class="truncate">
          <span class="font-semibold text-text">{named.name}</span>
          ·
          {named.color === UNPAINTED ? "not painted" : GROUP_NAMES[named.color]}
        </span>
      {:else}
        {hint}
      {/if}
    </p>
  {/if}
{/snippet}
