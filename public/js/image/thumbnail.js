// Small preview Blob (webp, falling back to jpeg). Create it BEFORE any IndexedDB transaction.
import { LIMITS } from '../app/config.js';
import { fitSize } from './prepare.js';

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

/** Render a bitmap to a Blob with the long side <= side. Resolves null if the browser cannot encode. */
export async function renderToBlob(bitmap, side, { type = 'image/webp', quality = LIMITS.thumbQuality } = {}) {
  const { width, height } = fitSize(bitmap.width, bitmap.height, side);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  let blob = await toBlob(canvas, type, quality);
  if (!blob || blob.type !== type) blob = (await toBlob(canvas, 'image/jpeg', quality)) || blob;
  canvas.width = canvas.height = 0;
  return blob || null;
}

export const makeThumbnail = (bitmap) => renderToBlob(bitmap, LIMITS.thumbSide);
export const makePreview = (bitmap) => renderToBlob(bitmap, LIMITS.cameraPreviewSide, { type: 'image/jpeg', quality: 0.9 });
