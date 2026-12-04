// Inline messages and banners (.banner) and the progress indicator (.progress). Plain text only.
import { el, clear, icon } from './dom.js';

/**
 * Fill `container` with a banner. kind: 'info' | 'warn' | 'error'. Buttons: [{label, id?, onClick, primary?}].
 * wait:true shows a spinner instead of an icon (always paired with a timeout elsewhere).
 */
export function renderBanner(container, { kind = 'info', text, body, wait = false, buttons = [], id, extra, inline = false }) {
  clear(container);
  if (!text) { container.hidden = true; return; }
  container.hidden = false;
  const b = el('div', { class: `banner${inline ? ' banner--inline' : ''} banner--${kind}`, id, 'data-kind': kind },
    wait ? el('span', { class: 'spinner', 'aria-hidden': 'true' }) : icon(kind === 'error' ? 'alert' : 'info', 'banner__icon'),
    el('div', { class: 'banner__body' }, el('p', { class: 'banner__title', text }), body ? el('p', { class: 'banner__text', text: body }) : null, extra || null),
    buttons.length
      ? el('div', { class: 'banner__actions' }, buttons.map((x) => el('button', {
        type: 'button', id: x.id, class: 'btn btn--sm ' + (x.primary ? 'btn--primary' : 'btn--secondary'), text: x.label, onclick: x.onClick,
      })))
      : null);
  container.append(b);
}

/** Waiting indicator: spinner + label (.progress). */
export function renderProgress(container, label) {
  clear(container);
  container.hidden = false;
  container.append(el('div', { class: 'progress progress--inline' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { class: 'progress__label', text: label })));
}

export function renderPlain(container, text) {
  clear(container);
  container.hidden = !text;
  if (text) container.append(el('p', { class: 'inline-message', text }));
}

export function hideMessage(container) { clear(container); container.hidden = true; }
