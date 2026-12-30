import type { PngReply, PngRequest } from "./png-worker";

let worker: Worker | null = null;
let failed = false;
let nextRequestId = 1;
const pending = new Map<number, (png: Blob | null) => void>();

/** Give up on the worker for good; what waits for it is encoded here. */
function giveUp(): void {
  failed = true;
  worker?.terminate();
  worker = null;
  for (const settle of pending.values()) settle(null);
  pending.clear();
}

/** The worker, started on first use. */
function encoder(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./png-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<PngReply>) => {
      pending.get(data.requestId)?.(data.png);
      pending.delete(data.requestId);
    };
    worker.onerror = giveUp;
  }
  return worker;
}

/** The canvas as a PNG made by the worker, or null when it can't. */
async function encodeAway(canvas: HTMLCanvasElement): Promise<Blob | null> {
  if (failed || typeof OffscreenCanvas === "undefined") return null;
  const bitmap = await createImageBitmap(canvas);
  if (failed) return null;
  const request: PngRequest = { requestId: nextRequestId++, bitmap };
  return new Promise((resolve) => {
    pending.set(request.requestId, resolve);
    encoder().postMessage(request, [bitmap]);
  });
}

/**
 * A canvas as a PNG, made off the page's thread where the browser can, so
 * nothing waits on it. `canvas.toBlob` won't do: Chrome puts it off until the
 * page is idle, for seconds at times. Rejects when no PNG can be made.
 */
export async function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  const png = await encodeAway(canvas).catch(() => null);
  if (png) return png;
  const encoded = atob(canvas.toDataURL("image/png").split(",")[1] ?? "");
  if (!encoded) throw new Error("no PNG");
  const bytes = Uint8Array.from(encoded, (character) =>
    character.charCodeAt(0),
  );
  return new Blob([bytes], { type: "image/png" });
}
