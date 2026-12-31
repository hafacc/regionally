<script lang="ts">
  let {
    failed,
    class: extra = "",
  }: {
    /** Whether looking for the map failed, rather than found none. */
    failed: boolean;
    /** More classes for the text. */
    class?: string;
  } = $props();
</script>

<!-- Why someone who has answered doesn't see their own map. -->
<p class="text-sm text-muted {extra}" data-testid="own-map-note">
  {#if failed}
    Your map couldn't load. Reload to try again.
  {:else}
    Answers are saved anonymously, so we can't look up which one is yours. To
    see your map, open this page in the browser you answered from.
  {/if}
</p>
