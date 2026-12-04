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
