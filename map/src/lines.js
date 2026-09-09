// lines.js — draws one polyline per route, connecting that route's stations in stop order.
// Reads: route and stop data via dataService. Writes: nothing.

import { getRoutes, getStopsForRoute } from './dataService.js';

// Returns [{ routeId, color, latLngs, polyline }]. Stations with an unresolved
// coordinate are skipped rather than drawn at a guessed position.
export function renderLines(map) {
  return getRoutes().then((routes) =>
    Promise.all(
      routes.map((route) =>
        getStopsForRoute(route.id).then((stops) => {
          const latLngs = stops
            .filter((stop) => stop.lat !== null && stop.lng !== null)
            .map((stop) => [stop.lat, stop.lng]);

          if (latLngs.length < 2) return { routeId: route.id, color: route.color, latLngs, polyline: null };

          // Non-interactive so a line drawn over a station marker cannot swallow the
          // tap that should open that station's popup.
          const polyline = L.polyline(latLngs, {
            color: `#${route.color}`,
            weight: 5,
            opacity: 0.9,
            interactive: false,
          }).addTo(map);

          return { routeId: route.id, color: route.color, latLngs, polyline };
        })
      )
    )
  );
}
