// Maps storage errors to the db state shown in #banner-db, and wraps every storage call in a timeout.
import { store } from './state.js';
import { withTimeout } from './async.js';

/** StorageError -> db status ('failed' | 'blocked' | 'outdated' | 'version' | 'repair'). */
export function dbStatusFor(err) {
  switch (err?.code) {
    case 'BLOCKED': return 'repair';                 // blocked for the whole open timeout -> Repair
    case 'VERSION': return /older than/i.test(err.message || '') ? 'version' : 'outdated';
    default: return 'failed';                        // OPEN_TIMEOUT, UNAVAILABLE, UNKNOWN, ...
  }
}

/** Full db state for a storage failure: status plus the code and cause shown in Repair -> Copy details. */
export function dbErrorState(err) {
  return {
    status: dbStatusFor(err), message: err?.message,
    code: err?.code, causeName: err?.cause?.name, causeMessage: err?.cause?.message,
  };
}

/** Run a storage call with a timeout. On a VERSION error (another tab upgraded) the banner switches to Reload. */
export async function dbCall(fn, ms, code = 'DB_TIMEOUT') {
  try {
    return await withTimeout(fn(), ms, code);
  } catch (e) {
    if (e?.code === 'VERSION') store.set({ db: dbErrorState(e) });
    throw e;
  }
}

/** True while the Reset dialog deletes the database, so its own 'blocked' event doesn't raise the "update" banner. */
export const flags = { resetting: false };
