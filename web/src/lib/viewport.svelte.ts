import { untrack } from "svelte";
import { US_VIEW_BOX } from "./atlas";

/** A view of the projected map: left, top, width and height in map units. */
export type ViewBox = [number, number, number, number];

/** A point on screen, in client pixels. */
interface ScreenPoint {
  x: number;
  y: number;
}

/** How far in a view can zoom, as a fraction of the home view's width. */
const MAX_ZOOM = 16;
/** Space around the whole map in a box at least `WIDE_BOX` wide, in pixels. */
const MARGIN = 16;
/** Space around the whole map in a narrower box, in pixels. */
const NARROW_MARGIN = 8;
/** How wide a box has room for the bigger margin, in pixels. */
const WIDE_BOX = 640;
/** How much of the home view's width counts as all of it, for rounding. */
const AS_WIDE = 1 - 1e-9;

/**
 * The part of the map a painter shows, and the gestures that move it: zoom
 * buttons and the wheel, two fingers that pinch and pan, and one pointer
 * that pans once the painter says so. The view box always has the shape of
 * the map's box on screen, so map units per pixel are the same both ways,
 * and never leaves the whole-map view: that one can't move, and a closer one
 * stops at its edges.
 *
 * A painter binds `boxWidth` and `boxHeight` to its box, sets `element` to
 * what fills it, calls `fit` whenever the box changes size, and hands every
 * pointer event to `pointerDown`, `pointerMove` and `pointerUp`.
 */
export class Viewport {
  /** The part of the map in view. */
  viewBox = $state<ViewBox>([...US_VIEW_BOX]);
  /** The map's box width, in pixels. */
  boxWidth = $state(0);
  /** The map's box height, in pixels. */
  boxHeight = $state(0);
  /** The element filling the box, which pointer positions are measured on. */
  element: Element | undefined;

