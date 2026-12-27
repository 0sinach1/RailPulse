// stations.js — places a marker per located station and builds its popup content.
// Reads: station and schedule data via dataService. Writes: nothing. Never touches the tile layer.

import { getStations, getRoutes, getScheduledTrips, getCalendar } from './dataService.js';
import { reportingEnabled } from './config.js';
import { renderLabels } from './labels.js';
import { shortName } from './names.js';
import { nextDepartures } from './schedule.js';
import { reportButtonHtml, bindReportButton } from './reportWidget.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

// Readable names for the connects_to ids in stations.json. An unlisted id is shown as is.
const CONNECTION_NAMES = { 'abuja-kaduna-nrc-line': 'Abuja–Kaduna line (NRC)' };

// Next scheduled trains, worked out each time a popup opens. Empty when no schedule is published.
function nextTrainsHtml(station, routesById, trips, calendar) {
  if (trips.length === 0) return '';
  const next = nextDepartures(trips, calendar, station.id, new Date());
  if (!next) return '<div class="popup-trains"><h4>No trains scheduled in the next week</h4></div>';
  const rows = next.directions.map((direction) => {
    const color = routesById.get(direction.routeId)?.color ?? '999999';
    return `<div class="popup-train">
      <span class="popup-train-line" style="background:#${escapeHtml(color)}"></span>
      <span class="popup-train-to">${escapeHtml(shortName(direction.headsign))}</span>
      <span class="popup-train-times">${direction.times.map(escapeHtml).join(' · ')}</span>
    </div>`;
  });
  return `<div class="popup-trains">
    <h4>Next trains ${escapeHtml(next.day)}</h4>
    ${rows.join('')}
    <p>Timetable only, not live. Times may change.</p>
  </div>`;
}

function popupHtml(station, routesById, trips, calendar) {
  const lineNames = station.line_ids.map((id) => routesById.get(id)?.name ?? id).join(', ');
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
    ${nextTrainsHtml(station, routesById, trips, calendar)}
    ${rows.join('')}
    ${reportingEnabled ? reportButtonHtml(station.id) : ''}
  </div>`;
}

// Returns [{ station, marker }] for every station with a real coordinate.
export function renderStations(map) {
  return Promise.all([getStations(), getRoutes(), getScheduledTrips(), getCalendar()]).then(([stations, routes, trips, calendar]) => {
    const routesById = new Map(routes.map((route) => [route.id, route]));
    const located = stations.filter((station) => station.lat !== null && station.lng !== null);
    renderLabels(map, located);

    return located.map((station) => {
      const marker = L.circleMarker([station.lat, station.lng], {
        radius: station.is_interchange ? 9 : 7,
        color: '#111',
        weight: 2,
        fillColor: station.is_interchange ? '#ffffff' : '#f3f3f3',
        fillOpacity: 1,
      }).addTo(map);

      marker.bringToFront();
      // Top padding keeps the popup's heading clear of the zoom buttons and legend.
      marker.bindPopup(() => popupHtml(station, routesById, trips, calendar), { autoPanPaddingTopLeft: [10, 88] });
      marker.on('popupopen', (event) => bindReportButton(event.popup.getElement(), station.id));
      return { station, marker };
    });
  });
}
