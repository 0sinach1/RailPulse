// trainAnimation.js — 2D train markers and the fading "ghost train" trail behind them.
// Reads: scheduled trips and route stops via dataService. Writes: nothing.
//
// The position shown is interpolated from SCHEDULED GTFS times, not a live GPS feed —
// no such feed exists (README.md). When Phase 3 produces real rider-reported positions,
// replace positionForTrip()'s time source; the trail rendering below is unchanged by that.

import { getScheduledTrips, getStopsForRoute, getCalendar } from './dataService.js';
import { trailDistanceMeters, trailColor, trailWidth, animationTickMs, scheduleUtcOffsetMinutes } from './config.js';

function toLocal(date) {
  return new Date(date.getTime() + scheduleUtcOffsetMinutes * 60 * 1000);
}

function secondsSinceMidnightLocal(date) {
  return Math.floor(toLocal(date).getTime() / 1000) % 86400;
}

const WEEKDAY_FIELDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// GTFS calendar dates are YYYYMMDD, compared as integers against today's local date.
function localDateNumber(date) {
  const local = toLocal(date);
  return local.getUTCFullYear() * 10000 + (local.getUTCMonth() + 1) * 100 + local.getUTCDate();
}

// service_ids running today. A service with no calendar row is not assumed to run —
// an unknown service is missing data, not an active one.
function serviceIdsActiveOn(calendar, date) {
  const today = localDateNumber(date);
  const weekdayField = WEEKDAY_FIELDS[toLocal(date).getUTCDay()];
  return new Set(
    calendar
      .filter((service) => {
        const start = Number(service.start_date);
        // A blank end_date means none has been announced, so the service is treated as open-ended.
        const end = service.end_date === '' ? Infinity : Number(service.end_date);
        if (Number.isNaN(start) || Number.isNaN(end)) return false;
        return service[weekdayField] === '1' && today >= start && today <= end;
      })
      .map((service) => service.service_id)
  );
}

