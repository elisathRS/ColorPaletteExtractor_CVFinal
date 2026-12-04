// Downscale to <= maxSide on a canvas and read RGBA pixels. Never send full-size pixels to the engine.
export function fitSize(w, h, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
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
