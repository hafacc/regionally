<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  /** How a button looks: the main action, or a quieter one. */
  type ButtonVariant = "primary" | "secondary" | "quiet" | "ghost";

  const VARIANTS: Record<ButtonVariant, string> = {
    primary: "bg-accent text-on-accent enabled:hover:opacity-90",
    secondary: "bg-accent-soft text-accent-ink enabled:hover:opacity-80",
    quiet: "bg-surface-muted text-text enabled:hover:bg-surface-hover",
    ghost: "text-muted enabled:hover:bg-surface-hover enabled:hover:text-text",
  };

  // The small one is as tall as a `Segmented` beside it, but takes a finger
  // as far around it as the regular one.
  const SIZES = {
    regular: "h-11 px-5 text-[0.9375rem]",
    small:
      "relative h-9 px-3.5 text-sm pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0",
  };

  let {
    variant = "primary",
    size = "regular",
    class: className = "",
    type = "button",
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, "class"> & {
    variant?: ButtonVariant;
    size?: keyof typeof SIZES;
    class?: string;
  } = $props();
</script>

<button
  {type}
  class="inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition disabled:opacity-50 {SIZES[
    size
  ]} {VARIANTS[variant]} {className}"
  {...rest}
>
  {@render children?.()}
</button>