  // The box size the view box was last fitted to.
  #fitted = { width: 0, height: 0 };
  // Pointers down on the map: two make a pinch, which zooms and pans.
  readonly #pointers = new Map<number, ScreenPoint>();
  // Where the fingers were when it began, and the view then.
  #pinchStart: {
    distance: number;
    x: number;
    y: number;
    box: ViewBox;
  } | null = null;
  // Set by a pinch until every pointer is up, so a finger left down after
  // one does nothing.
  #pinched = false;
  #panStart: { x: number; y: number; box: ViewBox } | null = null;

  /** The whole-map view for the box as it is now. */
  homeView(): ViewBox {
    return fitHome(this.boxWidth, this.boxHeight);
  }

  /** Show the whole map. */
  goHome(): void {
    this.viewBox = this.homeView();
  }

  /** Whether the view is closer than the whole map, so there is somewhere to pan. */
  get zoomed(): boolean {
    return this.#closerThan(this.homeView());
  }

  /**
   * Fit the view to the box's current size: refit the whole map, or keep a
   * zoomed view's center and scale. Call it from an effect.
   */
  fit(): void {
    const width = this.boxWidth;
    const height = this.boxHeight;
    if (width <= 0 || height <= 0) return;
    untrack(() => {
      const { width: fittedWidth, height: fittedHeight } = this.#fitted;
      if (
        fittedWidth === 0 ||
        !this.#closerThan(fitHome(fittedWidth, fittedHeight))
      ) {
        this.goHome();
      } else {
        const [x, y, viewWidth, viewHeight] = this.viewBox;
        const perPixel = viewWidth / fittedWidth;
        const centerX = x + viewWidth / 2;
        const centerY = y + viewHeight / 2;
        this.#show([
          centerX - (width * perPixel) / 2,
          centerY - (height * perPixel) / 2,
          width * perPixel,
          height * perPixel,
        ]);
      }
      this.#fitted = { width, height };
    });
  }

  /** Map units per screen pixel. */
  get perPixel(): number {
    return this.boxWidth > 0 ? this.viewBox[2] / this.boxWidth : 1;
  }

  /** The map point under a screen point. */
  toMap(clientX: number, clientY: number): [number, number] {
    const rect = this.element?.getBoundingClientRect();
    const [x, y, width, height] = this.viewBox;
    if (!rect || rect.width === 0 || rect.height === 0) {
      return [x + width / 2, y + height / 2];
    } else {
      return [
        x + ((clientX - rect.left) * width) / rect.width,
        y + ((clientY - rect.top) * height) / rect.height,
      ];
    }
  }

  /**
   * Zoom in by `factor` (below 1 zooms out), keeping the map point under
   * the given screen point still, or the view's center without one.
   */
  zoom(factor: number, clientX?: number, clientY?: number): void {
    const [x, y, width, height] = this.viewBox;
    const [centerX, centerY] =
      clientX !== undefined && clientY !== undefined
        ? this.toMap(clientX, clientY)
        : [x + width / 2, y + height / 2];
    const newWidth = this.#clampWidth(width / factor);
    const scale = newWidth / width;
    this.#show([
      centerX - (centerX - x) * scale,
      centerY - (centerY - y) * scale,
      newWidth,
      height * scale,
    ]);
  }

  /** Whether a pinch or pan is moving the view, or a finger is left from one. */
  get moving(): boolean {
    return (
      this.#pinchStart !== null || this.#pinched || this.#panStart !== null
    );
  }

  /** Whether any pointer is down on the map. */
  get pressed(): boolean {
    return this.#pointers.size > 0;
  }

  /**
   * Note a pointer going down. Returns `"pinch"` when it is the second,
   * which starts a pinch; `"first"` when it is the only one and may paint
   * or pan, as the painter decides; and `"ignore"` otherwise.
   */
  pointerDown(event: PointerEvent): "pinch" | "first" | "ignore" {
    this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.#pointers.size === 2) {
      this.#panStart = null;
      this.#pinched = true;
      this.#pinchStart = { ...this.#pinchNow(), box: [...this.viewBox] };
      return "pinch";
    } else if (this.#pointers.size === 1 && !this.#pinched) {
      return "first";
    } else {
      return "ignore";
    }
  }

  /** Make the one pointer down drag the map. */
  startPan(event: PointerEvent): void {
    this.#panStart = {
      x: event.clientX,
      y: event.clientY,
      box: [...this.viewBox],
    };
  }

  /**
   * Follow a pointer: pinch or pan if one is under way. Returns whether the
   * move was the view's, so the painter leaves it alone.
   */
  pointerMove(event: PointerEvent): boolean {
    if (this.#pointers.has(event.pointerId)) {
      this.#pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    }
    if (this.#pinchStart) {
      this.#movePinch();
      return true;
    } else if (this.#pinched) {
      return true;
    } else if (this.#panStart) {
      const rect = this.element?.getBoundingClientRect();
      if (!rect || rect.width === 0) return true;
      const [x, y, width, height] = this.#panStart.box;
      const perPixel = width / rect.width;
      this.#show([
        x - (event.clientX - this.#panStart.x) * perPixel,
        y - (event.clientY - this.#panStart.y) * perPixel,
        width,
        height,
      ]);
      return true;
    } else {
      return false;
    }
  }

  /** Note a pointer going up or being cancelled. */
  pointerUp(event: PointerEvent): void {
    this.#pointers.delete(event.pointerId);
    if (this.#pointers.size < 2) this.#pinchStart = null;
    if (this.#pointers.size === 0) this.#pinched = false;
    this.#panStart = null;
  }

  // Show a view, moved to lie within the whole map's, which it becomes once
  // as wide.
  #show(view: ViewBox): void {
    const home = this.homeView();
    const [homeX, homeY, homeWidth, homeHeight] = home;
    const [x, y, width, height] = view;
    const within = (at: number, low: number, room: number) =>
      Math.min(low + Math.max(room, 0), Math.max(low, at));
    this.viewBox =
      width >= homeWidth * AS_WIDE
        ? home
        : [
            within(x, homeX, homeWidth - width),
            within(y, homeY, homeHeight - height),
            width,
            height,
          ];
  }

  #closerThan([, , homeWidth]: ViewBox): boolean {
    return this.viewBox[2] < homeWidth * AS_WIDE;
  }

  #clampWidth(width: number): number {
    const [, , homeWidth] = this.homeView();
    return Math.min(homeWidth, Math.max(homeWidth / MAX_ZOOM, width));
  }

  #pinchNow(): { distance: number; x: number; y: number } {
    const [first, second] = [...this.#pointers.values()];
    return {
      distance: Math.hypot(first.x - second.x, first.y - second.y),
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    };
  }

  // Zoom by how far the fingers have spread, keeping the map point that was
  // between them between them. Worked out from where the pinch began, not
  // from the last move: the fingers move one at a time, so at the edge of
  // how far it zooms every other move would be lost.
  #movePinch(): void {
    const rect = this.element?.getBoundingClientRect();
    if (!this.#pinchStart || !rect) return;
    const now = this.#pinchNow();
    const { distance, x: startX, y: startY, box } = this.#pinchStart;
    const [x, y, width, height] = box;
    const anchorX = x + ((startX - rect.left) * width) / rect.width;
    const anchorY = y + ((startY - rect.top) * height) / rect.height;
    const newWidth = this.#clampWidth(
      (width * distance) / Math.max(now.distance, 1),
    );
    const newHeight = (height * newWidth) / width;
    this.#show([
      anchorX - ((now.x - rect.left) * newWidth) / rect.width,
      anchorY - ((now.y - rect.top) * newHeight) / rect.height,
      newWidth,
      newHeight,
    ]);
  }
}

/** The whole map, centered in a box, with a small margin around it. */
export function fitHome(boxWidth: number, boxHeight: number): ViewBox {
  const margin = boxWidth < WIDE_BOX ? NARROW_MARGIN : MARGIN;
  const [x, y, width, height] = US_VIEW_BOX;
  const scale = Math.max(
    Math.min(
      (boxWidth - 2 * margin) / width,
      (boxHeight - 2 * margin) / height,
    ),
    // A box too small for the margin still shows the map.
    Math.min(boxWidth / width, boxHeight / height) / 2,
  );
  const viewWidth = boxWidth / scale;
  const viewHeight = boxHeight / scale;
  return [
    x - (viewWidth - width) / 2,
    y - (viewHeight - height) / 2,
    viewWidth,
    viewHeight,
  ];
}
