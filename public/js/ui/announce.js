// The ONE polite live region (#status) and the one assertive region (#status-urgent). Toasts are not live regions.
import { $ } from './dom.js';

const timers = new Map();
/** Announce text. Clearing first makes a repeated message announce again. */
export function announce(text, { urgent = false } = {}) {
  const node = $(urgent ? 'status-urgent' : 'status');
  if (!node) return;
  clearTimeout(timers.get(node));
  node.textContent = '';
  if (!text) return;
  timers.set(node, setTimeout(() => { node.textContent = text; }, 40));
}
