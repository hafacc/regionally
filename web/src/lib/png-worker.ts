/** A picture to encode, sent to the worker. */
export interface PngRequest {
  /** Told apart from other requests by this. */
  requestId: number;
  /** The picture, handed over. */
  bitmap: ImageBitmap;
}

/** The worker's answer to a `PngRequest`. */
export interface PngReply {
  /** The request's. */
  requestId: number;
  /** The PNG, or null when it couldn't be made here. */
  png: Blob | null;
}

async function encode(bitmap: ImageBitmap): Promise<Blob> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}

self.onmessage = async ({ data }: MessageEvent<PngRequest>) => {
  const { requestId, bitmap } = data;
  const png = await encode(bitmap).catch(() => null);
  const reply: PngReply = { requestId, png };
  self.postMessage(reply);
};
