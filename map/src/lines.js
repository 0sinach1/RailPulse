// lines.js — draws one polyline per route, following the real track through its stations.
// Reads: route and track data via dataService. Writes: nothing.

import { getRoutes, getRoutePath } from './dataService.js';
import { createLaneShift } from './laneOffset.js';

// Returns [{ routeId, color, latLngs, polyline }]. latLngs are the real track positions.
export function renderLines(map) {
  return getRoutes().then((routes) =>
    Promise.all(
      routes.map((route) =>
        Promise.all([getRoutePath(route.id), createLaneShift(map, route.id)]).then(([{ points: latLngs }, laneShift]) => {
          if (latLngs.length < 2) return { routeId: route.id, color: route.color, latLngs, polyline: null };

          // Non-interactive so a line drawn over a station marker cannot swallow the
          // tap that should open that station's popup.
          const polyline = L.polyline(laneShift(latLngs), {
            color: `#${route.color}`,
            weight: 5,
            opacity: 0.9,
            interactive: false,
          }).addTo(map);
          // Lines and stations load in parallel; keep lines underneath whichever finishes first.
          polyline.bringToBack();
          map.on('zoomend', () => polyline.setLatLngs(laneShift(latLngs)));

          return { routeId: route.id, color: route.color, latLngs, polyline };
        })
      )
    )
  );
}
