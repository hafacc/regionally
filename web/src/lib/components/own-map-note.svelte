<script lang="ts">
  let {
    class: extra = "",
  }: {
    /** More classes for the text. */
    class?: string;
  } = $props();
</script>

<!-- Why someone who has answered doesn't see their own map. -->
<p class="text-sm text-muted {extra}" data-testid="own-map-note">
  Answers are saved anonymously, so we can't look up which one is yours. To see
  your map, open this page in the browser you answered from.
</p>
