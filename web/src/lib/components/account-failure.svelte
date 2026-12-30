<script lang="ts">
  import { onMount } from "svelte";
  import Button from "#lib/components/button.svelte";
  import { readStatus, session } from "#lib/session.svelte.ts";

  let {
    onready,
  }: {
    /** Called once its first content is drawn. */
    onready?: () => void;
  } = $props();

  onMount(() => onready?.());
</script>

<!-- In place of painting or the results, while it isn't known which is due. -->
<div class="flex flex-col items-start gap-3 pt-2 sm:pt-8">
  <p class="text-danger" role="alert">{session.failure}</p>
  <Button onclick={readStatus}>Try again</Button>
</div>
