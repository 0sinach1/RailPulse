// network.js — stations and travel directions as the bot offers them.
// Reads: data/stations.json, bundled when the bot is deployed. Writes: nothing.

import network from '../../data/stations.json' with { type: 'json' };

const NEAR_STATION_KM = 3;

export const stations = network.stations;
const stationsById = new Map(stations.map((station) => [station.id, station]));
const linesById = new Map(network.lines.map((line) => [line.id, line]));

export function getStation(id) {
  return stationsById.get(id);
}

// "Airport (Nnamdi Azikiwe International)" becomes "Airport".
export function stationName(id) {
  return stationsById.get(id).name.replace(/\s*\(.*\)$/, '');
}

export function lineName(id) {
  return linesById.get(id).name;
}

// Every direction a train can pass a station in: [{ code, routeId, direction, label }].
// `code` is short because Telegram allows only 64 bytes per button.
export function directionsAt(stationId) {
  return getStation(stationId).line_ids.flatMap((routeId) => {
    const line = linesById.get(routeId);
    return [['outbound', line.terminus_a, line.terminus_b], ['inbound', line.terminus_b, line.terminus_a]].map(([direction, from, to]) => ({
      code: `${routeId[0]}${direction[0]}`,
      routeId,
      direction,
      label: to === stationId ? `From ${stationName(from)}` : `To ${stationName(to)}`,
    }));
  });
}

// The direction from one station towards another, or null if no single line joins them.
export function directionBetween(fromId, toId) {
  const [from, to] = [getStation(fromId), getStation(toId)];
  const routeId = from.line_ids.find((id) => to.line_ids.includes(id));
  if (!routeId || fromId === toId) return null;
  const direction = from.sequence[routeId] < to.sequence[routeId] ? 'outbound' : 'inbound';
  return directionsAt(fromId).find((option) => option.routeId === routeId && option.direction === direction);
}

export function nearestStation(lat, lng) {
  const radians = Math.PI / 180;
  let best = null;
  stations.filter((station) => station.lat !== null && station.lng !== null).forEach((station) => {
    const x = (station.lng - lng) * radians * Math.cos(lat * radians);
    const y = (station.lat - lat) * radians;
    const km = Math.hypot(x, y) * 6371;
    if (km <= NEAR_STATION_KM && (!best || km < best.km)) best = { id: station.id, km };
  });
  return best?.id ?? null;
}
