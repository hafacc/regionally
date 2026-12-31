<script lang="ts">
  import Button from "#lib/components/button.svelte";
  import { describeReports } from "#lib/consensus.ts";
  import { backend, session } from "#lib/session.svelte.ts";

  // Empty until a run by hand finishes or fails.
  let status = $state("");
  let running = $state(false);

  async function refresh(): Promise<void> {
    if (!backend.refreshConsensus) return;
    running = true;
    status = "";
    try {
      const reports = await backend.refreshConsensus(false);
      status = `${describeReports(reports)}. Reload to see new results.`;
    } catch (error) {
      console.warn("refresh consensus", error);
      status = "The run failed; see the function's logs.";
    } finally {
      running = false;
    }
  }
</script>

<!-- For admins, where there is a server: the daily consensus run, now. It
     works out only the maps with new answers. -->
{#if session.admin && backend.refreshConsensus}
  <div class="flex flex-wrap items-center gap-3">
    <Button
      variant="secondary"
      size="small"
      disabled={running}
      onclick={refresh}
    >
      {running ? "Updating the results…" : "Update the results now"}
    </Button>
    {#if status}
      <p class="text-sm text-muted" role="status">{status}</p>
    {/if}
  </div>
{/if}
