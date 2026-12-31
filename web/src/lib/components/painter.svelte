<script lang="ts">
  import type { Snippet } from "svelte";
  import { type Atlas, shapesFor } from "../atlas";
  import type { MapInfo } from "../maps";
  import { GROUP_NAMES, groupFill, UNPAINTED } from "../palette";
  import { Viewport } from "../viewport.svelte";
  import EditTools from "./edit-tools.svelte";
  import PainterFrame from "./painter-frame.svelte";
  import Segmented from "./segmented.svelte";

  /** What a pointer drag on the map does. */
  type Tool = "paint" | "move";

  let {
    map,
    atlas,
    colorCount = $bindable(),
    colors = $bindable(),
    onchange,
    notice = "",
    regions,
    actions,
    help,
    helpText,
  }: {
    /** The map being painted. */
    map: MapInfo;
    /** Projected shapes. */
    atlas: Atlas;
    /** How many colors to paint with. */
    colorCount: number;
    /** Color per state, `UNPAINTED` where none. */
    colors: number[];
    /** Called after every change to `colors`. */
    onchange: () => void;
    /** A message shown over the top of the map, if not empty. */
    notice?: string;
    /** The number of regions, where it's theirs to pick, on a phone on its side. */
    regions?: Snippet;
    /** Shown above the tools on a phone on its side, where nothing sits above the map. */
    actions?: Snippet;
    /** Shown after the colors on a phone on its side. */
    help?: Snippet;
    /** Put over the map, whose box it is to stay in. */
    helpText?: Snippet;
  } = $props();

  /** How long `showMissing` blinks what's missing, in ms. */
  const FLASH_MILLIS = 2400;

  const shapes = $derived(shapesFor(map, atlas));

  let tool = $state<Tool>("paint");
  let activeColor = $state(0);
  $effect(() => {
    if (activeColor >= colorCount) activeColor = colorCount - 1;
  });
  const viewport = new Viewport();
  let hovered = $state<number | null>(null);
  // Whether a mouse or pen pressed where it is now would pan: it is off
  // every state. Kept while pressed, so the cursor holds for the drag.
  let hoverPans = $state(false);
  // The state last painted or tapped, named and outlined until another is.
  let lastTouched = $state<number | null>(null);
  // Said to screen readers once a stroke ends.
  let announcement = $state("");
  let flashing = $state(false);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let svg: SVGSVGElement | undefined = $state();

  // The colors each change overwrote, to put back on undo, and how many there
  // were to paint with if the change was of that.
  let history = $state.raw<
    { overwrote: Map<number, number>; colorCount?: number }[]
  >([]);
  let stroke: Map<number, number> | null = null;
  let lastPoint: { x: number; y: number } | null = null;
  // The state named before the current stroke, named again if a pinch takes
  // the stroke back.
  let touchedBeforeStroke: number | null = null;

  $effect(() => () => clearTimeout(flashTimer));

  $effect(() => viewport.fit());
  $effect(() => {
    viewport.element = svg;
  });

  const painted = $derived(
    colors.filter((color) => color !== UNPAINTED).length,
  );
  // With a mouse, the state under it; otherwise the last one touched.
  const named = $derived(hovered ?? lastTouched);
  const usedCounts = $derived(
    Array.from({ length: colorCount }, (_, color) =>
      colors.reduce((count, value) => count + (value === color ? 1 : 0), 0),
    ),
  );

  function indexAt(clientX: number, clientY: number): number | null {
    const element = document.elementFromPoint(clientX, clientY);
    const index = element?.getAttribute("data-index");
    return index === null || index === undefined ? null : Number(index);
  }

  function setColor(index: number, color: number): void {
    if (colors[index] === color) return;
    if (stroke && !stroke.has(index)) stroke.set(index, colors[index]);
    colors[index] = color;
  }

  // Paint the state under every point along the drag, so a fast stroke
  // skips none.
  function paintAlong(clientX: number, clientY: number): void {
    const from = lastPoint ?? { x: clientX, y: clientY };
    const distance = Math.hypot(clientX - from.x, clientY - from.y);
    const steps = Math.max(1, Math.ceil(distance / 3));
    for (let index = 1; index <= steps; index++) {
      const under = indexAt(
        from.x + ((clientX - from.x) * index) / steps,
        from.y + ((clientY - from.y) * index) / steps,
      );
      if (under !== null) {
        setColor(under, activeColor);
        lastTouched = under;
      }
    }
    lastPoint = { x: clientX, y: clientY };
  }

  function beginStroke(): void {
    stroke = new Map();
  }

  function endStroke(): void {
    if (stroke && stroke.size > 0) {
      history = [...history, { overwrote: stroke }];
      onchange();
      announcement = describeStroke([...stroke.keys()]);
    }
    stroke = null;
    lastPoint = null;
  }

  /** A stroke in words: "Painted Ohio Orange", "Painted 5 states Orange". */
  function describeStroke(changed: number[]): string {
    const color = colors[changed[0]];
    const what =
      changed.length === 1
        ? shapes[changed[0]].name
        : `${changed.length} states`;
    return color === UNPAINTED
      ? `Cleared ${what}`
      : `Painted ${what} ${GROUP_NAMES[color]}`;
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    svg?.setPointerCapture(event.pointerId);
    const start = viewport.pointerDown(event);
    if (start === "pinch") {
      takeBackStroke();
    } else if (start === "first") {
      // A pointer that lands off every state pans, so one finger or a mouse
      // can get around a zoomed map.
      const offMap = indexAt(event.clientX, event.clientY) === null;
      if (tool === "move" || offMap) {
        viewport.startPan(event);
      } else {
        touchedBeforeStroke = lastTouched;
        beginStroke();
        lastPoint = null;
        paintAlong(event.clientX, event.clientY);
      }
    }
  }

  // The second finger turns the gesture into a pinch, taking back anything
  // the first finger painted or named on its way down.
  function takeBackStroke(): void {
    if (stroke) {
      for (const [index, color] of stroke) colors[index] = color;
      stroke = null;
      lastPoint = null;
      lastTouched = touchedBeforeStroke;
    }
    hovered = null;
  }

  function onPointerMove(event: PointerEvent): void {
    // Under pointer capture the event target is the svg; find what's beneath.
    // Only a hovering pointer names what's under it: a finger names a state
    // by painting or tapping it, never by pinching or panning over it.
    hovered =
      event.pointerType === "touch"
        ? null
        : indexAt(event.clientX, event.clientY);
    if (event.pointerType !== "touch" && !viewport.pressed) {
      hoverPans = hovered === null;
    }
    if (!viewport.pointerMove(event) && stroke) {
      paintAlong(event.clientX, event.clientY);
    }
  }

  function onPointerUp(event: PointerEvent): void {
    viewport.pointerUp(event);
    endStroke();
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    viewport.zoom(event.deltaY < 0 ? 1.25 : 0.8, event.clientX, event.clientY);
  }

  function clearAll(): void {
    beginStroke();
    colors.forEach((_, index) => {
      setColor(index, UNPAINTED);
    });
    endStroke();
  }

  /** Paint with another number of colors, clearing what has a color past it. */
  export function changeCount(count: number): void {
    const overwrote = new Map<number, number>();
    colors.forEach((color, index) => {
      if (color < count) return;
      overwrote.set(index, color);
      colors[index] = UNPAINTED;
    });
    history = [...history, { overwrote, colorCount }];
    colorCount = count;
    announcement =
      overwrote.size === 0
        ? `Now ${count} colors`
        : describeStroke([...overwrote.keys()]);
    onchange();
  }

  function undo(): void {
    const last = history.at(-1);
    if (!last) return;
    for (const [index, color] of last.overwrote) colors[index] = color;
    colorCount = last.colorCount ?? colorCount;
    history = history.slice(0, -1);
    onchange();
  }

  /** Blink the unpainted states and unused colors; again on a second call. */
  export function showMissing(): void {
    clearTimeout(flashTimer);
    flashing = false;
    requestAnimationFrame(() => {
      flashing = true;
      flashTimer = setTimeout(() => {
        flashing = false;
      }, FLASH_MILLIS);
    });
  }
