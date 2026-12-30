<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    open = $bindable(),
    title,
    children,
  }: {
    /** Whether it shows. */
    open: boolean;
    /** What it explains. */
    title: string;
    /** The explanation. */
    children: Snippet;
  } = $props();
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") open = false;
  }}
/>

{#if open}
  <!-- Fills the map it is put in, so it covers no button and a tap beside the
       text closes it rather than painting. -->
  <div class="absolute inset-0 z-20 bg-bg/50 p-2">
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      tabindex="-1"
      aria-hidden="true"
      onclick={() => (open = false)}
    ></button>
    <section
      id="how-to"
      class="relative flex max-h-full max-w-2xl flex-col rounded-xl bg-surface shadow-lg"
      aria-label={title}
      data-testid="how-to"
    >
      <button
        type="button"
        class="absolute top-0.5 right-0.5 h-9 w-9 rounded-full bg-surface text-lg text-muted hover:text-text"
        aria-label="Close"
        onclick={() => (open = false)}
      >
        ×
      </button>
      <div class="min-h-0 overflow-y-auto overscroll-contain p-3 pr-10 text-sm">
        {@render children()}
      </div>
    </section>
  </div>
{/if}
