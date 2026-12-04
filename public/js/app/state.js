// Tiny observable store. The controller is the only writer; views render from state via watch().
export function createStore(initial) {
  let state = Object.freeze({ ...initial });
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      state = Object.freeze({ ...state, ...patch });
      for (const fn of [...subs]) { try { fn(state); } catch (e) { console.error(e); } }
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    /** Call cb(selected, state) now and whenever select(state) changes by identity. */
    watch(select, cb) {
      let last = Symbol('unset');
      const run = (s) => { const v = select(s); if (v !== last) { last = v; cb(v, s); } };
      subs.add(run); run(state);
      return () => subs.delete(run);
    },
  };
}

import { DEFAULT_SETTINGS } from './config.js';

/** The one app store. Shape documented in docs/ux-spec.md §2 (views) and §3 (states). */
export const store = createStore({
  view: 'start',                                   // 'start' | 'camera' | 'result' | 'library'
  engine: { status: 'loading', error: null },      // CvClient status: loading | ready | error | busy | restarting
  db: { status: 'opening' },                       // opening | ready | failed | blocked | outdated | version | repair
  settings: { ...DEFAULT_SETTINGS },
  start: { message: null },                        // { id, text, kind }
  camera: { status: 'idle', message: null },       // idle | asking | ready | camera-* error ids
  job: { phase: 'idle', error: null },             // idle | decoding | waiting-engine | extracting | error(decode-failed|extract-timeout|extract-error|engine-failed)
  result: null,                                    // see controller.freshResult()
  library: { status: 'loading', items: [], total: 0, favoritesOnly: false, busy: null, message: null },
});
