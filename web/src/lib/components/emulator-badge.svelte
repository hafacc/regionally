<script lang="ts">
  import { usingEmulators } from "../firebase";
  import { usingLocalBackend } from "../session.svelte";
</script>

<!-- Says this build isn't talking to the real project: the emulators, whose
     data starts empty, or this browser alone. -->
{#if usingEmulators() || usingLocalBackend()}
  <div
    class="pointer-events-none fixed bottom-2 left-2 z-50 rounded-full bg-danger px-3 py-1 text-xs font-semibold text-white"
  >
    {usingEmulators() ? "Emulated backend" : "Saved in this browser only"}
  </div>
{/if}
