// withTimeout: every wait on an external event goes through here (no infinite spinners).
export class TimeoutError extends Error {
  constructor(code, ms) { super(`${code} after ${ms} ms`); this.name = 'TimeoutError'; this.code = code; }
}
export function withTimeout(promise, ms, code = 'TIMEOUT') {
  let timer;
  const t = new Promise((_, reject) => { timer = setTimeout(() => reject(new TimeoutError(code, ms)), ms); });
  return Promise.race([Promise.resolve(promise), t]).finally(() => clearTimeout(timer));
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
