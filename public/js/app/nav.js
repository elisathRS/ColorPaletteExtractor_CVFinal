// Hash routing: #/extract, #/start, #/camera, #/library, #/palette/<id>. No server rewrite involved.
let routeFn = () => {};
export const registerRoute = (fn) => { routeFn = fn; };

/** Navigate to a hash and render its view. */
export function go(hash, opts = {}) {
  if (location.hash !== hash) history.pushState(null, '', hash);
  routeFn(opts);
}
export const currentHash = () => location.hash || '#/extract';
