import { serve, browser, check, done } from '../../../_verify/lib.mjs';
const srv = await serve({ root: '.' });
const b = await browser(); const page = await b.newPage();
page.on('pageerror', e => console.log('pageerror:', e.message));
await page.goto(srv.url + '/index.html'); await page.waitForFunction(() => window.results, null, { timeout: 10000 });
const r = await page.evaluate(() => window.results); console.log(JSON.stringify(r));
// Timing-dependent: Chromium throws InvalidStateError ("has finished") if the transaction already committed,
// or TransactionInactiveError ("is not active") if it is merely inactive. Both prove the transaction is unusable.
check((r.bad === 'InvalidStateError' && /has finished/.test(r.badMsg)) || (r.bad === 'TransactionInactiveError' && /not active/.test(r.badMsg)),
  'awaiting a Blob (non-IDB work) inside a transaction → the transaction is unusable: InvalidStateError "has finished" or TransactionInactiveError "not active" (timing-dependent)');
check(r.badHalfSaved, '…and the first write already auto-committed: palette saved without its thumbnail (half-saved state)');
check(r.timer === 'InvalidStateError', 'awaiting a timer inside a transaction → InvalidStateError (finished)');
check(r.inactive === 'TransactionInactiveError', 'using a still-pending transaction from outside its callbacks → TransactionInactiveError "not active"');
check(r.good === 'complete', 'prepare first, then one transaction (awaiting IDB requests is fine) → complete');
check(r.atomic === 'ConstraintError' && r.atomicRolledBack, 'one failed request aborts the whole transaction: the thumbnail write is rolled back');
check(r.counts.palettes === 2 && r.counts.thumbnails === 1, 'final state: bad + good palettes, only the good thumbnail');
await b.close(); await srv.close(); done();
