// public/js/compute/cv-client.js: main-thread client for /cv.worker.js (protocol v1, docs/00-architecture.md §5).
// Owner: Forge. Guarantees:
// - every wait has a timeout (ready 30 s, extract 20 s, ping/info 2 s by default);
// - one request on the wire at a time (FIFO queue; a request's timer starts when it is sent);
// - a stuck, crashed or OOM worker is terminate()d, every pending request is rejected, and a fresh worker is spawned;
// - replies from old workers or with an unknown id are dropped;
// - errors are Error objects with .code (wire codes + TIMEOUT, LOAD_TIMEOUT, LOAD_FAILED, WORKER_CRASHED, RESTARTED, DISPOSED).
import { PROTOCOL } from './protocol.js';

const { VERSION, REQ, RES, ERR, CLIENT_ERR, TIMEOUTS } = PROTOCOL;
const STATUSES = ['loading', 'ready', 'error', 'busy', 'restarting'];
const MAX_AUTO_RESPAWNS = 3;            // within AUTO_RESPAWN_WINDOW_MS; then stay in 'error' until restart()
const AUTO_RESPAWN_WINDOW_MS = 60000;

function codedError(code, message, extra) {
  const e = new Error(message);
  e.code = code;
  if (extra) Object.assign(e, extra);
  return e;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => {});              // observed by callers; avoid unhandled-rejection noise
  return { promise, resolve, reject };
}

export class CvClient {
  /**
   * @param {object} [opts]
   * @param {string} [opts.workerUrl='/cv.worker.js']
   * @param {number} [opts.readyTimeoutMs=30000]
   * @param {number} [opts.extractTimeoutMs=20000]
   * @param {number} [opts.pingTimeoutMs=2000]   also used for info()
   * @param {boolean} [opts.autoStart=true]      spawn the worker in the constructor
   */
  constructor({
    workerUrl = '/cv.worker.js',
    readyTimeoutMs = TIMEOUTS.READY_MS,
    extractTimeoutMs = TIMEOUTS.EXTRACT_MS,
    pingTimeoutMs = TIMEOUTS.PING_MS,
    autoStart = true,
  } = {}) {
    this.workerUrl = workerUrl;
    this.readyTimeoutMs = readyTimeoutMs;
    this.extractTimeoutMs = extractTimeoutMs;
    this.pingTimeoutMs = pingTimeoutMs;
    this._worker = null;
    this._status = 'loading';
    this._lastError = null;
    this._listeners = new Set();
    this._queue = [];                   // requests not yet sent
    this._inflight = null;              // the one request on the wire
    this._ready = deferred();
    this._readyTimer = 0;
    this._readyInfo = null;             // { opencv, loadMs }
    this._restarts = 0;
    this._autoRespawns = [];            // timestamps
    this._disposed = false;
    if (autoStart) this._spawn('loading');
  }

  /** 'loading' | 'ready' | 'error' | 'busy' | 'restarting' */
  get status() { return this._status; }
  /** Last error that put the engine in 'error' or caused a restart (Error with .code), or null. */
  get lastError() { return this._lastError; }
  /** Number of terminate()+respawn cycles (automatic and manual). */
  get restarts() { return this._restarts; }
  /** { opencv, loadMs } from the last cv-ready, or null. */
  get readyInfo() { return this._readyInfo; }

  /** Subscribe to status changes. Called immediately with the current status. Returns an unsubscribe function. */
  onStatus(fn) {
    this._listeners.add(fn);
    try { fn(this._status, this._lastError); } catch (e) { console.error(e); }
    return () => this._listeners.delete(fn);
  }

  /** Resolves with { opencv, loadMs } on cv-ready; rejects (LOAD_TIMEOUT | LOAD_FAILED | WORKER_CRASHED | ...) otherwise. */
  ready() {
    if (!this._worker && !this._disposed && this._status === 'loading') this._spawn('loading');
    return this._ready.promise;
  }