</script>

<PainterFrame
  {viewport}
  counts={usedCounts}
  active={activeColor}
  {flashing}
  onpick={(color) => (activeColor = color)}
  named={named !== null && shapes[named]
    ? { name: shapes[named].name, color: colors[named] }
    : null}
  nameInRail
  {notice}
  {announcement}
  {regions}
  {actions}
  {help}
  {helpText}
>
  {#snippet map()}
    <svg
      bind:this={svg}
      class="absolute inset-0 block h-full w-full touch-none select-none {tool ===
        "move" || hoverPans
        ? viewport.zoomed
          ? "cursor-grab"
          : "cursor-default"
        : "cursor-crosshair"}"
      viewBox={viewport.viewBox.join(" ")}
      role="application"
      aria-label="Map of the states to paint"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={() => (hovered = null)}
      onwheel={onWheel}
    >
      {#each shapes as shape, index (shape.fips)}
        <path
          d={shape.path}
          data-index={index}
          class={flashing && colors[index] === UNPAINTED
            ? "flash-unpainted"
            : ""}
          style:fill={groupFill(colors[index])}
          stroke="var(--color-piece-line)"
          stroke-width="0.5"
          vector-effect="non-scaling-stroke"
        />
      {/each}
      <path
        d={atlas.stateBorders}
        fill="none"
        stroke="var(--color-state-line)"
        stroke-width="1"
        vector-effect="non-scaling-stroke"
        pointer-events="none"
      />
      <!-- The coasts and borders, darker, so an unpainted island or edge state
           still stands out from the background. -->
      <path
        d={atlas.nationBorder}
        fill="none"
        stroke="var(--color-nation-line)"
        stroke-width="1.25"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
        pointer-events="none"
      />
      <!-- The named state, outlined rather than tinted: its fill is its color. -->
      {#if named !== null && shapes[named]}
        <path
          d={shapes[named].path}
          fill="none"
          stroke="var(--color-surface)"
          stroke-width="5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          pointer-events="none"
        />
        <path
          d={shapes[named].path}
          fill="none"
          stroke="var(--color-text)"
          stroke-width="2.5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          pointer-events="none"
        />
      {/if}
    </svg>
  {/snippet}
  {#snippet tools()}
    <Segmented
      label="Tool"
      place="tools"
      choices={[
        ["paint", "Paint"],
        ["move", "Move"],
      ]}
      bind:value={tool}
    />
    <EditTools
      {viewport}
      canUndo={history.length > 0}
      canClear={painted > 0}
      onundo={undo}
      onclear={clearAll}
    />
  {/snippet}
</PainterFrame>