// GTFS allows hours past 24 for trips running after midnight.
function parseGtfsTime(value) {
  const parts = String(value).split(':');
  if (parts.length !== 3) return null;
  const [hours, minutes, seconds] = parts.map(Number);
  if ([hours, minutes, seconds].some(Number.isNaN)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

// Ordered located stops for a route, with cumulative along-track distance in metres.
function buildRouteGeometry(routeId) {
  return getStopsForRoute(routeId).then((stops) => {
    const located = stops.filter((stop) => stop.lat !== null && stop.lng !== null);
    const latLngs = located.map((stop) => L.latLng(stop.lat, stop.lng));
    const cumulative = [0];
    for (let index = 1; index < latLngs.length; index += 1) {
      cumulative.push(cumulative[index - 1] + latLngs[index - 1].distanceTo(latLngs[index]));
    }
    return {
      stopIds: located.map((stop) => stop.id),
      latLngs,
      cumulative,
      totalMeters: cumulative[cumulative.length - 1] ?? 0,
    };
  });
}

function pointAtDistance(geometry, meters) {
  const { latLngs, cumulative } = geometry;
  if (latLngs.length === 0) return null;
  const clamped = Math.max(0, Math.min(meters, geometry.totalMeters));
  for (let index = 1; index < cumulative.length; index += 1) {
    if (clamped <= cumulative[index]) {
      const segmentLength = cumulative[index] - cumulative[index - 1];
      const fraction = segmentLength === 0 ? 0 : (clamped - cumulative[index - 1]) / segmentLength;
      const from = latLngs[index - 1];
      const to = latLngs[index];
      return L.latLng(from.lat + (to.lat - from.lat) * fraction, from.lng + (to.lng - from.lng) * fraction);
    }
  }
  return latLngs[latLngs.length - 1];
}

// Vertices of the track between two along-track distances, endpoints included. Because
// these are geographic points, the trail keeps the same real-world length at any zoom.
function pathBetweenDistances(geometry, fromMeters, toMeters) {
  const points = [pointAtDistance(geometry, fromMeters)];
  geometry.cumulative.forEach((distance, index) => {
    if (distance > fromMeters && distance < toMeters) points.push(geometry.latLngs[index]);
  });
  points.push(pointAtDistance(geometry, toMeters));
  return points.filter(Boolean);
}

// Along-track position of a trip right now as { meters, direction }, or null when the
// trip is not in progress. direction is +1 when the trip runs toward increasing
// along-track distance and -1 for the return working, so the trail can be drawn behind
// the train either way. A trip only counts as in progress between its first departure
// and its last arrival.
function positionForTrip(trip, geometry, nowSeconds) {
  const stops = trip.stops
    .map((stop) => ({
      ...stop,
      arrivalSeconds: parseGtfsTime(stop.arrival),
      departureSeconds: parseGtfsTime(stop.departure),
      pathIndex: geometry.stopIds.indexOf(stop.stopId),
    }))
    .filter((stop) => stop.pathIndex >= 0 && stop.arrivalSeconds !== null && stop.departureSeconds !== null);

  if (stops.length < 2) return null;
  if (nowSeconds < stops[0].departureSeconds) return null;
  if (nowSeconds > stops[stops.length - 1].arrivalSeconds) return null;

  for (let index = 0; index < stops.length - 1; index += 1) {
    const current = stops[index];
    const next = stops[index + 1];
    const from = geometry.cumulative[current.pathIndex];
    const to = geometry.cumulative[next.pathIndex];
    const direction = to >= from ? 1 : -1;

    if (nowSeconds <= current.departureSeconds) return { meters: from, direction };
    if (nowSeconds < next.arrivalSeconds) {
      const span = next.arrivalSeconds - current.departureSeconds;
      const fraction = span <= 0 ? 0 : (nowSeconds - current.departureSeconds) / span;
      return { meters: from + (to - from) * fraction, direction };
    }
    if (nowSeconds <= next.departureSeconds) return { meters: to, direction };
  }
  return null;
}

const TRAIL_SEGMENTS = 6;

// The trail is laid behind the train relative to its direction of travel.
function drawTrail(layer, geometry, headMeters, direction) {
  const tailMeters = Math.min(Math.max(headMeters - direction * trailDistanceMeters, 0), geometry.totalMeters);
  const step = (headMeters - tailMeters) / TRAIL_SEGMENTS;
  if (step === 0) return;

  // Oldest segment faintest, segment nearest the train strongest.
  for (let index = 0; index < TRAIL_SEGMENTS; index += 1) {
    const edgeA = tailMeters + step * index;
    const edgeB = tailMeters + step * (index + 1);
    const segmentPoints = pathBetweenDistances(geometry, Math.min(edgeA, edgeB), Math.max(edgeA, edgeB));
    if (segmentPoints.length < 2) continue;
    L.polyline(segmentPoints, {
      color: trailColor,
      weight: trailWidth,
      opacity: 0.15 + (0.75 * (index + 1)) / TRAIL_SEGMENTS,
      lineCap: 'round',
    }).addTo(layer);
  }
}

// Starts the animation loop. Returns { layer, subscribe, stop, hasScheduleData }.
// With no GTFS data (Phase 2 not run yet) nothing is drawn and hasScheduleData is false —
// no train position is invented to fill the gap.
export function startTrainAnimation(map) {
  const layer = L.layerGroup().addTo(map);
  const subscribers = [];
  let markersHidden = false;
  let timer = null;

  return Promise.all([getScheduledTrips(), getCalendar()]).then(([allTrips, calendar]) => {
    const activeServiceIds = serviceIdsActiveOn(calendar, new Date());
    const trips = allTrips.filter((trip) => activeServiceIds.has(trip.serviceId));
    const routeIds = [...new Set(trips.map((trip) => trip.routeId))];

    return Promise.all(routeIds.map((routeId) => buildRouteGeometry(routeId))).then((geometries) => {
      const geometryByRoute = new Map(routeIds.map((routeId, index) => [routeId, geometries[index]]));

      // notify=false is used when only marker visibility changed, so redrawing cannot
      // publish another position update back to subscribers.
      function tick(notify = true) {
        layer.clearLayers();
        const nowSeconds = secondsSinceMidnightLocal(new Date());
        const positions = [];

        trips.forEach((trip) => {
          const geometry = geometryByRoute.get(trip.routeId);
          if (!geometry || geometry.latLngs.length < 2) return;

          const position = positionForTrip(trip, geometry, nowSeconds);
          // Trip finished or not started: nothing is drawn, so no trail is left behind.
          if (position === null) return;

          const headPoint = pointAtDistance(geometry, position.meters);
          if (!headPoint) return;

          drawTrail(layer, geometry, position.meters, position.direction);
          if (!markersHidden) {
            L.circleMarker(headPoint, {
              radius: 6,
              color: '#000',
              weight: 2,
              fillColor: trailColor,
              fillOpacity: 1,
            }).addTo(layer);
          }
          positions.push({ tripId: trip.tripId, routeId: trip.routeId, latLng: headPoint });
        });

        if (notify) subscribers.forEach((subscriber) => subscriber(positions));
      }

      tick();
      timer = window.setInterval(tick, animationTickMs);

      return {
        layer,
        hasScheduleData: allTrips.length > 0,
        hasServiceToday: trips.length > 0,
        subscribe(callback) {
          subscribers.push(callback);
        },
        // Used by the 3D layer, which draws its own train past the zoom threshold.
        setMarkersHidden(hidden) {
          if (markersHidden === hidden) return;
          markersHidden = hidden;
          tick(false);
        },
        stop() {
          if (timer !== null) window.clearInterval(timer);
          layer.clearLayers();
        },
      };
    });
  });
}
