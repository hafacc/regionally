import { describe, expect, it } from "bun:test";
import { US_VIEW_BOX } from "../src/lib/atlas.ts";
import type { ViewBox, Viewport } from "../src/lib/viewport.svelte.ts";

// Outside the compiler a rune is only a name; reading what it holds is enough here.
Object.assign(globalThis, { $state: <Value>(value: Value): Value => value });
const { fitHome, Viewport: View } = await import(
  "../src/lib/viewport.svelte.ts"
);

const WIDTH = 990;
const HEIGHT = 510;

/** Give the map's box a size, as the page does. */
function resize(viewport: Viewport, width: number, height: number): void {
  viewport.boxWidth = width;
  viewport.boxHeight = height;
  viewport.element = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  } as Element;
  viewport.fit();
}

function viewportOf(width = WIDTH, height = HEIGHT): Viewport {
  const viewport = new View();
  resize(viewport, width, height);
  return viewport;
}

function pointer(pointerId: number, clientX: number, clientY: number) {
  return { pointerId, clientX, clientY } as PointerEvent;
}

/** Drag the map with one pointer. */
function drag(viewport: Viewport, byX: number, byY: number): void {
  const start = pointer(1, WIDTH / 2, HEIGHT / 2);
  expect(viewport.pointerDown(start)).toBe("first");
  viewport.startPan(start);
  viewport.pointerMove(pointer(1, WIDTH / 2 + byX, HEIGHT / 2 + byY));
  viewport.pointerUp(start);
}

/** Pinch around a place, from one distance between the fingers to another, moving both along. */
function pinch(
  viewport: Viewport,
  [atX, atY]: [number, number],
  from: number,
  to: number,
  [byX, byY]: [number, number] = [0, 0],
): void {
  viewport.pointerDown(pointer(1, atX - from / 2, atY));
  expect(viewport.pointerDown(pointer(2, atX + from / 2, atY))).toBe("pinch");
  const steps = 8;
  for (let step = 1; step <= steps; step++) {
    const part = step / steps;
    const apart = from + (to - from) * part;
    viewport.pointerMove(
      pointer(1, atX - apart / 2 + byX * part, atY + byY * part),
    );
    viewport.pointerMove(
      pointer(2, atX + apart / 2 + byX * part, atY + byY * part),
    );
  }
  viewport.pointerUp(pointer(1, 0, 0));
  viewport.pointerUp(pointer(2, 0, 0));
}

/** Expect the view to lie within the whole map's and to have the box's shape. */
function expectInside(viewport: Viewport): void {
  const [homeX, homeY, homeWidth, homeHeight] = viewport.homeView();
  const [x, y, width, height] = viewport.viewBox;
  const slack = 1e-6;
  expect(x).toBeGreaterThanOrEqual(homeX - slack);
  expect(y).toBeGreaterThanOrEqual(homeY - slack);
  expect(x + width).toBeLessThanOrEqual(homeX + homeWidth + slack);
  expect(y + height).toBeLessThanOrEqual(homeY + homeHeight + slack);
  expect(width / height).toBeCloseTo(viewport.boxWidth / viewport.boxHeight);
}

function expectHome(viewport: Viewport): void {
  expect(viewport.viewBox).toEqual(viewport.homeView());
  expect(viewport.zoomed).toBe(false);
}

const FAR = [
  [5000, 0],
  [-5000, 0],
  [0, 5000],
  [0, -5000],
  [4000, 4000],
  [-4000, -4000],
] as const;

describe("fitHome", () => {
  it("shows all the land with the same small margin where it is tightest", () => {
    const [left, top, landWidth, landHeight] = US_VIEW_BOX;
    for (const [width, height, margin] of [
      [992, 516, 16],
      [992, 615, 16],
      [358, 416, 8],
      [480, 308, 8],
    ]) {
      const [x, y, viewWidth, viewHeight] = fitHome(width, height);
      const scale = width / viewWidth;
      const before = [(left - x) * scale, (top - y) * scale];
      const after = [
        (x + viewWidth - left - landWidth) * scale,
        (y + viewHeight - top - landHeight) * scale,
      ];
      expect(Math.min(...before)).toBeCloseTo(margin);
      expect(before[0]).toBeCloseTo(after[0]);
      expect(before[1]).toBeCloseTo(after[1]);
    }
  });
});

