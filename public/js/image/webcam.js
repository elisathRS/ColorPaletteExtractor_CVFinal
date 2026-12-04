// Webcam: one frame, then stop every track. getUserMedia may never settle (user ignores the prompt) -> timeout.
import { TIMEOUTS } from '../app/config.js';

// Camera error name -> ux-spec 3.6 state id.
const CAMERA_STATE_BY_ERROR = Object.freeze({
  NotAllowedError: 'camera-denied', SecurityError: 'camera-denied', PermissionDeniedError: 'camera-denied',
  NotFoundError: 'camera-none', DevicesNotFoundError: 'camera-none',
  NotReadableError: 'camera-busy', TrackStartError: 'camera-busy',
});

export const cameraSupported = () => !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia);

export const stopStream = (stream) => { if (stream) stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* already stopped */ } }); };

/** Error -> ux-spec camera state id. */
export function cameraStateFor(err) {
  if (err?.code === 'CAMERA_TIMEOUT') return 'camera-no-answer';
  return CAMERA_STATE_BY_ERROR[err?.name] || 'camera-unavailable';
}

/** Ask for the camera. Rejects with .code 'CAMERA_TIMEOUT' after 15 s. A stream that arrives late is stopped. */
export function requestCamera({ timeoutMs = TIMEOUTS.cameraMs, constraints = { video: { facingMode: 'environment' }, audio: false } } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(Object.assign(new Error('Camera permission timed out'), { code: 'CAMERA_TIMEOUT' }));
    }, timeoutMs);
    navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
      if (settled) { stopStream(stream); return; }        // too late: the person left or retried
      settled = true; clearTimeout(timer); resolve(stream);
    }, (err) => {
      if (settled) return;
      settled = true; clearTimeout(timer); reject(err);
    });
  });
}

/** Attach the stream and wait for the first frame (bounded). */
export async function startPreview(video, stream, timeoutMs = TIMEOUTS.cameraStartMs) {
  video.srcObject = stream;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('No camera frames'), { name: 'AbortError' })), timeoutMs);
    const ok = () => { if (video.videoWidth > 0) { clearTimeout(timer); resolve(); } };
    video.addEventListener('loadeddata', ok, { once: true });
    video.addEventListener('playing', ok, { once: true });
    video.play().then(ok, () => { /* autoplay handles it; the timeout still bounds the wait */ });
    ok();
  });
}

/** Grab the current frame as an ImageBitmap (not mirrored). The caller closes it. */
export const captureFrame = (video) => createImageBitmap(video);