  /**
   * Run k-means in the worker. imageData.data.buffer is TRANSFERRED when the request is sent: do not reuse imageData.
   * @param {ImageData|{width:number,height:number,data:Uint8ClampedArray}} imageData  already downscaled to ≤ maxSide
   * @param {{k:number, colorSpace:'lab'|'rgb', attempts:number, alphaThreshold:number}} params
   * @param {{onProgress?:(stage:string)=>void, timeoutMs?:number}} [opts]
   * @returns {Promise<{colors:{rgb:number[],hex:string,share:number}[], compactness:number, sampled:number, ms:number, roundTripMs:number}>}
   */
  extract(imageData, params = {}, { onProgress, timeoutMs } = {}) {
    const d = imageData && imageData.data;
    const w = imageData && imageData.width, h = imageData && imageData.height;
    if (!d || !d.buffer || !Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      return Promise.reject(codedError(ERR.BAD_INPUT, 'extract() needs an ImageData with positive width/height'));
    }
    if (d.buffer.byteLength === 0) return Promise.reject(codedError(ERR.BAD_INPUT, 'ImageData buffer is detached (already sent?)'));
    if (d.length !== w * h * 4) return Promise.reject(codedError(ERR.BAD_INPUT, 'ImageData size does not match width*height*4'));
    // Send exactly the frozen params (functions or extra fields would break structured clone or the contract).
    const p = { k: params.k, colorSpace: params.colorSpace, attempts: params.attempts, alphaThreshold: params.alphaThreshold };
    // If the view doesn't cover the whole buffer, copy so the worker gets exactly w*h*4 bytes.
    const buf = d.byteOffset === 0 && d.buffer.byteLength === d.length ? d.buffer : d.slice().buffer;
    return this._request(
      { type: REQ.EXTRACT, width: w, height: h, buffer: buf, params: p },
      [buf], timeoutMs ?? this.extractTimeoutMs, RES.RESULT, onProgress,
    ).then(({ colors, compactness, sampled, ms, roundTripMs }) => ({ colors, compactness, sampled, ms, roundTripMs }));
  }

  /**
   * Health check. Resolves { heapBytes, roundTripMs }. Works while loading too (bypasses the ready gate).
   * After ready, a missing pong within pingTimeoutMs restarts the worker; before ready it only rejects with TIMEOUT
   * (the 30 s ready timeout governs loading).
   */
  ping() {
    return this._request({ type: REQ.PING }, [], this.pingTimeoutMs, RES.PONG)
      .then(({ heapBytes, roundTripMs }) => ({ heapBytes, roundTripMs }));
  }

  /** Build info for the Repair screen. Resolves { build, heapBytes, opencv, loadMs, restarts }. */
  info() {
    return this._request({ type: REQ.INFO }, [], this.pingTimeoutMs, RES.INFO)
      .then(({ build, heapBytes }) => ({ build, heapBytes, ...(this._readyInfo || {}), restarts: this._restarts }));
  }

  /** Manual restart (Repair screen / Retry). Rejects pending requests with RESTARTED. Returns ready(). */
  restart() {
    if (this._disposed) return Promise.reject(codedError(CLIENT_ERR.DISPOSED, 'Engine was disposed'));
    this._autoRespawns = [];
    this._kill(codedError(CLIENT_ERR.RESTARTED, 'Engine restarted'));
    this._restarts++;
    this._spawn('restarting');
    return this._ready.promise;
  }

