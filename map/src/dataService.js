// dataService.js — the single data access module for the map (Repository pattern, ARCHITECTURE.md §1).
// Reads: data/stations.json, data/track.json, and data/gtfs/*.txt when those files exist (Phase 2 output).
// Writes: nothing. No other map module may fetch a data file directly.

const DATA_BASE = new URL('../../data/', import.meta.url);

let stationsFilePromise = null;
let gtfsPromise = null;
let trackPromise = null;

function fetchJson(relativePath) {
  return fetch(new URL(relativePath, DATA_BASE)).then((response) => {
    if (!response.ok) throw new Error(`${relativePath}: HTTP ${response.status}`);
    return response.json();
  });
}

// Returns the file's text, or null when the file is absent. Missing data is a normal
// state in this project (Phase 2 output may not exist yet), not an error.
function fetchOptionalText(relativePath) {
  return fetch(new URL(relativePath, DATA_BASE))
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
}

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length === 0) return [];
  const header = lines[0].split(',').map((field) => field.trim());
  return lines.slice(1).map((line) => {
    const values = line.split(',');
    const record = {};
    header.forEach((field, index) => {
      record[field] = (values[index] ?? '').trim();
    });
    return record;
  });
}

function loadStationsFile() {
  if (!stationsFilePromise) stationsFilePromise = fetchJson('stations.json');
  return stationsFilePromise;
}

// Track geometry is optional: without it lines fall back to straight segments between stations.
function loadTrack() {
  if (!trackPromise) trackPromise = fetchJson('track.json').catch(() => ({ lines: [] }));
  return trackPromise;
}

// GTFS is optional: until Phase 2 has run, every table here is an empty array.
function loadGtfs() {
  if (!gtfsPromise) {
    gtfsPromise = Promise.all([
      fetchOptionalText('gtfs/routes.txt'),
      fetchOptionalText('gtfs/trips.txt'),
      fetchOptionalText('gtfs/stop_times.txt'),
      fetchOptionalText('gtfs/calendar.txt'),
    ]).then(([routes, trips, stopTimes, calendar]) => ({
      routes: routes ? parseCsv(routes) : [],
      trips: trips ? parseCsv(trips) : [],
      stopTimes: stopTimes ? parseCsv(stopTimes) : [],
      calendar: calendar ? parseCsv(calendar) : [],
    }));
  }
  return gtfsPromise;
}

export function getStations() {
  return loadStationsFile().then((file) => file.stations);
}

// Route metadata. GTFS routes.txt wins once Phase 2 has produced it; the seed file is
// the fallback so the map works before any schedule data exists.
export function getRoutes() {
  return Promise.all([loadStationsFile(), loadGtfs()]).then(([file, gtfs]) => {
    if (gtfs.routes.length > 0) {
      return gtfs.routes.map((route) => ({
        id: route.route_id,
        name: route.route_long_name || route.route_short_name,
        color: route.route_color,
      }));
    }
    return file.lines.map((line) => ({ id: line.id, name: line.name, color: line.color }));
  });
}

// Stations on a route, ordered by that route's stop sequence. Stations without a
// resolved coordinate are included — callers decide how to degrade (see getUnlocatedStations).
export function getStopsForRoute(routeId) {
  return getStations().then((stations) =>
    stations
      .filter((station) => station.line_ids.includes(routeId))
      .sort((a, b) => a.sequence[routeId] - b.sequence[routeId])
  );
}

// The path a route follows, in outbound order: { points: [[lat, lng], ...], stopIndexes: { stationId: index } }.
// stopIndexes says which point is each station. Stations without a coordinate are absent.
export function getRoutePath(routeId) {
  return Promise.all([loadTrack(), getStopsForRoute(routeId)]).then(([track, stops]) => {
    const line = track.lines.find((entry) => entry.id === routeId);
    if (line) return { points: line.points, stopIndexes: line.stop_indexes };
    const located = stops.filter((stop) => stop.lat !== null && stop.lng !== null);
    return {
      points: located.map((stop) => [stop.lat, stop.lng]),
      stopIndexes: Object.fromEntries(located.map((stop, index) => [stop.id, index])),
    };
  });
}

export function getStationById(stationId) {
  return getStations().then((stations) => stations.find((station) => station.id === stationId) ?? null);
}

// Stations that have no real coordinate. Per PHASE1_MAP.md these are omitted from the
// map and surfaced as a count in the UI, never drawn at a placeholder position.
export function getUnlocatedStations() {
  return getStations().then((stations) =>
    stations.filter((station) => station.lat === null || station.lng === null)
  );
}

export function getMapDefaultView() {
  return loadStationsFile().then((file) => file.map_default_view);
}

// Scheduled trips, shaped for the animation layer: one entry per trip with its ordered
// stop times. Empty until Phase 2 generates GTFS — the map has no other source of train
// positions, and none is invented here.
export function getScheduledTrips() {
  return loadGtfs().then((gtfs) => {
    if (gtfs.trips.length === 0 || gtfs.stopTimes.length === 0) return [];
    const timesByTrip = new Map();
    gtfs.stopTimes.forEach((stopTime) => {
      const stops = timesByTrip.get(stopTime.trip_id) ?? [];
      stops.push({
        stopId: stopTime.stop_id,
        sequence: Number(stopTime.stop_sequence),
        arrival: stopTime.arrival_time,
        departure: stopTime.departure_time,
      });
      timesByTrip.set(stopTime.trip_id, stops);
    });
    return gtfs.trips.map((trip) => ({
      tripId: trip.trip_id,
      routeId: trip.route_id,
      serviceId: trip.service_id,
      headsign: trip.trip_headsign,
      stops: (timesByTrip.get(trip.trip_id) ?? []).sort((a, b) => a.sequence - b.sequence),
    }));
  });
}

export function getCalendar() {
  return loadGtfs().then((gtfs) => gtfs.calendar);
}
