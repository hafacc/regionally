<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Atlas } from "../atlas";
  import { Blink } from "../blink.svelte";
  import { DRAWN_SPACING, FieldRenderer, type Rgb } from "../gl-field";
  import { type LandAtlas, onLand } from "../land-atlas";
  import { buildLandGrid } from "../land-grid";
  import { GROUP_NAMES, groupFill, resolveColor } from "../palette";
  import { MAX_POINTS, type MapPoint } from "../points";
  import { Viewport } from "../viewport.svelte";
  import EditTools from "./edit-tools.svelte";
  import PainterFrame from "./painter-frame.svelte";
  import Segmented from "./segmented.svelte";
  import ToolButton from "./tool-button.svelte";
  import ToolGroup from "./tool-group.svelte";

  /** What a pointer drag on the map does. */
  type Tool = "add" | "move";

  let {
    atlas,
    land,
    colorCount = $bindable(),
    points = $bindable(),
    onchange,
    notice = "",
    regions,
    actions,
    help,
    helpText,
  }: {
    /** The states, for the lines between them. */
    atlas: Atlas;
    /** The land to put points on. */
    land: LandAtlas;
    /** How many colors to paint with. */
    colorCount: number;
    /** The points put down so far, in the order they were. */
    points: MapPoint[];
    /** Called after every finished change to `points`. */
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

  /** How far from a point a finger still picks it up, in pixels. */
  const TOUCH_REACH = 26;
  /** How far from a point a mouse still picks it up, in pixels. */
  const MOUSE_REACH = 12;
  /** How far a press moves before it drags rather than taps, in pixels, by finger and by mouse. */
  const DRAG_START = { touch: 8, mouse: 3 };
  /** A point's radius on screen, in pixels. */
  const POINT_RADIUS = 7;
  /** The sharpest the colors are drawn, in device pixels per CSS pixel. */
  const MAX_PIXEL_RATIO = 2;

  let tool = $state<Tool>("add");
  let activeColor = $state(0);
  $effect(() => {
    if (activeColor >= colorCount) activeColor = colorCount - 1;
  });
  const viewport = new Viewport();
  // The point tapped to recolor or delete, by index.
  let selected = $state<number | null>(null);
  // Said to screen readers after each change.
  let announcement = $state("");
  // Said over the map when a press can't add a point.
  let ownNotice = $state("");
  const blink = new Blink();
  // What the mouse would do here: pick up a point, add one, or nothing.
  let hoverAction = $state<"grab" | "add" | "none">("none");
  let box: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let renderer: FieldRenderer | null = null;
  let glFailed = $state(false);
  let frame = 0;
  const dark = new MediaQuery("(prefers-color-scheme: dark)");
  const touchScreen = new MediaQuery("(pointer: coarse)");

  // The points before each finished change, to put back on undo, and how many
  // colors there were if the change was of that.
  let history = $state.raw<{ points: MapPoint[]; colorCount?: number }[]>([]);
  // A press on the map that adds or moves a point, until it lifts.
  let drag: {
    index: number;
    before: MapPoint[];
    startX: number;
    startY: number;
    moved: boolean;
    added: boolean;
    touch: boolean;
  } | null = null;
  let dragging = $state(false);

  // The cells the colors are worked out on.
  const grid = $derived(buildLandGrid(land.outlines, DRAWN_SPACING));

  $effect(() => {
    if (!canvas) return;
    const made = new FieldRenderer(canvas, grid, () => {
      readColors();
      scheduleDraw();
    });
    renderer = made;
    glFailed = !made.ready;
    made.setPoints(untrack(() => points));
    readColors();
    scheduleDraw();
    return () => {
      cancelAnimationFrame(frame);
      frame = 0;
      made.dispose();
      renderer = null;
    };
  });
  $effect(() => () => blink.stop());

  $effect(() => viewport.fit());
  $effect(() => {
    viewport.element = box;
  });
  $effect(() => {
    void viewport.viewBox;
    void viewport.boxWidth;
    void viewport.boxHeight;
    scheduleDraw();
  });
  $effect(() => {
    renderer?.setPoints(points);
    scheduleDraw();
  });
  $effect(() => {
    void dark.current;
    readColors();
    scheduleDraw();
  });

  const usedCounts = $derived.by(() => {
    const counts = new Array<number>(colorCount).fill(0);
    for (const point of points)
      if (point.color < colorCount) counts[point.color]++;
    return counts;
  });
  // The color the chips show as chosen: the selected point's, or the next one's.
  const shownColor = $derived(
    selected !== null && points[selected]
      ? points[selected].color
      : activeColor,
  );
  const hint = $derived(
    ownNotice
      ? ""
      : selected !== null
        ? "Pick a color to change this point, or delete it"
        : points.length === 0
          ? touchScreen.current
            ? "Tap the land to put down a point"
            : "Click the land to put down a point"
          : "",
  );

  /** Read the theme's colors from the page's CSS into the renderer. */
  function readColors(): void {
    if (!box || !renderer) return;
    const style = getComputedStyle(box);
    const variable = (name: string) => style.getPropertyValue(name).trim();
    const groups: Rgb[] = GROUP_NAMES.map((_, color) =>
      resolveColor(variable(`--color-group-${color}`)),
    );
    renderer.setColors(groups, resolveColor(variable("--color-unpainted")));
  }

  function scheduleDraw(): void {
    if (frame === 0 && typeof requestAnimationFrame !== "undefined") {
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(): void {
    frame = 0;
    const { boxWidth, boxHeight, viewBox } = viewport;
    if (!renderer || boxWidth <= 0 || boxHeight <= 0) return;
    const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    renderer.draw(
      viewBox,
      Math.round(boxWidth * ratio),
      Math.round(boxHeight * ratio),
    );
  }

  /** The point within reach of a screen position, the nearest if several. */
  function pointNear(
    clientX: number,
    clientY: number,
    touch: boolean,
  ): number | null {
    const rect = box?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const [viewX, viewY, viewWidth] = viewport.viewBox;
    const scale = rect.width / viewWidth;
    let nearest: number | null = null;
    let nearestDistance = touch ? TOUCH_REACH : MOUSE_REACH;
    points.forEach((point, index) => {
      const distance = Math.hypot(
        rect.left + (point.x - viewX) * scale - clientX,
        rect.top + (point.y - viewY) * scale - clientY,
      );
      if (distance <= nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    });
    return nearest;
  }

  /** Finish a change: keep what came before for undo, and say what happened. */
  function commit(
    before: MapPoint[],
    message: string,
    countBefore?: number,
  ): void {
    history = [...history, { points: before, colorCount: countBefore }];
    announcement = message;
    ownNotice = "";
    onchange();
  }

  function colorName(color: number): string {
    return GROUP_NAMES[color] ?? "";
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    box?.setPointerCapture(event.pointerId);
    const start = viewport.pointerDown(event);
    if (start === "pinch") {
      takeBackDrag();
    } else if (start === "first") {
      ownNotice = "";
      const touch = event.pointerType === "touch";
      const hit =
        tool === "add" ? pointNear(event.clientX, event.clientY, touch) : null;
      const [mapX, mapY] = viewport.toMap(event.clientX, event.clientY);
      const pressStart = {
        before: points,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        touch,
      };
      if (hit !== null) {
        drag = { ...pressStart, index: hit, added: false };
        dragging = true;
      } else if (tool === "move" || !onLand(land, mapX, mapY)) {
        viewport.startPan(event);
      } else if (points.length >= MAX_POINTS) {
        ownNotice = `${MAX_POINTS} points is the most. Move or delete one.`;
      } else {
        points = [...points, { x: mapX, y: mapY, color: activeColor }];
        selected = null;
        drag = { ...pressStart, index: points.length - 1, added: true };
        dragging = true;
      }
    }
  }

  // A second finger turns the press into a pinch, taking back the point the
  // first finger added or moved.
  function takeBackDrag(): void {
    if (drag) {
      points = drag.before;
      drag = null;
      dragging = false;
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (viewport.pointerMove(event)) return;
    if (drag) {
      const threshold = drag.touch ? DRAG_START.touch : DRAG_START.mouse;
      if (
        !drag.moved &&
        Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <
          threshold
      ) {
        return;
      }
      drag.moved = true;
      const [mapX, mapY] = viewport.toMap(event.clientX, event.clientY);
      // Off the land the point waits at the last place it was on it.
      if (onLand(land, mapX, mapY)) {
        points = points.with(drag.index, {
          ...points[drag.index],
          x: mapX,
          y: mapY,
        });
      }
    } else if (event.pointerType !== "touch" && !viewport.pressed) {
      const [mapX, mapY] = viewport.toMap(event.clientX, event.clientY);
      hoverAction =
        tool === "move"
          ? "none"
          : pointNear(event.clientX, event.clientY, false) !== null
            ? "grab"
            : onLand(land, mapX, mapY)
              ? "add"
              : "none";
    }
  }

  function onPointerUp(event: PointerEvent): void {
    viewport.pointerUp(event);
    if (!drag) return;
    const { index, before, added, moved } = drag;
    drag = null;
    dragging = false;
    if (added) {
      commit(before, `Put down a ${colorName(points[index].color)} point`);
    } else if (moved) {
      commit(before, `Moved the ${colorName(points[index].color)} point`);
    } else if (selected === index) {
      selected = null;
    } else {
      selected = index;
      announcement = `Picked the ${colorName(points[index].color)} point`;
    }
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    viewport.zoom(event.deltaY < 0 ? 1.25 : 0.8, event.clientX, event.clientY);
  }

  function pickColor(color: number): void {
    activeColor = color;
    if (tool === "move") tool = "add";
    if (selected !== null && points[selected]?.color !== color) {
      const before = points;
      points = points.with(selected, { ...points[selected], color });
      commit(before, `Changed the point to ${colorName(color)}`);
    }
  }

  function deleteSelected(): void {
    if (selected === null) return;
    const before = points;
    points = points.filter((_, index) => index !== selected);
    selected = null;
    commit(before, "Deleted the point");
  }

  function clearAll(): void {
    const before = points;
    points = [];
    selected = null;
    commit(before, "Cleared the map");
  }

  /** Go on with another number of colors, deleting points with a color past it. */
  export function changeCount(count: number): void {
    const before = points;
    const countBefore = colorCount;
    points = points.filter(({ color }) => color < count);
    colorCount = count;
    const deleted = before.length - points.length;
    if (deleted > 0) selected = null;
    commit(
      before,
      deleted === 0
        ? `Now ${count} colors`
        : `Deleted ${deleted === 1 ? "1 point" : `${deleted} points`}`,
      countBefore,
    );
  }

  function undo(): void {
    const last = history.at(-1);
    if (!last) return;
    points = last.points;
    colorCount = last.colorCount ?? colorCount;
    history = history.slice(0, -1);
    selected = null;
    ownNotice = "";
    onchange();
  }

  function onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (selected === null || target?.closest("input, textarea, dialog")) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteSelected();
    } else if (event.key === "Escape") {
      selected = null;
    }
  }

  /** Blink the unused colors; again on a second call. */
  export function showMissing(): void {
    blink.start();
  }

  const pointRadius = $derived(POINT_RADIUS * viewport.perPixel);
  // The frame around everything with the land cut out, which hides the
  // colors off the land.
  const maskPath = $derived(
    `M-20000 -20000H20000V20000H-20000Z${land.landPath}`,
  );
</script>

<svelte:window onkeydown={onKeyDown} />

<PainterFrame
  {viewport}
  counts={usedCounts}
  active={tool === "add" ? shownColor : null}
  flashing={blink.on}
  onpick={pickColor}
  {hint}
  notice={ownNotice || notice}
  {announcement}
  {regions}
  {actions}
  {help}
  {helpText}
>
  {#snippet map()}
    <div
      bind:this={box}
      class="absolute inset-0 touch-none select-none {tool === "move" ||
      hoverAction === "none"
        ? viewport.zoomed
          ? "cursor-grab"
          : "cursor-default"
        : hoverAction === "grab" || dragging
          ? "cursor-pointer"
          : "cursor-crosshair"}"
      role="application"
      aria-label="Map to put colored points on"
      data-testid="point-map"
      data-points={points.length}
      data-selected={selected ?? ""}
      data-view={viewport.viewBox.join(" ")}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={() => (hoverAction = "none")}
      onwheel={onWheel}
    >
      <!-- Cut a hair short, or its colors show past the rounded corners. -->
      <canvas
        bind:this={canvas}
        class="absolute inset-0 h-full w-full [clip-path:inset(1px_round_1rem)]"
      ></canvas>
      <svg
        class="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={viewport.viewBox.join(" ")}
        aria-hidden="true"
      >
        <path
          d={maskPath}
          fill="var(--color-surface-muted)"
          fill-rule="evenodd"
        />
        <!-- Only to find your way: the colors spread across them. -->
        <path
          d={atlas.stateBorders}
          fill="none"
          stroke="var(--color-state-line)"
          stroke-width="1.875"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          data-testid="state-lines"
        />
        <path
          d={land.landPath}
          fill="none"
          stroke="var(--color-nation-line)"
          stroke-width="1.25"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      <svg
        class="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={viewport.viewBox.join(" ")}
        aria-hidden="true"
      >
        {#each points as point, index (index)}
          {#if index === selected}
            <circle
              cx={point.x}
              cy={point.y}
              r={pointRadius * 1.9}
              fill="none"
              stroke="var(--color-text)"
              stroke-width="2.5"
              vector-effect="non-scaling-stroke"
            />
          {/if}
          <circle
            cx={point.x}
            cy={point.y}
            r={pointRadius}
            fill={groupFill(point.color)}
            stroke="var(--color-surface)"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
            data-point={index}
          />
          <circle
            cx={point.x}
            cy={point.y}
            r={pointRadius * 1.2}
            fill="none"
            stroke="var(--color-text)"
            stroke-opacity="0.7"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        {/each}
      </svg>
      {#if glFailed}
        <p
          class="absolute inset-x-4 top-1/2 -translate-y-1/2 text-center text-sm text-danger"
          role="alert"
        >
          This browser can't draw the colors (it needs WebGL 2).
        </p>
      {/if}
    </div>
  {/snippet}
  {#snippet tools()}
    <Segmented
      label="Tool"
      place="tools"
      choices={[
        ["add", "Add"],
        ["move", "Move"],
      ]}
      bind:value={tool}
    />
    <ToolGroup>
      <ToolButton disabled={selected === null} onclick={deleteSelected}>
        Delete
      </ToolButton>
    </ToolGroup>
    <EditTools
      {viewport}
      canUndo={history.length > 0}
      canClear={points.length > 0}
      onundo={undo}
      onclear={clearAll}
    />
  {/snippet}
</PainterFrame>
