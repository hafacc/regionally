<script lang="ts">
  import ToolButton from "#lib/components/tool-button.svelte";
  import ToolGroup from "#lib/components/tool-group.svelte";
  import type { Viewport } from "#lib/viewport.svelte.ts";

  let {
    viewport,
    canUndo,
    canClear,
    onundo,
    onclear,
  }: {
    /** The view the zoom buttons change. */
    viewport: Viewport;
    /** Whether there is a change to take back. */
    canUndo: boolean;
    /** Whether there is anything to clear. */
    canClear: boolean;
    /** Called to take back the last change. */
    onundo: () => void;
    /** Called to clear the map. */
    onclear: () => void;
  } = $props();
</script>

<!-- The tools every painter ends with: take back, start over and zoom. -->
<ToolGroup>
  <ToolButton disabled={!canUndo} onclick={onundo}>Undo</ToolButton>
  <ToolButton disabled={!canClear} onclick={onclear}>Clear</ToolButton>
</ToolGroup>
<ToolGroup>
  <ToolButton icon label="Zoom in" onclick={() => viewport.zoom(1.5)}>
    +
  </ToolButton>
  <ToolButton icon label="Zoom out" onclick={() => viewport.zoom(1 / 1.5)}>
    −
  </ToolButton>
  <ToolButton onclick={() => viewport.goHome()}>Fit</ToolButton>
</ToolGroup>