  /** Terminate the worker for good. Pending and future requests reject with DISPOSED. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._kill(codedError(CLIENT_ERR.DISPOSED, 'Engine was disposed'));
    this._listeners.clear();
  }

  // --- internals --------------------------------------------------------------------------------------------
  _setStatus(s, err) {
    if (!STATUSES.includes(s)) throw new Error('bad status ' + s);
    if (err !== undefined) this._lastError = err;
    if (s === this._status) return;
    this._status = s;
    for (const fn of [...this._listeners]) { try { fn(s, this._lastError); } catch (e) { console.error(e); } }
  }

  _spawn(status) {
    if (this._disposed) return;
    if (this._ready.settled) this._ready = deferred();
    const ready = this._ready;
    this._setStatus(status);
    let w;
    try {
      w = new Worker(this.workerUrl);   // classic worker: opencv.js needs importScripts
    } catch (e) {
      return this._loadFailed(codedError(CLIENT_ERR.WORKER_CRASHED, 'Could not start the engine worker: ' + e.message));
    }
    this._worker = w;
    w.onmessage = (ev) => { if (w === this._worker) this._onMessage(ev.data); };
    w.onerror = (ev) => {
      ev.preventDefault();
      if (w !== this._worker) return;
      const err = codedError(CLIENT_ERR.WORKER_CRASHED, 'Engine crashed: ' + (ev.message || 'worker error'));
      if (this._status === 'loading' || this._status === 'restarting') this._loadFailed(err);
      else this._autoRespawn(err);
    };
    clearTimeout(this._readyTimer);
    this._readyTimer = setTimeout(() => {
      if (w !== this._worker || ready.settled) return;
      this._loadFailed(codedError(CLIENT_ERR.LOAD_TIMEOUT, `Engine did not start within ${this.readyTimeoutMs} ms`));
    }, this.readyTimeoutMs);
  }

  /** Loading failed: no automatic respawn (avoids loops on a 404 or CSP block). The UI offers restart(). */
  _loadFailed(err) {
    this._kill(err);
    this._settleReady(false, err);
    this._setStatus('error', err);
  }

  _settleReady(ok, value) {
    if (this._ready.settled) return;
    this._ready.settled = true;
    ok ? this._ready.resolve(value) : this._ready.reject(value);
  }

  /** Terminate the current worker and reject everything pending with `err`. */
  _kill(err) {
    clearTimeout(this._readyTimer);
    if (this._worker) {
      this._worker.onmessage = this._worker.onerror = null;
      this._worker.terminate();
      this._worker = null;
    }
    this._settleReady(false, err);
    const all = this._inflight ? [this._inflight, ...this._queue] : [...this._queue];
    this._inflight = null;
    this._queue = [];
    for (const r of all) { clearTimeout(r.timer); r.reject(err); }
  }

  /** Watchdog / crash / OOM after ready: terminate, reject pending, respawn (rate-limited). */
  _autoRespawn(err) {
    if (this._disposed) return;
    const now = performance.now();
    this._autoRespawns = this._autoRespawns.filter((t) => now - t < AUTO_RESPAWN_WINDOW_MS);
    this._kill(err);
    this._lastError = err;
    if (this._autoRespawns.length >= MAX_AUTO_RESPAWNS) {
      const e = codedError(err.code, `${err.message} (engine restarted ${MAX_AUTO_RESPAWNS} times in a row; giving up)`);
      this._ready = deferred();
      this._settleReady(false, e);
      return this._setStatus('error', e);
    }
    this._autoRespawns.push(now);
    this._restarts++;
    this._spawn('restarting');
  }

  _request(msg, transfer, timeoutMs, expectType, onProgress) {
    if (this._disposed) return Promise.reject(codedError(CLIENT_ERR.DISPOSED, 'Engine was disposed'));
    if (this._status === 'error') {
      const e = this._lastError || codedError(ERR.NOT_READY, 'Engine is not available');
      return Promise.reject(codedError(e.code || ERR.NOT_READY, e.message));
    }
    if (!this._worker) {                                         // autoStart:false
      this._spawn(this._status === 'loading' ? 'loading' : 'restarting');
      if (!this._worker) return Promise.reject(this._lastError || codedError(CLIENT_ERR.WORKER_CRASHED, 'No engine worker'));
    }
    return new Promise((resolve, reject) => {
      // Queued requests are bounded by the ready timeout (→ _loadFailed rejects them) or the in-flight watchdog.
      this._queue.push({ msg, transfer, timeoutMs, expectType, onProgress, resolve, reject, timer: 0 });
      this._pump();
    });
  }

