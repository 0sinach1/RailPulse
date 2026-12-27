// stations.js — places a marker per located station and builds its popup content.
// Reads: station data via dataService. Writes: nothing. Never touches the tile layer.

import { getStations, getRoutes } from './dataService.js';
import { reportButtonHtml, bindReportButton } from './reportWidget.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

// Readable names for the connects_to ids in stations.json. An unlisted id is shown as is.
const CONNECTION_NAMES = { 'abuja-kaduna-nrc-line': 'Abuja–Kaduna line (NRC)' };

function popupHtml(station, routeNamesById) {
  const lineNames = station.line_ids.map((id) => routeNamesById.get(id) ?? id).join(', ');
  const rows = [
    `<div class="popup-line"><span>Line${station.line_ids.length > 1 ? 's' : ''}</span> ${escapeHtml(lineNames)}</div>`,
    `<div class="popup-line"><span>Interchange</span> ${station.is_interchange ? 'Yes' : 'No'}</div>`,
  ];
  if (station.is_interchange && Array.isArray(station.connects_to) && station.connects_to.length > 0) {
    rows.push(`<div class="popup-line"><span>Connects to</span> ${escapeHtml(station.connects_to.map((id) => CONNECTION_NAMES[id] ?? id).join(', '))}</div>`);
  }
  // Unknown values are shown as unknown rather than filled in with a placeholder.
  rows.push(`<div class="popup-line"><span>Fare zone</span> ${station.fare_zone === null ? 'Not known yet' : escapeHtml(station.fare_zone)}</div>`);
  if (station.notes) rows.push(`<div class="popup-notes">${escapeHtml(station.notes)}</div>`);

  return `<div class="popup">
    <h3>${escapeHtml(station.name)}</h3>
    ${rows.join('')}
    ${reportButtonHtml(station.id)}
  </div>`;
}

// Returns [{ station, marker }] for every station with a real coordinate.
export function renderStations(map) {
  return Promise.all([getStations(), getRoutes()]).then(([stations, routes]) => {
    const routeNamesById = new Map(routes.map((route) => [route.id, route.name]));

    return stations
      .filter((station) => station.lat !== null && station.lng !== null)
      .map((station) => {
        const marker = L.circleMarker([station.lat, station.lng], {
          radius: station.is_interchange ? 9 : 7,
          color: '#111',
          weight: 2,
          fillColor: station.is_interchange ? '#ffffff' : '#f3f3f3',
          fillOpacity: 1,
        }).addTo(map);

        marker.bringToFront();
        marker.bindPopup(popupHtml(station, routeNamesById));
        marker.on('popupopen', (event) => bindReportButton(event.popup.getElement(), station.id));
        return { station, marker };
      });
  });
}
