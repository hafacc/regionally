<script lang="ts">
  import { type Atlas, shapesFor, US_VIEW_BOX } from "../atlas";
  import type { MapInfo } from "../maps";
  import { GROUP_NAMES, groupFill, UNPAINTED } from "../palette";

  /** What a pointer drag on the map does. */
  type Tool = "paint" | "move";

  let {
    map,
    atlas,
    colorCount,
    colors = $bindable(),
    onchange,
    notice = "",
  }: {
    /** The map being painted. */
    map: MapInfo;
    /** Projected shapes. */
    atlas: Atlas;
    /** How many colors the person was dealt. */
    colorCount: number;
    /** Color per state, `UNPAINTED` where none. */
    colors: number[];
    /** Called after every change to `colors`. */
    onchange: () => void;
    /** A message shown over the bottom of the map, if not empty. */
    notice?: string;
  } = $props();

  /** How long `showMissing` blinks what's missing, in ms. */
  const FLASH_MILLIS = 2400;

  const shapes = $derived(shapesFor(map, atlas));
  const home = US_VIEW_BOX;

  let tool = $state<Tool>("paint");
  let activeColor = $state(0);
  $effect(() => {
    if (activeColor >= colorCount) activeColor = colorCount - 1;
  });
  let viewBox = $state<[number, number, number, number]>([0, 0, 975, 610]);
  let hovered = $state<number | null>(null);
  // The state last painted or tapped, named and outlined until another is.
  let lastTouched = $state<number | null>(null);
  // Said to screen readers once a stroke ends.
  let announcement = $state("");
  let flashing = $state(false);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let svg: SVGSVGElement | undefined = $state();

  // One entry per stroke: the colors it overwrote, to put back on undo.
  let history = $state.raw<Map<number, number>[]>([]);
  let stroke: Map<number, number> | null = null;
  let lastPoint: { x: number; y: number } | null = null;
  let panStart: {
    x: number;
    y: number;
    box: [number, number, number, number];
  } | null = null;
  // Pointers down on the map, by id: two make a pinch, which zooms and pans.
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; x: number; y: number } | null = null;
  // Set by a pinch until every finger is up, so a finger left down doesn't
  // start painting.
  let pinched = false;

  $effect(() => {
    viewBox = [...home];
    return () => clearTimeout(flashTimer);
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

  function toMap(clientX: number, clientY: number): DOMPoint | null {
    const matrix = svg?.getScreenCTM();
    return matrix
      ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())
      : null;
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
      history = [...history, stroke];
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
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      startPinch();
    } else if (pointers.size === 1 && !pinched) {
      if (tool === "move") {
        panStart = { x: event.clientX, y: event.clientY, box: [...viewBox] };
      } else {
        beginStroke();
        lastPoint = null;
        paintAlong(event.clientX, event.clientY);
      }
    }
  }

  function pinchNow(): { distance: number; x: number; y: number } {
    const [first, second] = [...pointers.values()];
    return {
      distance: Math.hypot(first.x - second.x, first.y - second.y),
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    };
  }

  // The second finger turns the gesture into a pinch, taking back anything
  // the first finger painted on its way down.
  function startPinch(): void {
    if (stroke) {
      for (const [index, color] of stroke) colors[index] = color;
      stroke = null;
      lastPoint = null;
    }
    panStart = null;
    pinched = true;
    pinch = pinchNow();
  }

  // Zoom by how far the fingers spread, keeping the map point that was
  // between them between them.
  function movePinch(): void {
    if (!pinch || !svg) return;
    const next = pinchNow();
    const rect = svg.getBoundingClientRect();
    const [x, y, width, height] = viewBox;
    const anchorX = x + ((pinch.x - rect.left) * width) / rect.width;
    const anchorY = y + ((pinch.y - rect.top) * height) / rect.height;
    const [, , homeWidth] = home;
    const newWidth = Math.min(
      homeWidth,
      Math.max(
        homeWidth / 16,
        (width * pinch.distance) / Math.max(next.distance, 1),
      ),
    );
    const newHeight = (height * newWidth) / width;
    viewBox = [
      anchorX - ((next.x - rect.left) * newWidth) / rect.width,
      anchorY - ((next.y - rect.top) * newHeight) / rect.height,
      newWidth,
      newHeight,
    ];
    pinch = next;
  }

  function onPointerMove(event: PointerEvent): void {
    // Under pointer capture the event target is the svg; find what's beneath.
    hovered = indexAt(event.clientX, event.clientY);
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pinch) {
      movePinch();
    } else if (pinched) {
      // A finger left down after a pinch does nothing until lifted.
    } else if (panStart && svg) {
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const [x, y, width, height] = panStart.box;
      viewBox = [
        x - (event.clientX - panStart.x) / matrix.a,
        y - (event.clientY - panStart.y) / matrix.d,
        width,
        height,
      ];
    } else if (stroke) {
      paintAlong(event.clientX, event.clientY);
    }
  }

  function onPointerUp(event: PointerEvent): void {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) pinched = false;
    panStart = null;
    endStroke();
  }

  function zoom(factor: number, clientX?: number, clientY?: number): void {
    const [x, y, width, height] = viewBox;
    const center =
      clientX !== undefined && clientY !== undefined
        ? toMap(clientX, clientY)
        : new DOMPoint(x + width / 2, y + height / 2);
    if (!center) return;
    const [, , homeWidth] = home;
    const newWidth = Math.min(
      homeWidth,
      Math.max(homeWidth / 16, width / factor),
    );
    const scale = newWidth / width;
    viewBox = [
      center.x - (center.x - x) * scale,
      center.y - (center.y - y) * scale,
      newWidth,
      height * scale,
    ];
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.25 : 0.8, event.clientX, event.clientY);
  }

  function clearAll(): void {
    beginStroke();
    colors.forEach((_, index) => {
      setColor(index, UNPAINTED);
    });
    endStroke();
  }

  function undo(): void {
    const last = history.at(-1);
    if (!last) return;
    for (const [index, color] of last) colors[index] = color;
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

  const quiet =
    "h-9 rounded-full bg-surface-muted px-3.5 text-sm font-semibold text-text hover:bg-surface-hover disabled:opacity-40";
</script>

<div class="flex flex-col gap-2.5">
  <div class="flex flex-wrap gap-1.5" role="toolbar" aria-label="Colors">
    {#each usedCounts as count, color (color)}
      <button
        type="button"
        class="flex h-9 items-center gap-1.5 rounded-full border-2 py-1 pr-3 pl-1.5 text-sm font-semibold {flashing &&
        count === 0
          ? "flash-unused"
          : ""} {activeColor === color
          ? "border-text bg-surface"
          : "border-transparent bg-surface-muted hover:bg-surface-hover"}"
        aria-pressed={activeColor === color}
        onclick={() => (activeColor = color)}
      >
        <span
          class="h-5 w-5 rounded-full"
          style:background-color={groupFill(color)}
        ></span>
        {GROUP_NAMES[color]}
        <span class="font-normal text-muted tabular-nums">{count}</span>
      </button>
    {/each}
  </div>

  <!-- On a short, wide screen the map shrinks so the tools stay in view. -->
  <div
    class="w-full max-w-[calc((100dvh-17rem)*1.6)] min-w-72 self-center relative overflow-hidden rounded-2xl bg-surface-muted"
  >
    <!-- On the map, so it's in view wherever the map is; it never blocks a tap. -->
    <!-- Always displayed, even empty, so screen readers announce what fills it. -->
    <p
      class="pointer-events-none absolute bottom-2 left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 text-center text-xs font-semibold text-danger sm:text-sm"
      role="status"
      data-testid="missing"
    >
      {#if notice}
        <span
          class="inline-block rounded-full bg-surface/95 px-3 py-1 shadow-sm"
        >
          {notice}
        </span>
      {/if}
    </p>
    {#if named !== null && shapes[named]}
      <p
        class="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-surface/90 px-2.5 py-1 text-sm text-muted shadow-sm"
        data-testid="named"
      >
        <span
          class="h-3 w-3 rounded-full"
          style:background-color={groupFill(colors[named])}
        ></span>
        <span>
          <span class="font-semibold text-text">{shapes[named].name}</span>
          ·
          {colors[named] === UNPAINTED
            ? "not painted"
            : GROUP_NAMES[colors[named]]}
        </span>
      </p>
    {/if}
    <svg
      bind:this={svg}
      class="block h-auto w-full touch-none select-none {tool === "move"
        ? "cursor-grab"
        : "cursor-crosshair"}"
      viewBox={viewBox.join(" ")}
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
  </div>

  <!-- Each group of tools wraps as a whole, so no line ends in a divider. -->
  <div
    class="flex flex-wrap items-center gap-x-4 gap-y-2"
    role="toolbar"
    aria-label="Tools"
  >
    <div class="flex rounded-full bg-surface-muted p-0.5">
      {#each [
        ["paint", "Paint"],
        ["move", "Move"],
      ] as const as [value, label] (value)}
        <button
          type="button"
          class="h-8 rounded-full px-3.5 text-sm font-semibold {tool === value
            ? "bg-accent text-on-accent"
            : "text-text hover:bg-surface-hover"}"
          aria-pressed={tool === value}
          onclick={() => (tool = value)}
        >
          {label}
        </button>
      {/each}
    </div>
    <div class="flex gap-1.5">
      <button
        type="button"
        class={quiet}
        disabled={history.length === 0}
        onclick={undo}
      >
        Undo
      </button>
      <button
        type="button"
        class={quiet}
        disabled={painted === 0}
        onclick={clearAll}
      >
        Clear
      </button>
    </div>
    <div class="flex gap-1.5">
      <button
        type="button"
        class="{quiet} w-9 px-0 text-base"
        aria-label="Zoom in"
        onclick={() => zoom(1.5)}
      >
        +
      </button>
      <button
        type="button"
        class="{quiet} w-9 px-0 text-base"
        aria-label="Zoom out"
        onclick={() => zoom(1 / 1.5)}
      >
        −
      </button>
      <button type="button" class={quiet} onclick={() => (viewBox = [...home])}>
        Fit
      </button>
    </div>
  </div>

  <p class="sr-only" aria-live="polite">{announcement}</p>
</div>
