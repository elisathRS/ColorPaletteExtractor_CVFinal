// Swatches (result + saved view) and palette strips (library tiles). Colors are solid: only --c / --share are set.
import { el, clear } from './dom.js';
import { COPY } from './copy.js';
import { TIMEOUTS } from '../app/config.js';
import { formatHex, formatRgb, formatShare, labelTextFor, swatchAccessibleName } from '../color/format.js';

export function renderStrip(colors, { large = false, cls = '' } = {}) {
  const strip = el('div', { class: `palette-strip${large ? ' palette-strip--lg' : ''} ${cls}`.trim(), 'aria-hidden': 'true' });
  for (const c of colors) {
    const seg = el('span', { class: 'palette-strip__seg' });
    seg.style.setProperty('--c', c.hex || formatHex(c.rgb));
    seg.style.setProperty('--share', String(c.share));
    seg.style.flexGrow = String(c.share);
    strip.append(seg);
  }
  return strip;
}

/** handlers: { onCopyHex(color, i, li), onCopyRgb(color, i) }. Re-renders the whole list. */
export function renderPalette(list, colors, handlers) {
  clear(list);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', COPY.paletteLabel(colors.length));
  colors.forEach((c, i) => {
    const hex = c.hex || formatHex(c.rgb);
    const li = el('li', { class: 'swatch', 'data-index': i, 'data-hex': hex, 'data-text': labelTextFor(c.rgb) });
    li.style.setProperty('--c', hex);
    li.style.setProperty('--share', String(c.share));
    const chip = el('button', { class: 'swatch__chip', type: 'button', 'aria-label': swatchAccessibleName({ ...c, hex }, i, colors.length), 'aria-describedby': 'copy-hint', onclick: () => handlers.onCopyHex(c, i, li) },
      el('span', { class: 'swatch__hex', text: hex }), el('span', { class: 'swatch__status', 'aria-hidden': 'true', text: 'Copied' }));
    const meta = el('div', { class: 'swatch__meta' },
      el('span', { class: 'swatch__rgb', text: formatRgb(c.rgb) }),
      el('span', { class: 'swatch__share' }, el('span', { text: formatShare(c.share) })),
      el('span', { class: 'swatch__bar', 'aria-hidden': 'true' }));
    const copyRgb = el('button', { class: 'btn btn--plain btn--sm swatch__copy-rgb', type: 'button', 'aria-label': `Copy RGB for color ${i + 1}`, text: 'Copy RGB', onclick: () => handlers.onCopyRgb(c, i) });
    li.append(chip, meta, copyRgb);
    list.append(li);
  });
}

/** Show "Copied" on a swatch for 1.5 s. */
export function flashCopied(li) {
  if (!li) return;
  li.dataset.copied = 'true';
  clearTimeout(li._copiedTimer);
  li._copiedTimer = setTimeout(() => { delete li.dataset.copied; }, TIMEOUTS.copiedLabelMs);
}