  _pump() {
    if (this._inflight || !this._queue.length || !this._worker) return;
    let idx = 0;
    if (this._status !== 'ready' && this._status !== 'busy') {
      // loading/restarting: only ping may go out (the worker answers ping before cv-ready, 00 §5.5).
      // Everything else waits for cv-ready, which pumps again. error: already rejected.
      if (this._status !== 'loading' && this._status !== 'restarting') return;
      idx = this._queue.findIndex((q) => q.msg.type === REQ.PING);
      if (idx < 0) return;
    }
    const r = this._queue.splice(idx, 1)[0];
    r.id = crypto.randomUUID();
    r.t0 = performance.now();
    r.preReady = !this._ready.settled;
    this._inflight = r;
    r.timer = setTimeout(() => {
      if (this._inflight !== r) return;
      const err = codedError(CLIENT_ERR.TIMEOUT, `Engine did not answer "${r.msg.type}" within ${r.timeoutMs} ms`);
      if (r.preReady && !this._ready.settled) {
        // Still loading: importScripts/compile may block the worker's event loop for seconds. The 30 s ready timer
        // owns loading, so a late pre-ready pong is not a hang: reject this ping only (a late reply is dropped by id).
        this._inflight = null;
        r.reject(err);
        this._pump();
        return;
      }
      // cv.kmeans is synchronous and cannot be cancelled: the only recovery is terminate() + respawn.
      this._autoRespawn(err);
    }, r.timeoutMs);
    if (r.msg.type === REQ.EXTRACT) this._setStatus('busy');
    try {
      this._worker.postMessage({ v: VERSION, id: r.id, ...r.msg }, r.transfer);
    } catch (e) {
      clearTimeout(r.timer);
      this._inflight = null;
      if (this._status === 'busy') this._setStatus('ready');
      r.reject(codedError(ERR.BAD_INPUT, 'Could not send to the engine: ' + e.message));
      this._pump();
    }
  }

  _onMessage(m) {
    if (!m || typeof m !== 'object' || m.v !== VERSION) return;   // not ours / wrong version: ignore
    if (m.type === RES.CV_READY) {
      clearTimeout(this._readyTimer);
      this._readyInfo = { opencv: m.opencv, loadMs: m.loadMs };
      this._settleReady(true, { ...this._readyInfo });            // never resolve with cv
      this._setStatus('ready', null);
      this._pump();
      return;
    }
    if (m.type === RES.CV_ERROR) {
      this._loadFailed(codedError(CLIENT_ERR.LOAD_FAILED, 'Engine failed to load: ' + m.message));
      return;
    }
    const r = this._inflight;
    if (!r || m.id !== r.id) return;                               // stale or duplicate reply: drop
    if (m.type === RES.PROGRESS) {
      if (r.onProgress) { try { r.onProgress(m.stage); } catch (e) { console.error(e); } }
      return;
    }
    clearTimeout(r.timer);
    this._inflight = null;
    if (m.type === RES.ERROR) {
      const err = codedError(m.code || ERR.PROTOCOL, m.message || 'Engine error');
      if (m.code === ERR.OOM) {                                    // runtime is unusable: respawn
        r.reject(err);
        this._autoRespawn(err);
        return;
      }
      r.reject(err);
    } else if (m.type !== r.expectType) {
      r.reject(codedError(ERR.PROTOCOL, `Expected "${r.expectType}", got "${m.type}"`));
    } else {
      m.roundTripMs = Math.round(performance.now() - r.t0);
      r.resolve(m);
    }
    if (this._status === 'busy') this._setStatus('ready');
    this._pump();
  }
}

export default CvClient;
