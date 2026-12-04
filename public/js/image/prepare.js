// Downscale to <= maxSide on a canvas and read RGBA pixels. Never send full-size pixels to the engine.
export function fitSize(w, h, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * Decode and shrink in one step, off the main thread: createImageBitmap(src, {resizeWidth, resizeHeight}) never builds a full-size canvas.
 * `size` is {width,height} from fitSize(). If the browser ignores or rejects resize options, falls back to the full bitmap
 * (prepare() and the thumbnail then shrink it as before). The caller closes the result.
 */
export async function resizeTo(src, size) {
  try {
    return await createImageBitmap(src, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' });
  } catch {
    return createImageBitmap(src);
  }
}

/** @param {ImageBitmap} bitmap  @returns {{imageData:ImageData, width:number, height:number}} (width/height of the downscaled data) */
export function prepare(bitmap, maxSide) {
  const { width, height } = fitSize(bitmap.width, bitmap.height, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;     // free the backing store
  return { imageData, width, height };
}

/** A private copy: extract() transfers (detaches) the buffer, so each run gets a fresh ImageData. */
export const cloneImageData = (img) => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
