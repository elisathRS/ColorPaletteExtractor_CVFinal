import { raiseToast } from './toast.js';
// <dialog> helpers: showModal (page behind is inert, Esc closes), manual Tab trap as a fallback, focus restored on close.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const visible = (n) => !n.closest('[hidden]') && n.getClientRects().length > 0;
const focusables = (dlg) => [...dlg.querySelectorAll(FOCUSABLE)].filter(visible);

function trap(dlg, e) {
  if (e.key !== 'Tab') return;
  const items = focusables(dlg);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (!dlg.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

const openers = new WeakMap();

/** Wire a dialog once: Tab trap, backdrop click closes, focus returns to the opener on close. */
export function setupDialog(dlg, { backdropClose = true } = {}) {
  dlg.addEventListener('keydown', (e) => trap(dlg, e));
  if (backdropClose) dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => {
    const opener = openers.get(dlg);
    if (opener && opener.isConnected && !opener.closest('[hidden]')) opener.focus();
    openers.delete(dlg);
  });
}

/** Open as a modal. `focusTarget` is the element (or a selector) that gets initial focus. */
export function openDialog(dlg, { opener = document.activeElement, focusTarget } = {}) {
  if (!dlg.open) {
    if (opener && opener !== document.body) openers.set(dlg, opener);
    dlg.showModal();
    raiseToast();
  }
  const t = typeof focusTarget === 'string' ? dlg.querySelector(focusTarget) : focusTarget;
  (t || focusables(dlg)[0])?.focus();
}

export const closeDialog = (dlg) => { if (dlg.open) dlg.close(); };
