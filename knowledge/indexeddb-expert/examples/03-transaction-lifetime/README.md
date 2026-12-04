# Example 03: transaction lifetime and atomicity (Chromium)

What good looks like, and what goes wrong:
- **Bad:** `await canvas.convertToBlob()` (or a timer, `fetch`, or the worker) between two requests of one transaction. The transaction auto-commits
  while nothing is pending, so the next call throws, and the palette is saved **without** its thumbnail. Chromium reports two different errors
  (verified):
  - the transaction already committed → **`InvalidStateError`** "The transaction has finished";
  - requests are still pending, but you call from a task outside their callbacks → **`TransactionInactiveError`** "The transaction is not active".
  Which one you get after awaiting a Blob is **timing-dependent** (observed both), so `verify.mjs` accepts either name for that check.
  Handle both the same way: it's a bug in our code, not a user error.
- **Good:** do all async preparation first, then open one `readwrite` transaction over `palettes` + `thumbnails` and resolve on `complete`.
  Awaiting IndexedDB requests themselves is fine.
- **Atomic:** a single failing request (`add()` of an existing key → `ConstraintError`) aborts the whole transaction, so the other write is rolled back.

Run: `node verify.mjs`. Sources: MDN *Using IndexedDB* (transaction lifetimes), `IDBDatabase.transaction()`, `complete`/`abort` events.
