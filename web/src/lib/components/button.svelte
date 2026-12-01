<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  /** How a button looks: the main action, a quieter one, or a destructive one. */
  type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

  const VARIANTS: Record<ButtonVariant, string> = {
    primary: "bg-accent text-on-accent hover:opacity-90",
    secondary: "bg-accent-soft text-accent-ink hover:opacity-80",
    ghost: "text-muted hover:bg-surface-hover hover:text-text",
    danger: "bg-danger-soft text-danger hover:opacity-80",
  };

  let {
    variant = "primary",
    class: className = "",
    type = "button",
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, "class"> & {
    variant?: ButtonVariant;
    class?: string;
  } = $props();
</script>

<button
  {type}
  class="inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[0.9375rem] font-semibold transition disabled:pointer-events-none disabled:opacity-50 {VARIANTS[
    variant
  ]} {className}"
  {...rest}
>
  {@render children?.()}
</button>
