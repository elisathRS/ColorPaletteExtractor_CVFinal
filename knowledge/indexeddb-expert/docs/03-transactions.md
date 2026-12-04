# Transactions: scope, mode, auto-commit, `TransactionInactiveError`, durability

**Sources**
- MDN *Using IndexedDB* (Adding, retrieving and removing data; transaction lifetimes): https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB
- MDN `IDBDatabase.transaction()`: https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction
- MDN `IDBTransaction: complete event`: https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event
- MDN `IDBTransaction: abort event`: https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/abort_event

## What MDN says
- `db.transaction(storeNames, mode, { durability })`: mode `"readonly"` (default) or `"readwrite"`. Scope = the listed stores. Transactions
  with overlapping scopes and readwrite mode run one after another.
- Lifetime: "Transactions are tied very closely to the event loop. If you make a transaction and return to the event loop without using it then the
  transaction will become inactive. **The only way to keep the transaction active is to make a request on it.** … As long as there are pending
  requests the transaction remains active." Using it after that throws **`TransactionInactiveError`** ("TRANSACTION_INACTIVE_ERR").
  Verified in Chromium: if the transaction has already **committed** (nothing was pending), the call throws **`InvalidStateError`**
  "The transaction has finished" instead. Which one you get is timing-dependent (the same Blob-await bug was seen to throw either), so never
  match on one error name. Treat both as the same bug.
- `complete` fires when all requests succeeded and the data is committed. `abort` fires when the transaction is rolled back (an `error` that
  isn't `preventDefault()`ed, an explicit `tx.abort()`, or `QuotaExceededError`).
- Durability: `"strict"` = commit reported only after writing to persistent storage (recommended for data that can't be recomputed);
  `"relaxed"` = faster, for caches; `"default"` = the browser's default.
- A failing request aborts the whole transaction: **all-or-nothing** across the stores in scope.

## Rules for this project
1. Save = **one `readwrite` transaction** over `['palettes','thumbnails','history']`: put palette, put thumbnail Blob, add history event.
   Resolve the save promise on **`tx.oncomplete`**, not on the request's `success`. Reject on `tx.onabort` / `tx.onerror` with `tx.error`.
2. **Do all non-IDB work first** (create the thumbnail Blob, `crypto.randomUUID()`, `await` anything), *then* open the transaction. Never `await`
   `fetch`, `canvas.toBlob`, timers or the worker inside it.
3. Promise-wrapping single requests is fine (`await` on an IDB request keeps the transaction alive in modern browsers because the next request is
   made in the microtask after `success`), but awaiting anything else is not. Shown by `examples/03-transaction-lifetime`.
