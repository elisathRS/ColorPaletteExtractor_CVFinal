// Validate and decode a user-chosen file. The browser decodes the image (OpenCV's imgcodecs is disabled).
import { LIMITS } from '../app/config.js';

/** -> null when OK, else 'not-image' | 'too-large' (ux-spec: unsupported-file). */
export function validateFile(file) {
  if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) return 'not-image';
  if (file.size > LIMITS.maxFileBytes) return 'too-large';
  return null;
}

/** Decode to an ImageBitmap (EXIF orientation applied by default). The caller closes it. Wrap in withTimeout. */
export function decodeFile(file) {
  return createImageBitmap(file);
}

/** First image file from a drop or paste DataTransfer, or null. */
export function firstImageFile(dt) {
  if (!dt) return null;
  const files = [...(dt.files || [])];
  return files.find((f) => f.type.startsWith('image/')) || files[0] || null;
}
