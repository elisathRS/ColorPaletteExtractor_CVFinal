// The color engine (OpenCV in a worker) through cv-client only. Mirrors its status into the store.
import { CvClient } from '../compute/cv-client.js';
import { store } from './state.js';
import { WORKER_URL, TIMEOUTS } from './config.js';
import { showToast } from '../ui/toast.js';
import { announce } from '../ui/announce.js';
import { COPY } from '../ui/copy.js';

export const client = new CvClient({ workerUrl: WORKER_URL, readyTimeoutMs: TIMEOUTS.engineStartMs });

let userRestart = false;
client.onStatus((status, err) => {
  store.set({ engine: { status, error: err ? { code: err.code, message: err.message } : null } });
  if (status === 'ready' && userRestart) {
    userRestart = false;
    if (!document.querySelector('#sheet-repair[open]')) showToast({ text: COPY.engineRestarted, ms: TIMEOUTS.toastMs });   // Repair shows it inline
    announce(COPY.engineRestarted);
  }
  if (status === 'error') userRestart = false;
});

/** Restart (Try again / Repair). Resolves when ready; never rejects. */
export function restartEngine() {
  userRestart = true;
  announce(COPY.engineRestarting.replace('…', ''));
  return client.restart().then(() => true, () => false);
}

export const engineUsable = (engine = store.get().engine) => engine.status === 'ready' || engine.status === 'busy';
