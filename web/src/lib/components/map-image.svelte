<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { shapesFor, US_VIEW_BOX } from "../atlas";
  import { containsPoint } from "../brush";
  import { piecePaths } from "../draw-map";
  import {
    drawPicture,
    type MapPicture,
    type PictureSize,
  } from "../map-picture";
  import { STATES_MAP } from "../maps";
  import { GROUP_NAMES, groupFill } from "../palette";
  import { encodePng } from "../png";

  const ownGroup = $props.id();
  let {
    picture,
    label,
    named = $bindable(null),
    group = ownGroup,
    size = "large",
    tappable = true,
    onshown,
  }: {
    /** What the map shows. */
    picture: MapPicture;
    /** What a screen reader hears for the picture. */
    label: string;
    /** Index of the state or county outlined and named, shared by maps side by side. */
    named?: number | null;
    /** The same for maps that share `named`, so a tap on one leaves the rest alone. */
    group?: string;
    /** How big a picture to draw. */
    size?: PictureSize;
    /** Whether a tap names a state; not on a map that is a button. */
    tappable?: boolean;
    /** Called each time a map is up, or couldn't be drawn. */
    onshown?: () => void;
  } = $props();

  /** A touch held longer than this opens the image's menu, so it is no tap, in ms. */
  const HOLD_MILLIS = 450;
  /** A touch that moves farther than this scrolls, so it is no tap, in pixels. */
  const TAP_SLOP = 10;
  /** How far the name floats from what it names, in pixels. */
  const NAME_GAP = 8;

  const [left, top, width, height] = US_VIEW_BOX;

  let frame: HTMLDivElement | undefined = $state();
  let stage: HTMLDivElement | undefined = $state();
  let image: HTMLImageElement | undefined = $state();
  let outline: SVGGElement | undefined = $state();
  let nameTag: HTMLParagraphElement | undefined = $state();
  let source = $state("");
  let failure = $state("");
  let scheme = $state(0);
  let touch: { id: number; x: number; y: number; at: number } | null = null;

  /** The state or county pointed at: its outline, name and colors, if it has its own. */
  const piece = $derived.by(() => {
    if (named === null) return null;
    if (picture.kind === "counties") {
      const { atlas } = picture;
      return {
        path: atlas.paths[named],
        name: atlas.names[named],
        colors: colorsOf(named),
      };
    } else {
      const shape = shapesFor(STATES_MAP, picture.atlas)[named];
      return { path: shape.path, name: shape.name, colors: colorsOf(named) };
    }
  });

  /** The colors a piece could be, its own first; none where they blend. */
  function colorsOf(index: number): number[] {
    if (picture.kind === "points") return [];
    const own = picture.labels[index];
    const others = picture.options?.[index] ?? [];
    return [own, ...others.filter((color) => color !== own)];
  }

  // Drawn again when the system switches between light and dark.
  $effect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const bump = () => {
      scheme++;
    };
    query.addEventListener("change", bump);
    return () => query.removeEventListener("change", bump);
  });

  // The map is up at once, as the canvas it was drawn on, which hides the
  // picture before it; the image, which can be saved, takes its place once
  // decoded, in one frame, since each would show through the other.
  let shown = "";
  $effect(() => {
    void scheme;
    if (!frame || !stage) return;
    let live = true;
    let canvas: HTMLCanvasElement;
    try {
      canvas = drawPicture(picture, getComputedStyle(frame), size);
    } catch (error) {
      console.warn("map image", error);
      stage.replaceChildren();
      source = "";
      failure =
        picture.kind === "points"
          ? "This browser can't draw the colors (it needs WebGL 2)."
          : "This browser can't draw the map.";
      untrack(() => onshown?.());
      return;
    }
    canvas.className = "block h-full w-full";
    stage.replaceChildren(canvas);
    failure = "";
    untrack(() => onshown?.());
    const encode = async () => {
      const png = await encodePng(canvas);
      if (!live) return;
      URL.revokeObjectURL(shown);
      shown = URL.createObjectURL(png);
      source = shown;
      await tick();
      await image?.decode();
      if (live) canvas.remove();
    };
    encode().catch((error) => {
      console.warn("map image", error);
      if (!live) return;
      // The canvas stays up, and says what the image would have.
      source = "";
      canvas.role = "img";
      canvas.ariaLabel = label;
    });
    return () => {
      live = false;
    };
  });
  onDestroy(() => URL.revokeObjectURL(shown));

  // Beside the piece it names, above it if there's room, and inside the map.
  // Set by hand, before the browser paints, since it hangs on both sizes.
  $effect(() => {
    if (!piece || !frame || !outline || !nameTag) return;
    const box = outline.getBBox();
    const scale = frame.clientWidth / width;
    const tagWidth = nameTag.offsetWidth;
    const tagHeight = nameTag.offsetHeight;
    const within = (at: number, room: number) =>
      Math.max(0, Math.min(at, room));
    let x = (box.x - left + box.width / 2) * scale - tagWidth / 2;
    let y = (box.y - top) * scale - NAME_GAP - tagHeight;
    if (y < 0) {
      y = (box.y - top + box.height) * scale + NAME_GAP;
      if (y + tagHeight > frame.clientHeight) {
        const before = (box.x - left) * scale - NAME_GAP - tagWidth;
        x =
          before >= 0 ? before : (box.x - left + box.width) * scale + NAME_GAP;
        y = (box.y - top + box.height / 2) * scale - tagHeight / 2;
      }
    }
    nameTag.style.left = `${within(x, frame.clientWidth - tagWidth)}px`;
    nameTag.style.top = `${within(y, frame.clientHeight - tagHeight)}px`;
  });

  const hitContext = document.createElement("canvas").getContext("2d");

  /** The state or county at a place on the screen, null off every one. */
  function indexAt(clientX: number, clientY: number): number | null {
    if (!frame || !hitContext) return null;
    const box = frame.getBoundingClientRect();
    const x = left + ((clientX - box.left) * width) / box.width;
    const y = top + ((clientY - box.top) * height) / box.height;
    const index =
      picture.kind === "counties"
        ? picture.atlas.outlines.findIndex((county) =>
            containsPoint(county, x, y),
          )
        : piecePaths(STATES_MAP, picture.atlas).findIndex((path) =>
            hitContext.isPointInPath(path, x, y),
          );
    return index < 0 ? null : index;
  }

  function onHover(event: PointerEvent): void {
    if (event.pointerType !== "touch")
      named = indexAt(event.clientX, event.clientY);
  }

  function onLeave(event: PointerEvent): void {
    if (event.pointerType !== "touch") named = null;
  }

  function onTouchDown(event: PointerEvent): void {
    // A second finger makes it a pinch.
    touch =
      tappable && event.pointerType === "touch" && event.isPrimary
        ? {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            at: event.timeStamp,
          }
        : null;
  }

  function onTouchUp(event: PointerEvent): void {
    const start = touch;
    touch = null;
    if (
      !start ||
      event.pointerId !== start.id ||
      event.timeStamp - start.at > HOLD_MILLIS ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP
    )
      return;
    const target = event.target instanceof Element ? event.target : null;
    const tapped = target?.closest<HTMLElement>("[data-map-image]");
    if (tapped && tapped === frame) {
      named = indexAt(event.clientX, event.clientY);
    } else if (tapped?.dataset.mapImage !== group) {
      named = null;
    }
  }
