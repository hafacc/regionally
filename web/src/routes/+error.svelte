<script lang="ts">
  import { BASE_PATH } from "#lib/base.ts";
  import { page } from "$app/state";

  const missing = $derived(page.status === 404);
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-4 text-center">
  <h1 class="text-xl font-bold">
    {missing ? "This page could not be found." : "This page couldn't load."}
  </h1>
  <a class="font-semibold text-accent" href="{BASE_PATH}/">Back to the start</a>
</div>
