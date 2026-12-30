<script lang="ts" generics="Value extends string | number">
  /** Where a choice is, which sets its label and how it gives way on a phone. */
  type Place = "page" | "tools";

  /**
   * Classes by place. On the page it keeps its size. Among a painter's tools
   * its label is only read aloud.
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
  };

  let {
    label,
    choices,
    value = $bindable(),
    place = "page",
  }: {
    /** What the choice is, shown before it. */
    label: string;
    /** Each option's value and what its button says. */
    choices: readonly (readonly [Value, string])[];
    /** The chosen value. */
    value: Value;
    /** Where it is. */
    place?: Place;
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
        onclick={() => (value = option)}
      >
        {text}
      </button>
    {/each}
  </div>
</fieldset>
