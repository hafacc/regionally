<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { Blink } from "../blink.svelte";
  import { brushHits, fillGaps, strokeSteps } from "../brush";
  import type { CountyAtlas } from "../county-atlas";
  import { GROUP_NAMES, UNPAINTED } from "../palette";
  import { type ViewBox, Viewport } from "../viewport.svelte";
  import EditTools from "./edit-tools.svelte";
  import PainterFrame from "./painter-frame.svelte";
  import Segmented from "./segmented.svelte";
  import ToolButton from "./tool-button.svelte";
  import ToolGroup from "./tool-group.svelte";

  /** What a pointer drag on the map does. */
  type Tool = "paint" | "erase" | "move";
  /** How big the brush is. */
  type BrushSize = "small" | "medium" | "large";

  let {
    atlas,
    colorCount = $bindable(),
    colors,
    onchange,
    notice = "",
    regions,
    actions,
    help,
    helpText,
  }: {
    /** Projected counties. */
    atlas: CountyAtlas;
    /** How many colors to paint with. */
    colorCount: number;
    /** Color per county, `UNPAINTED` where none; painted in place. */
    colors: Int8Array;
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

  /** The brush's radius on screen, in pixels, by size. */
  const BRUSH_PIXELS: Record<BrushSize, number> = {
    small: 8,
    medium: 18,
    large: 40,
  };
  /** How wide a brush's button draws it, in pixels, by size. */
  const BRUSH_DOTS: Record<BrushSize, number> = {
    small: 6,
    medium: 10,
    large: 16,
  };
  /** The sharpest the canvases are drawn, in device pixels per CSS pixel. */
  const MAX_PIXEL_RATIO = 2;

  let tool = $state<Tool>("paint");
  let brushSize = $state<BrushSize>("medium");
  let activeColor = $state(0);
  $effect(() => {
    if (activeColor >= colorCount) activeColor = colorCount - 1;
  });
  const viewport = new Viewport();
  // Bumped on every change to `colors`, which is painted in place.
  let revision = $state(0);
  let hovered = $state<number | null>(null);
  // The county last under the brush's center, named until another is.
  let lastTouched = $state<number | null>(null);
  // Said to screen readers once a stroke ends.
  let announcement = $state("");
  const blink = new Blink();
  // Where a mouse or pen over the map is in its box, or a finger down on it,
  // in pixels.
  let pointer = $state<{ x: number; y: number } | null>(null);
  // What the press under way does, settled where it began.
  let pressed = $state<"paint" | "pan" | null>(null);
  let box: HTMLDivElement | undefined = $state();
  let fillCanvas: HTMLCanvasElement | undefined = $state();
  let lineCanvas: HTMLCanvasElement | undefined = $state();

  // The colors each change overwrote, to put back on undo, and how many there
  // were to paint with if the change was of that.
  let history = $state.raw<
    { overwrote: Map<number, number>; colorCount?: number }[]
  >([]);
  let stroke: Map<number, number> | null = null;
  let lastDab: [number, number] | null = null;
  // The county named before the current stroke, named again if a pinch
  // takes the stroke back.
  let touchedBeforeStroke: number | null = null;

  const brushRadius = $derived(BRUSH_PIXELS[brushSize]);
  // Whether the pointer moves the map rather than paints: the brush there
  // touches no county.
  const pans = $derived.by(() => {
    if (pressed) {
      return pressed === "pan";
    } else if (tool === "move") {
      return true;
    } else if (pointer) {
      const [x, y] = viewport.viewBox;
      const { perPixel } = viewport;
      return (
        countiesUnder(x + pointer.x * perPixel, y + pointer.y * perPixel)
          .length === 0
      );
    } else {
      return false;
    }
  });

  const paths = $derived(atlas.paths.map((path) => new Path2D(path)));
  const countyLines = $derived(new Path2D(atlas.countyLines));
  const stateLines = $derived(new Path2D(atlas.stateLines));
  const nationLine = $derived(new Path2D(atlas.nationLine));

  // Each county's color as the canvas has it.
  let drawn: Int8Array = new Int8Array(0);
  let drawnView: ViewBox | null = null;
  let drawnSize = { width: 0, height: 0, ratio: 0 };
  let redrawAll = true;
  let frame = 0;
  // The theme's colors, read from the page's CSS when it changes.
  let palette: {
    fills: Map<number, string>;
    countyLine: string;
    stateLine: string;
    nationLine: string;
  } | null = null;
  const dark = new MediaQuery("(prefers-color-scheme: dark)");

  $effect(() => () => {
    blink.stop();
    cancelAnimationFrame(frame);
  });

  $effect(() => viewport.fit());
  $effect(() => {
    viewport.element = box;
  });
  // Any change of view or size draws again; a change of theme rereads the
  // colors first.
  $effect(() => {
    void viewport.viewBox;
    void viewport.boxWidth;
    void viewport.boxHeight;
    scheduleDraw();
  });
  $effect(() => {
    void dark.current;
    palette = null;
    redrawAll = true;
    scheduleDraw();
  });

  const painted = $derived.by(() => {
    void revision;
    return colors.reduce(
      (count, color) => count + (color === UNPAINTED ? 0 : 1),
      0,
    );
  });
  const usedCounts = $derived.by(() => {
    void revision;
    const counts = new Array<number>(colorCount).fill(0);
    for (const color of colors) if (color >= 0) counts[color]++;
    return counts;
  });
  // With a mouse, the county under it; otherwise the last one touched.
  const named = $derived(hovered ?? lastTouched);
  const namedColor = $derived.by(() => {
    void revision;
    return named === null ? null : colors[named];
  });

  function readPalette(): typeof palette {
    if (!box) return null;
    const style = getComputedStyle(box);
    const variable = (name: string) => style.getPropertyValue(name).trim();
    const fills = new Map<number, string>([
      [UNPAINTED, variable("--color-unpainted")],
    ]);
    for (let color = 0; color < GROUP_NAMES.length; color++) {
      fills.set(color, variable(`--color-group-${color}`));
    }
    return {
      fills,
      countyLine: variable("--color-county-ink"),
      stateLine: variable("--color-state-ink"),
      nationLine: variable("--color-nation-line"),
    };
  }

  function scheduleDraw(): void {
    if (frame === 0 && typeof requestAnimationFrame !== "undefined") {
      frame = requestAnimationFrame(draw);
    }
  }

  /**
   * Draw what changed since the last frame. While a pinch or pan moves the
   * view, the canvases are only moved and scaled as they were drawn, and
   * drawn again once it ends.
   */
  function draw(): void {
    frame = 0;
    const fillContext = fillCanvas?.getContext("2d");
    const lineContext = lineCanvas?.getContext("2d");
    if (!fillCanvas || !lineCanvas || !fillContext || !lineContext) return;
    const { boxWidth, boxHeight, viewBox } = viewport;
    if (boxWidth <= 0 || boxHeight <= 0) return;
    if (viewport.moving && drawnView) {
      const [drawnX, drawnY, drawnWidth] = drawnView;
      const [x, y, width] = viewBox;
      const perPixel = width / boxWidth;
      const transform = `translate(${(drawnX - x) / perPixel}px, ${(drawnY - y) / perPixel}px) scale(${drawnWidth / width})`;
      fillCanvas.style.transform = transform;
      lineCanvas.style.transform = transform;
      return;
    }
    const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    if (
      drawnSize.width !== boxWidth ||
      drawnSize.height !== boxHeight ||
      drawnSize.ratio !== ratio
    ) {
      for (const canvas of [fillCanvas, lineCanvas]) {
        canvas.width = Math.round(boxWidth * ratio);
        canvas.height = Math.round(boxHeight * ratio);
      }
      drawnSize = { width: boxWidth, height: boxHeight, ratio };
      redrawAll = true;
    }
    palette ??= readPalette();
    if (!palette) return;
    const viewChanged =
      !drawnView || drawnView.some((value, index) => value !== viewBox[index]);
    const [x, y, width] = viewBox;
    const scale = (boxWidth * ratio) / width;
    for (const context of [fillContext, lineContext]) {
      context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
    }
    const shown = Int8Array.from(colors);
    const everything = redrawAll || viewChanged || drawn.length === 0;
    if (everything) {
      fillContext.save();
      fillContext.setTransform(1, 0, 0, 1, 0, 0);
      fillContext.clearRect(0, 0, fillCanvas.width, fillCanvas.height);
      fillContext.restore();
    }
    let style = "";
    for (let index = 0; index < shown.length; index++) {
      if (everything || shown[index] !== drawn[index]) {
        const fill = palette.fills.get(shown[index]) ?? "";
        if (fill !== style) {
          fillContext.fillStyle = fill;
          style = fill;
        }
        fillContext.fill(paths[index]);
      }
    }
    drawn = shown;
    if (everything) drawLines(lineContext, lineCanvas, palette, width);
    fillCanvas.style.transform = "";
    lineCanvas.style.transform = "";
    drawnView = [...viewBox];
    redrawAll = false;
  }

  function drawLines(
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    colorsNow: NonNullable<typeof palette>,
    viewWidth: number,
  ): void {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
    const perPixel = viewWidth / viewport.boxWidth;
    context.lineJoin = "round";
    context.lineWidth = 0.5 * perPixel;
    context.strokeStyle = colorsNow.countyLine;
    context.stroke(countyLines);
    context.lineWidth = 1.5 * perPixel;
    context.strokeStyle = colorsNow.stateLine;
    context.stroke(stateLines);
    // The coasts and borders, darker, so an unpainted island or edge county
    // still stands out from the background.
    context.lineWidth = 1.25 * perPixel;
    context.strokeStyle = colorsNow.nationLine;
    context.stroke(nationLine);
  }

  function countyAt(mapX: number, mapY: number): number | null {
    return brushHits(atlas.outlines, atlas.grid, mapX, mapY, 0)[0] ?? null;
  }

  /** The counties the brush touches at a place, at its size now. */
  function countiesUnder(mapX: number, mapY: number): number[] {
    const radius = brushRadius * viewport.perPixel;
    return brushHits(atlas.outlines, atlas.grid, mapX, mapY, radius);
  }

  function setColor(index: number, color: number): boolean {
    if (colors[index] === color) return false;
    if (stroke && !stroke.has(index)) stroke.set(index, colors[index]);
    colors[index] = color;
    return true;
  }

  // Dab the brush along the drag, half a radius apart, so a fast stroke
  // skips nothing.
  function brushTo(mapX: number, mapY: number): void {
    const color = tool === "erase" ? UNPAINTED : activeColor;
    const dabs = lastDab
      ? strokeSteps(lastDab, [mapX, mapY], brushRadius * viewport.perPixel)
      : [[mapX, mapY] as [number, number]];
    let changed = false;
    for (const [dabX, dabY] of dabs) {
      for (const index of countiesUnder(dabX, dabY)) {
        changed = setColor(index, color) || changed;
      }
    }
    lastDab = [mapX, mapY];
    lastTouched = countyAt(mapX, mapY) ?? lastTouched;
    if (changed) {
      revision++;
      scheduleDraw();
    }
  }

  function endStroke(): void {
    if (stroke && stroke.size > 0) {
      history = [...history, { overwrote: stroke }];
      onchange();
      announcement = describeStroke(stroke.size);
      // Clean up the edges left by drawing counties over others.
      redrawAll = true;
      scheduleDraw();
    }
    stroke = null;
    lastDab = null;
  }

  /** A stroke in words: "Painted 12 counties Orange". */
  function describeStroke(changedCount: number): string {
    const what = changedCount === 1 ? "1 county" : `${changedCount} counties`;
    return tool === "erase"
      ? `Cleared ${what}`
      : `Painted ${what} ${GROUP_NAMES[activeColor]}`;
  }

  function boxPoint(event: PointerEvent): { x: number; y: number } | null {
    const rect = box?.getBoundingClientRect();
    return rect
      ? { x: event.clientX - rect.left, y: event.clientY - rect.top }
      : null;
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    box?.setPointerCapture(event.pointerId);
    const start = viewport.pointerDown(event);
    pointer = boxPoint(event);
    if (start === "pinch") {
      takeBackStroke();
    } else if (start === "first") {
      const [mapX, mapY] = viewport.toMap(event.clientX, event.clientY);
      // A press where the brush would paint nothing pans, so one finger or a
      // mouse can get around a zoomed map.
      if (tool === "move" || countiesUnder(mapX, mapY).length === 0) {
        pressed = "pan";
        viewport.startPan(event);
      } else {
        pressed = "paint";
        touchedBeforeStroke = lastTouched;
        stroke = new Map();
        lastDab = null;
        brushTo(mapX, mapY);
      }
    }
  }

  // The second finger turns the gesture into a pinch, taking back anything
  // the first finger painted or named on its way down.
  function takeBackStroke(): void {
    if (stroke) {
      for (const [index, color] of stroke) colors[index] = color;
      stroke = null;
      lastDab = null;
      lastTouched = touchedBeforeStroke;
      revision++;
      scheduleDraw();
    }
    hovered = null;
    pressed = "pan";
  }

  function onPointerMove(event: PointerEvent): void {
    const touch = event.pointerType === "touch";
    const [mapX, mapY] = viewport.toMap(event.clientX, event.clientY);
    // Only a hovering pointer names what's under it: a finger names a county
    // by painting it, never by pinching or panning over it.
    hovered = touch ? null : countyAt(mapX, mapY);
    pointer = boxPoint(event);
    if (!viewport.pointerMove(event) && stroke) brushTo(mapX, mapY);
  }

  function onPointerUp(event: PointerEvent): void {
    viewport.pointerUp(event);
    if (!viewport.pressed) pressed = null;
    if (event.pointerType === "touch") pointer = null;
    endStroke();
    // A pinch or pan that ended leaves the view to draw properly.
    scheduleDraw();
  }

  function onPointerLeave(event: PointerEvent): void {
    if (!viewport.pressed || event.pointerType !== "touch") {
      hovered = null;
      pointer = null;
    }
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    viewport.zoom(event.deltaY < 0 ? 1.25 : 0.8, event.clientX, event.clientY);
  }

  function clearAll(): void {
    stroke = new Map();
    for (let index = 0; index < colors.length; index++) {
      setColor(index, UNPAINTED);
    }
    revision++;
    endStroke();
    announcement = "Cleared the map";
  }

  // Every county left takes the nearest painted color, as one step Undo
  // takes back.
  function fillRest(): void {
    const filled = fillGaps(colors, atlas.neighbors, atlas.places);
    stroke = new Map();
    for (let index = 0; index < colors.length; index++) {
      setColor(index, filled[index]);
    }
    const count = stroke.size;
    revision++;
    endStroke();
    announcement = `Filled ${count === 1 ? "1 county" : `${count.toLocaleString("en-US")} counties`} with the nearest colors`;
  }

  /** Paint with another number of colors, clearing what has a color past it. */
  export function changeCount(count: number): void {
    const overwrote = new Map<number, number>();
    for (let index = 0; index < colors.length; index++) {
      if (colors[index] < count) continue;
      overwrote.set(index, colors[index]);
      colors[index] = UNPAINTED;
    }
    history = [...history, { overwrote, colorCount }];
    colorCount = count;
    revision++;
    redrawAll = true;
    scheduleDraw();
    announcement =
      overwrote.size === 0
        ? `Now ${count} colors`
        : `Cleared ${overwrote.size === 1 ? "1 county" : `${overwrote.size} counties`}`;
    onchange();
  }

  function undo(): void {
    const last = history.at(-1);
    if (!last) return;
    for (const [index, color] of last.overwrote) colors[index] = color;
    colorCount = last.colorCount ?? colorCount;
    history = history.slice(0, -1);
    revision++;
    redrawAll = true;
    scheduleDraw();
    onchange();
  }

  /** Blink the unused colors; again on a second call. */
  export function showMissing(): void {
    blink.start();
  }
</script>

<PainterFrame
  {viewport}
  counts={usedCounts}
  active={tool === "erase" ? null : activeColor}
  flashing={blink.on}
  onpick={(color) => {
    activeColor = color;
    if (tool === "erase") tool = "paint";
  }}
  named={named !== null && namedColor !== null
    ? { name: atlas.names[named], color: namedColor }
    : null}
  {notice}
  {announcement}
  {regions}
  {actions}
  {help}
  {helpText}
>
  {#snippet map()}
    <div
      bind:this={box}
      class="absolute inset-0 [--color-unpainted:var(--color-unpainted-counties)] touch-none select-none {pans
        ? viewport.zoomed
          ? "cursor-grab"
          : "cursor-default"
        : "cursor-none"}"
      role="application"
      aria-label="Map of the counties to paint"
      data-testid="county-map"
      data-painted={painted}
      data-view={viewport.viewBox.join(" ")}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={onPointerLeave}
      onwheel={onWheel}
    >
      <canvas
        bind:this={fillCanvas}
        class="absolute inset-0 h-full w-full origin-top-left"
      ></canvas>
      <canvas
        bind:this={lineCanvas}
        class="absolute inset-0 h-full w-full origin-top-left"
      ></canvas>
      <!-- The named county, outlined rather than tinted: its fill is its color. -->
      {#if named !== null}
        <svg
          class="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={viewport.viewBox.join(" ")}
          aria-hidden="true"
        >
          <path
            d={atlas.paths[named]}
            fill="none"
            stroke="var(--color-surface)"
            stroke-width="4"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
          <path
            d={atlas.paths[named]}
            fill="none"
            stroke="var(--color-text)"
            stroke-width="2"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        </svg>
      {/if}
      {#if pointer && !pans}
        <div
          class="pointer-events-none absolute top-0 left-0 rounded-full border-2 border-text shadow-[0_0_0_1.5px_var(--color-surface)]"
          style:width="{2 * brushRadius}px"
          style:height="{2 * brushRadius}px"
          style:transform="translate({pointer.x - brushRadius}px, {pointer.y -
            brushRadius}px)"
          data-testid="brush"
        ></div>
      {/if}
    </div>
  {/snippet}
  {#snippet tools()}
    <Segmented
      label="Tool"
      place="tools"
      choices={[
        ["paint", "Paint"],
        ["erase", "Erase"],
        ["move", "Move"],
      ]}
      bind:value={tool}
    />
    <Segmented
      label="Brush size"
      place="tools"
      choices={[
        ["small", "Small brush"],
        ["medium", "Medium brush"],
        ["large", "Large brush"],
      ]}
      bind:value={brushSize}
    >
      {#snippet face(size)}
        <span
          class="rounded-full bg-current"
          style:width="{BRUSH_DOTS[size]}px"
          style:height="{BRUSH_DOTS[size]}px"
        ></span>
      {/snippet}
    </Segmented>
    <ToolGroup>
      <ToolButton
        label="Fill the rest"
        disabled={painted === 0 || painted === colors.length}
        onclick={fillRest}
      >
        Fill<span class="-ml-1 phone:hidden">the rest</span>
      </ToolButton>
    </ToolGroup>
    <EditTools
      {viewport}
      canUndo={history.length > 0}
      canClear={painted > 0}
      onundo={undo}
      onclear={clearAll}
    />
  {/snippet}
</PainterFrame>
