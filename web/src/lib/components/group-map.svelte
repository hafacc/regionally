<script lang="ts">
  import { type Atlas, US_VIEW_BOX } from "../atlas";
  import { drawGroups, piecePaths } from "../draw-map";
  import { MAX_COLORS, type MapInfo } from "../maps";

  let {
    map,
    atlas,
    labels,
    options,
    label,
  }: {
    /** The map the labels are for. */
    map: MapInfo;
    /** Projected shapes. */
    atlas: Atlas;
    /** Group per piece of the map. */
    labels: ArrayLike<number>;
    /** Per piece, every group it could be in; more than one draws stripes. */
    options?: readonly (readonly number[])[];
    /** What a screen reader hears for the picture. */
    label: string;
  } = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let width = $state(0);
  let scheme = $state(0);

  const box = US_VIEW_BOX;
  const shapes = $derived(piecePaths(map, atlas));
  const height = $derived(width > 0 ? (width * box[3]) / box[2] : 0);

  // Re-read the palette when the system switches between light and dark.
  $effect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const bump = () => {
      scheme++;
    };
    query.addEventListener("change", bump);
    return () => query.removeEventListener("change", bump);
  });

  $effect(() => {
    void scheme;
    if (!canvas || width === 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ratio = devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const style = getComputedStyle(canvas);
    const fills = Array.from({ length: MAX_COLORS }, (_, group) =>
      style.getPropertyValue(`--color-group-${group}`).trim(),
    );
    const scale = (width * ratio) / box[2];
    context.setTransform(scale, 0, 0, scale, -box[0] * scale, -box[1] * scale);
    context.clearRect(box[0], box[1], box[2], box[3]);
    drawGroups(
      context,
      shapes,
      atlas,
      labels,
      {
        groups: fills,
        stateLine: style.getPropertyValue("--color-state-line").trim(),
      },
      ratio / scale,
      ratio,
      options,
    );
  });
</script>

<div bind:clientWidth={width} class="w-full" role="img" aria-label={label}>
  <canvas
    bind:this={canvas}
    class="block w-full"
    style:height="{height}px"
    aria-hidden="true"
  ></canvas>
</div>
