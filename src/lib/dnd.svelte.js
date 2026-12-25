/**
 * In-app drag state. dataTransfer can't be read during dragover, so what's being dragged lives here:
 *   { kind: 'tracks', trackIds, positions (0-based, in the source playlist), playlistId }
 *   { kind: 'tree', items: [{ kind: 'folder' | 'playlist', id }] }
 */
export const drag = $state({ item: null });

export const startDrag = (e, item, label) => {
  drag.item = item;
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setData('application/x-playlister', item.kind);
  if (label) dragImage(e, label);
};

export const endDrag = () => {
  drag.item = null;
};

/** A small "3 tracks" chip instead of the browser's snapshot of the row. */
function dragImage(e, label) {
  const el = document.createElement('div');
  el.className = 'drag-ghost';
  el.textContent = label;
  document.body.append(el);
  e.dataTransfer.setDragImage(el, -12, -10);
  setTimeout(() => el.remove(), 0);
}

const types = (e) => [...(e.dataTransfer?.types ?? [])];
/** Files dragged in from the desktop / file manager. */
export const isFileDrag = (e) => !drag.item && types(e).includes('Files');
/** A link dragged in from another tab (Spotify/YouTube/Bandcamp/SoundCloud). */
export const isLinkDrag = (e) => !drag.item && !types(e).includes('Files') && types(e).includes('text/uri-list');
export const isExternalDrag = (e) => isFileDrag(e) || isLinkDrag(e);
