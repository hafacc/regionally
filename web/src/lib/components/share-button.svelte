<script lang="ts">
  import { type PaintedMap, shareLink } from "../share";
  import Button from "./button.svelte";

  let {
    mine,
  }: {
    /** The map to share. */
    mine: PaintedMap;
  } = $props();

  const link = $derived(shareLink(mine));
  let copied = $state(false);
  // Where the browser won't copy, the link is shown to copy by hand.
  let refused = $state(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      refused = false;
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch (error) {
      console.warn("copy", error);
      refused = true;
    }
  }

  async function share(): Promise<void> {
    if (matchMedia("(pointer: coarse)").matches && navigator.share) {
      try {
        await navigator.share({ url: link });
      } catch (error) {
        // The person closed the sheet.
        if (error instanceof DOMException && error.name === "AbortError")
          return;
        console.warn("share", error);
        await copy();
      }
    } else {
      await copy();
    }
  }
</script>

<div class="flex flex-col gap-3">
  <Button onclick={share} class="min-w-44 self-start">
    <svg
      class="h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.25"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5" />
      <path
        d="M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2"
      />
    </svg>
    <span aria-live="polite">{copied ? "Link copied" : "Share your map"}</span>
  </Button>
  {#if refused}
    <input
      class="h-11 w-full rounded-xl bg-surface-muted px-3 text-sm"
      aria-label="Link to your map"
      readonly
      value={link}
      onfocus={(event) => event.currentTarget.select()}
    >
  {/if}
</div>
