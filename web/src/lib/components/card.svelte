<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    class: className = "",
    children,
    ...rest
  }: Omit<HTMLAttributes<HTMLElement>, "class"> & {
    class?: string;
    children: Snippet;
  } = $props();
</script>

<section class="rounded-3xl bg-surface p-5 shadow-card {className}" {...rest}>
  {@render children()}
</section>
