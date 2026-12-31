<script lang="ts" generics="Value extends string | number">
  import type { Snippet } from "svelte";

  /** Where a choice is, which sets its label and how it gives way on a phone. */
  type Place = "page" | "tools" | "regions";

  /**
   * Classes by place. On the page it keeps its size. Among a painter's tools
   * its label is only read aloud. A painter's number of regions fills a line
   * of its own on an upright phone, and two short rows in the rail of one on
   * its side.
   */
  const PLACES: Record<
    Place,
    { set: string; label: string; row: string; option: string }
  > = {
    page: {
      set: "flex-wrap items-center gap-x-2 gap-y-1",
      label: "text-sm",
      row: "flex",
      option: "h-8 min-w-8 px-3",
    },
    tools: {
      set: "short:h-10 short:min-h-7 short:shrink",
      label: "hidden",
      row: "flex short:flex-1",
      option:
        "h-8 min-w-8 px-3 upright:px-2.5 short:h-full short:min-w-0 short:flex-1 short:px-0",
    },
    regions: {
      set: "shrink-0 items-center gap-2 upright:order-last upright:w-full short:min-h-0 short:w-32 short:shrink short:flex-col short:items-stretch short:gap-0.5",
      label: "text-sm short:text-xs",
      row: "flex upright:flex-1 short:grid short:min-h-0 short:auto-rows-[minmax(1.625rem,2.25rem)] short:grid-cols-3 short:rounded-2xl",
      option:
        "h-8 min-w-8 px-3 upright:h-9 upright:flex-1 upright:px-0 short:h-full short:min-w-0 short:px-0",
    },
  };

  let {
    label,
    choices,
    value = $bindable(),
    place = "page",
    face,
  }: {
    /** What the choice is, shown before it. */
    label: string;
    /** Each option's value and what its button says. */
    choices: readonly (readonly [Value, string])[];
    /** The chosen value. */
    value: Value;
    /** Where it is. */
    place?: Place;
    /** What a button shows in place of its words, which are then its name. */
    face?: Snippet<[Value]>;
  } = $props();

  const classes = $derived(PLACES[place]);
</script>

<!-- One choice from a few, as a row of buttons in a pill. -->
<fieldset class="flex {classes.set}">
  <legend class="sr-only">{label}</legend>
  <span class="font-semibold {classes.label}" aria-hidden="true">{label}</span>
  <div class="rounded-full bg-surface-muted p-0.5 {classes.row}">
    {#each choices as [option, text] (option)}
      <button
        type="button"
        class="flex items-center justify-center rounded-full text-sm font-semibold whitespace-nowrap {classes.option} {value ===
        option
          ? "bg-accent text-on-accent"
          : "text-text hover:bg-surface-hover"}"
        aria-pressed={value === option}
        aria-label={face ? text : undefined}
        title={face ? text : undefined}
        onclick={() => (value = option)}
      >
        {#if face}
          {@render face(option)}
        {:else}
          {text}
        {/if}
      </button>
    {/each}
  </div>
</fieldset>
