// One toast at a time in #toast-region. Not a live region: callers announce through announce().
import { $, el, clear } from './dom.js';

let current = null;

const canPopover = (r) => !!r && typeof r.showPopover === 'function' && r.hasAttribute('popover');
function popoverShow(region) { if (canPopover(region)) { try { if (region.matches(':popover-open')) region.hidePopover(); region.showPopover(); } catch { /* fixed fallback */ } } }
function popoverHide(region) { if (canPopover(region)) { try { region.hidePopover(); } catch { /* already hidden */ } } }
/** Re-enter the top layer after a modal dialog opened (top-layer order is by insertion). */
export function raiseToast() { if (current) popoverShow($('toast-region')); }

/**
 * @param {{text:string, ms:number, error?:boolean, body?:string, action?:{label:string, id?:string, onClick:()=>void}, onClose?:(reason:string)=>void}} o
 * The timer pauses while the toast has hover or focus (WCAG 2.2.1).
 */
export function showToast({ text, ms, error = false, body, action, onClose }) {
  closeToast('replaced');
  const region = $('toast-region');
  const toast = el('div', { id: 'toast', class: 'toast glass' + (error ? ' toast--error' : '') },
    el('span', { class: 'toast__text' }, el('span', { text }), body ? el('span', { text: ' ' + body }) : null));
  let btn = null;
  if (action) {
    btn = el('button', { id: action.id || 'toast-action', class: 'btn btn--plain toast__action', type: 'button', text: action.label,
      onclick: () => { closeToast('action'); action.onClick(); } });
    toast.append(btn);
  }
  clear(region); region.append(toast); popoverShow(region);

  let remaining = ms, started = Date.now(), timer = 0, paused = false;
  const start = () => { started = Date.now(); clearTimeout(timer); timer = setTimeout(() => closeToast('timeout'), remaining); };
  const pause = () => { if (paused) return; paused = true; clearTimeout(timer); remaining -= Date.now() - started; };
  const resume = () => { if (!paused || toast.matches(':hover') || toast.contains(document.activeElement)) return; paused = false; remaining = Math.max(remaining, 1000); start(); };
  toast.addEventListener('mouseenter', pause); toast.addEventListener('focusin', pause);
  toast.addEventListener('mouseleave', resume); toast.addEventListener('focusout', () => setTimeout(resume, 0));
  start();
  current = { toast, timer: () => clearTimeout(timer), onClose, actionBtn: btn };
  return { close: (reason = 'closed') => { if (current && current.toast === toast) closeToast(reason); }, actionButton: btn };
}

export function closeToast(reason = 'closed') {
  if (!current) return;
  const { toast, timer, onClose } = current;
  current = null; timer(); toast.remove(); popoverHide($('toast-region'));
  if (onClose) { try { onClose(reason); } catch (e) { console.error(e); } }
}

export const toastVisible = () => !!current;
export const toastHasAction = () => !!(current && current.actionBtn);
export const toastActionButton = () => (current ? current.actionBtn : null);
