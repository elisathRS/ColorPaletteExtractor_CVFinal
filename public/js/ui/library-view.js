// Library grid. Pure rendering from state.library; user actions go out through `handlers`.
import { $, el, clear, icon } from './dom.js';
import { COPY, formatDate } from './copy.js';
import { renderStrip } from './swatches.js';

/** handlers: { open(id), fav(id), rename(id), del(id), more(), filter(bool) } */
export function renderLibrary(lib, handlers) {
  const grid = $('library-grid'), empty = $('library-empty'), loading = $('library-loading'), more = $('btn-library-more');
  const controls = $('library-controls');
  const filterBtn = $('filter-favorites');
  loading.hidden = lib.status !== 'loading';
  const ready = lib.status === 'ready';
  const isEmpty = ready && lib.total === 0 && !lib.favoritesOnly;
  empty.hidden = !isEmpty;
  controls.hidden = !ready && lib.status !== 'loading';
  filterBtn.setAttribute('aria-pressed', String(lib.favoritesOnly));
  $('library-count').textContent = ready ? COPY.libraryCount(lib.total) : '';
  $('library-filter-empty').hidden = !(ready && lib.favoritesOnly && lib.total === 0);
  const exportBtn = $('btn-export');
  exportBtn.setAttribute('aria-disabled', String(isEmpty || lib.busy === 'export'));
  $('export-hint').textContent = isEmpty ? COPY.exportEmpty : '';
  exportBtn.textContent = lib.busy === 'export' ? COPY.exporting : 'Export';
  $('btn-import').textContent = lib.busy === 'import' ? COPY.importing : 'Import';
  $('btn-import').setAttribute('aria-disabled', String(lib.busy === 'import'));
  more.hidden = !(ready && lib.items.length < lib.total);

  clear(grid);
  if (!ready) return;
  for (const it of lib.items) grid.append(tile(it, handlers));
}

function tile({ palette: p, thumbUrl }, h) {
  const n = p.colors.length, name = p.name, date = formatDate(p.createdAt);
  const thumb = thumbUrl
    ? el('img', { class: 'library-tile__thumb', alt: '', src: thumbUrl, loading: 'lazy' })
    : el('div', { class: 'library-tile__thumb--empty', 'aria-hidden': 'true' });
  const fav = el('button', { type: 'button', class: 'btn btn--icon btn--plain library-tile__fav', 'data-act': 'fav', 'aria-pressed': String(p.favorite === 1),
    'aria-label': `Favorite “${name}”`, onclick: () => h.fav(p.id) }, icon('heart'));
  const ren = el('button', { type: 'button', class: 'btn btn--icon btn--plain library-tile__rename', 'data-act': 'rename', 'aria-label': `Rename “${name}”`, onclick: () => h.rename(p.id) }, icon('pencil'));
  const del = el('button', { type: 'button', class: 'btn btn--icon btn--destructive library-tile__delete', 'data-act': 'delete', 'aria-label': `Delete “${name}”`, onclick: () => h.del(p.id) }, icon('trash'));
  return el('li', { class: 'library-tile', 'data-id': p.id },
    el('button', { type: 'button', class: 'library-tile__open', 'data-act': 'open', 'aria-label': `${name}, ${n} color${n === 1 ? '' : 's'}, saved ${date}`, onclick: () => h.open(p.id) }, thumb),
    renderStrip(p.colors, { cls: 'library-tile__strip' }),
    el('div', { class: 'library-tile__body' }, el('span', { class: 'library-tile__name', text: name }), el('span', { class: 'library-tile__date', text: date })),
    el('div', { class: 'library-tile__actions' }, fav, ren, del));
}

/** Focus a tile button: part = open | fav | rename | delete. Falls back to the first tile, then `fallback`. */
export function focusTile(id, part = 'open', fallback = null) {
  const li = [...document.querySelectorAll('#library-grid .library-tile')].find((x) => x.dataset.id === id);
  const target = li && li.querySelector(`[data-act="${part}"]`);
  if (target) { target.focus(); return true; }
  if (fallback) fallback.focus();
  return false;
}
