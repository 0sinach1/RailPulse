// schedule.js — works out which scheduled trips run on a date and when a station's next trains leave.
// Reads: nothing itself; callers pass trips and calendar rows from dataService. Writes: nothing.

import { scheduleUtcOffsetMinutes } from './config.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 24 * 60 * 60 * 1000;

function toLocal(date) {
  return new Date(date.getTime() + scheduleUtcOffsetMinutes * 60 * 1000);
}

export function secondsSinceMidnightLocal(date) {
  return Math.floor(toLocal(date).getTime() / 1000) % 86400;
}

// GTFS calendar dates are YYYYMMDD, compared as integers against today's local date.
function localDateNumber(date) {
  const local = toLocal(date);
  return local.getUTCFullYear() * 10000 + (local.getUTCMonth() + 1) * 100 + local.getUTCDate();
}

// service_ids running on a date. A service with no calendar row is not assumed to run —
// an unknown service is missing data, not an active one.
export function serviceIdsActiveOn(calendar, date) {
  const today = localDateNumber(date);
  const weekdayField = WEEKDAYS[toLocal(date).getUTCDay()].toLowerCase();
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
export function parseGtfsTime(value) {
  const parts = String(value).split(':');
  if (parts.length !== 3) return null;
  const [hours, minutes, seconds] = parts.map(Number);
  if ([hours, minutes, seconds].some(Number.isNaN)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

// The next departures from a station on the first day, today or within a week, that still has any:
// { day: 'today' | 'tomorrow' | weekday name, directions: [{ routeId, headsign, times: ['08:27'] }] },
// or null. Trips ending at the station, and stops with no published time, are left out.
export function nextDepartures(trips, calendar, stationId, now, perDirection = 2) {
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const date = new Date(now.getTime() + ahead * DAY_MS);
    const services = serviceIdsActiveOn(calendar, date);
    const earliest = ahead === 0 ? secondsSinceMidnightLocal(now) : 0;
    const directions = new Map();

    trips
      .filter((trip) => services.has(trip.serviceId))
      .forEach((trip) => {
        const stop = trip.stops.slice(0, -1).find((candidate) => candidate.stopId === stationId);
        const seconds = stop ? parseGtfsTime(stop.departure) : null;
        if (seconds === null || seconds < earliest) return;
        const key = `${trip.routeId}|${trip.headsign}`;
        const entry = directions.get(key) ?? { routeId: trip.routeId, headsign: trip.headsign, times: [] };
        entry.times.push(stop.departure);
        directions.set(key, entry);
      });

    if (directions.size > 0) {
      return {
        day: ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : WEEKDAYS[toLocal(date).getUTCDay()],
        directions: [...directions.values()].map((entry) => ({
          ...entry,
          times: entry.times.sort().slice(0, perDirection).map((time) => time.slice(0, 5)),
        })),
      };
    }
  }
  return null;
}
