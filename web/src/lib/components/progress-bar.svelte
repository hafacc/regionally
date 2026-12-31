<script lang="ts">
  import type { Progress } from "#lib/analysis/progress.ts";

  let {
    progress,
    over = false,
    onvisible,
    class: extra = "",
  }: {
    /** How far along the work is; null before the first word of it. */
    progress: Progress | null;
    /** Whether it lies over the results before it, near the top, so nothing moves. */
    over?: boolean;
    /** Called once the bar shows. */
    onvisible?: () => void;
    /** More classes. */
    class?: string;
  } = $props();

  /** Work done sooner than this never shows the bar, in ms. */
  const DELAY_MILLIS = 300;

  let visible = $state(false);
  $effect(() => {
    const timer = setTimeout(() => {
      visible = true;
      onvisible?.();
    }, DELAY_MILLIS);
    return () => clearTimeout(timer);
  });

  const doing = $derived(progress?.doing ?? "Starting");
  const percent = $derived(
    progress?.done == null ? null : Math.round(progress.done * 100),
  );
</script>

<!-- What a consensus being worked out is up to. The strip fills by the share
     of the work done, or slides when nobody can know how much is left. -->
{#if visible}
  <div
    class="flex flex-col gap-1.5 text-sm text-muted {over
      ? "absolute inset-x-0 top-16 z-10 mx-auto w-72 max-w-[calc(100%-2rem)] rounded-xl bg-surface p-3 shadow-lg"
      : "w-full"} {extra}"
    data-testid="progress"
  >
    <p class="tabular-nums" aria-hidden="true">
      {doing}
    </p>
    <div
      class="h-1.5 overflow-hidden rounded-full bg-surface-hover"
      role="progressbar"
      aria-label="Working out the map"
      aria-valuetext={doing}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={percent ?? undefined}
    >
      <div
        class="h-full rounded-full bg-accent {percent === null
          ? "progress-slide w-1/4"
          : "transition-[width]"}"
        style:width={percent === null ? undefined : `${percent}%`}
      ></div>
    </div>
  </div>
{/if}