</script>

<svelte:window
  onpointerdown={onTouchDown}
  onpointerup={onTouchUp}
  onpointercancel={() => (touch = null)}
/>

<!-- A map as an image to copy or save. The state or county pointed at is
     outlined and named over it, out of the picture and of the pointer's way. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={frame}
  class="relative w-full"
  style:aspect-ratio="{width} / {height}"
  data-map-image={group}
  onpointermove={onHover}
  onpointerleave={onLeave}
>
  <div bind:this={stage} class="peer absolute inset-0 empty:hidden"></div>
  {#if source}
    <img
      bind:this={image}
      class="block h-full w-full peer-not-empty:invisible"
      src={source}
      alt={label}
      decoding="sync"
    >
  {/if}
  {#if failure}
    <p
      class="absolute inset-x-4 top-1/2 -translate-y-1/2 text-center text-sm text-danger"
      role="alert"
    >
      {failure}
    </p>
  {/if}
  {#if piece}
    <svg
      class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      viewBox={US_VIEW_BOX.join(" ")}
      aria-hidden="true"
    >
      <g bind:this={outline}>
        {#each [
          ["var(--color-surface)", 5],
          ["var(--color-text)", 2.5],
        ] as const as [stroke, strokeWidth] (stroke)}
          <path
            d={piece.path}
            fill="none"
            {stroke}
            stroke-width={strokeWidth}
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
            data-highlight={named}
          />
        {/each}
      </g>
    </svg>
    <p
      bind:this={nameTag}
      class="pointer-events-none absolute top-0 left-0 z-10 flex w-max max-w-full items-center gap-1.5 rounded-full bg-surface/95 px-2.5 py-1 text-sm text-muted shadow-md ring-1 ring-border"
      data-testid="named"
    >
      {#each piece.colors as color (color)}
        <span
          class="h-3 w-3 shrink-0 rounded-full"
          style:background-color={groupFill(color)}
        ></span>
      {/each}
      <span class="truncate">
        <span class="font-semibold text-text">{piece.name}</span>
        {#if piece.colors.length > 0}
          · {piece.colors.map((color) => GROUP_NAMES[color]).join(" or ")}
        {/if}
      </span>
    </p>
  {/if}
</div>
