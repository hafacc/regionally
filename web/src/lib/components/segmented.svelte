<script lang="ts" generics="Value extends string | number">
  let {
    label,
    choices,
    value = $bindable(),
  }: {
    /** What the choice is, shown before it. */
    label: string;
    /** Each option's value and what its button says. */
    choices: readonly (readonly [Value, string])[];
    /** The chosen value. */
    value: Value;
  } = $props();
</script>

<!-- One choice from a few, as a row of buttons in a pill. -->
<fieldset class="flex items-center gap-2">
  <legend class="sr-only">{label}</legend>
  <span class="text-sm font-semibold" aria-hidden="true">{label}</span>
  <div class="flex rounded-full bg-surface-muted p-0.5">
    {#each choices as [option, text] (option)}
      <button
        type="button"
        class="h-8 min-w-8 rounded-full px-3 text-sm font-semibold {value ===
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
