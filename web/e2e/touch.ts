import type { Page } from "@playwright/test";

/** A point on the page, in CSS pixels. */
export type Point = [number, number];

/**
 * One touch gesture: every finger goes down at its first point together,
 * moves through `steps` even steps to its last, and lifts. Sent through the
 * Chrome DevTools protocol, so the page sees real touches.
 */
export async function gesture(
  page: Page,
  fingers: [Point, Point][],
  steps = 12,
): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const at = (step: number) =>
    fingers.map(([[fromX, fromY], [toX, toY]], id) => ({
      id,
      x: fromX + ((toX - fromX) * step) / steps,
      y: fromY + ((toY - fromY) * step) / steps,
    }));
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: at(0),
  });
  for (let step = 1; step <= steps; step++) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: at(step),
    });
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await client.detach();
}
