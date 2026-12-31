<script lang="ts">
  let {
    open = $bindable(),
    title,
    always = false,
  }: {
    /** Whether the explanation shows. */
    open: boolean;
    /** What it explains. */
    title: string;
    /** Whether it shows on a wide screen, too, where the page has no such text. */
    always?: boolean;
  } = $props();
</script>

<!-- Beside Submit, for an explanation that opens over the map; on a phone on
     its side, a round "?" in the rail. -->
<button
  type="button"
  class="col-start-1 h-10 self-center justify-self-start text-left text-sm font-semibold text-accent hover:text-accent-ink {always
    ? "ml-auto upright:mr-auto upright:ml-0 short:col-start-auto short:mx-0"
    : "hidden phone:block short:col-start-auto"} short:h-full short:max-h-10 short:min-h-0 short:w-10 short:justify-self-center short:rounded-full short:bg-surface-muted short:text-center short:text-base short:hover:bg-surface-hover"
  aria-expanded={open}
  aria-controls="how-to"
  onclick={() => (open = !open)}
>
  <span class="short:sr-only">{title}</span>
  <span class="hidden short:inline" aria-hidden="true">?</span>
</button>
