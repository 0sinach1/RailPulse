// map.js — Leaflet map init, tile layer and initial view only. Owns no markers, no lines.
// Reads: default view via dataService. Writes: nothing.

import { getMapDefaultView } from './dataService.js';

export function createMap(elementId) {
  return getMapDefaultView().then((view) => {
    const map = L.map(elementId, { zoomControl: true }).setView([view.lat, view.lng], 11);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    // The notice bar appears after load and shrinks the map. Leaflet only notices window
    // resizes, and a stale size puts the 3D train beside its track.
    new ResizeObserver(() => map.invalidateSize()).observe(map.getContainer());

    return map;
  });
}

// Fits the view to everything drawn, so the whole network is visible on first load.
export function fitToBounds(map, latLngs) {
  if (latLngs.length === 0) return;
  map.fitBounds(L.latLngBounds(latLngs), { padding: [30, 30] });
}
