<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "#lib/components/button.svelte";

  let {
    label,
    icon = false,
    disabled = false,
    onclick,
    children,
  }: {
    /** What a screen reader hears, where the button says less. */
    label?: string;
    /** Whether it shows a sign rather than a word. */
    icon?: boolean;
    /** Whether there is nothing for it to do. */
    disabled?: boolean;
    /** Called when pressed. */
    onclick: () => void;
    /** What the button says. */
    children: Snippet;
  } = $props();
</script>

<!-- One press of a painter's toolbar, such as Undo. -->
<Button
  variant="quiet"
  size="small"
  class="short:h-full short:px-0 {icon
    ? "w-9 text-base upright:w-8 upright:px-0 short:w-10"
    : "upright:px-2 short:flex-1"}"
  aria-label={label}
  {disabled}
  {onclick}
>
  {@render children()}
</Button>