describe("Viewport", () => {
  it("can't be moved while it shows the whole map", () => {
    const viewport = viewportOf();
    for (const [byX, byY] of FAR) {
      drag(viewport, byX, byY);
      expectHome(viewport);
      pinch(viewport, [500, 250], 200, 200, [byX / 10, byY / 10]);
      expectHome(viewport);
    }
  });

  it("follows a drag up to the whole map's edges", () => {
    const viewport = viewportOf();
    viewport.zoom(2);
    const [x, y] = viewport.viewBox;
    const { perPixel } = viewport;
    drag(viewport, -40, 30);
    expect(viewport.viewBox[0]).toBeCloseTo(x + 40 * perPixel);
    expect(viewport.viewBox[1]).toBeCloseTo(y - 30 * perPixel);
    for (const [byX, byY] of FAR) {
      drag(viewport, byX, byY);
      expectInside(viewport);
    }
    // The last one went to the bottom right corner.
    const [homeX, homeY, homeWidth, homeHeight] = viewport.homeView();
    const [endX, endY, width, height] = viewport.viewBox;
    expect(endX + width).toBeCloseTo(homeX + homeWidth);
    expect(endY + height).toBeCloseTo(homeY + homeHeight);
    expect(width).toBeCloseTo(homeWidth / 2);
  });

  it("stays inside through pinches, and pinches out to the whole map", () => {
    const viewport = viewportOf();
    pinch(viewport, [700, 300], 100, 300);
    expect(viewport.viewBox[2]).toBeCloseTo(viewport.homeView()[2] / 3);
    expectInside(viewport);
    for (const [byX, byY] of FAR) {
      pinch(viewport, [500, 250], 200, 220, [byX, byY]);
      expectInside(viewport);
    }
    pinch(viewport, [20, 20], 400, 300);
    expectInside(viewport);
    pinch(viewport, [900, 480], 900, 10);
    expectHome(viewport);
  });

  it("zooms out by wheel, wherever the pointer is, to the whole map", () => {
    const viewport = viewportOf();
    for (let notch = 0; notch < 6; notch++) viewport.zoom(1.25, 10, 10);
    expect(viewport.zoomed).toBe(true);
    for (let notch = 0; notch < 5; notch++) {
      viewport.zoom(0.8, 980, 500);
      expectInside(viewport);
    }
    for (let notch = 0; notch < 3; notch++) viewport.zoom(0.8, 980, 500);
    expectHome(viewport);
  });

  it("zooms out by button from a corner to the whole map", () => {
    const viewport = viewportOf();
    for (let press = 0; press < 3; press++) viewport.zoom(1.5);
    drag(viewport, 5000, 5000);
    for (let press = 0; press < 3; press++) {
      viewport.zoom(1 / 1.5);
      expectInside(viewport);
    }
    expectHome(viewport);
  });

  it("stays inside when its box changes size", () => {
    const viewport = viewportOf();
    resize(viewport, 700, 500);
    expectHome(viewport);
    viewport.zoom(1.3);
    drag(viewport, 5000, 5000);
    const sizes: [number, number][] = [
      [360, 420],
      [990, 510],
      [480, 300],
      [1000, 620],
    ];
    for (const [width, height] of sizes) {
      resize(viewport, width, height);
      expectInside(viewport);
    }
    // A closer view than the new box's whole map keeps its center and scale.
    viewport.goHome();
    viewport.zoom(4);
    const before: ViewBox = [...viewport.viewBox];
    const { perPixel } = viewport;
    resize(viewport, 900, 600);
    const [x, y, width, height] = viewport.viewBox;
    expect(viewport.perPixel).toBeCloseTo(perPixel);
    expect(x + width / 2).toBeCloseTo(before[0] + before[2] / 2);
    expect(y + height / 2).toBeCloseTo(before[1] + before[3] / 2);
  });
});
