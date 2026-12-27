// laneOffset.js — draws the Blue Line beside the Yellow Line where their tracks nearly overlap.
// Only moves points that would be hidden, by a few screen pixels; elsewhere the real position is kept.
// Reads: route paths via dataService. Writes: nothing.

import { getRoutePath } from './dataService.js';
import { train3DZoomThreshold } from './config.js';

// Route to move, and the route it moves away from. Blue sits on the right of outbound Yellow,
// the side it leaves on after the shared stretch.
const REFERENCE_ROUTE = { 'blue-line': 'yellow-line' };
const LANE_PIXELS = 6;
const SAMPLE_PIXELS = 4;

function nearestOnPath(point, path) {
  let best = null;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const step = path[index].subtract(from);
    const lengthSquared = step.x * step.x + step.y * step.y;
    if (lengthSquared === 0) continue;
    const along = ((point.x - from.x) * step.x + (point.y - from.y) * step.y) / lengthSquared;
    const t = Math.max(0, Math.min(1, along));
    const on = L.point(from.x + step.x * t, from.y + step.y * t);
    const distance = on.distanceTo(point);
    if (!best || distance < best.distance) {
      const length = Math.sqrt(lengthSquared);
      best = { on, distance, right: L.point(-step.y / length, step.x / length) };
    }
  }
  return best;
}

// Resolves to a function that turns a route's real [lat, lng] points into the ones to draw at the
// current zoom. Close up the two tracks are visibly apart, so nothing is moved.
export function createLaneShift(map, routeId) {
  const referenceId = REFERENCE_ROUTE[routeId];
  if (!referenceId) return Promise.resolve((points) => points);

  return getRoutePath(referenceId).then(({ points: referencePoints }) => {
    let referenceZoom = null;
    let reference = [];

    return (points) => {
      const zoom = map.getZoom();
      if (zoom >= train3DZoomThreshold || referencePoints.length < 2) return points;
      if (zoom !== referenceZoom) {
        reference = referencePoints.map((point) => map.project(point, zoom));
        referenceZoom = zoom;
      }

      const pixels = points.map((point) => map.project(point, zoom));
      const samples = pixels.slice(0, 1);
      for (let index = 1; index < pixels.length; index += 1) {
        const step = pixels[index].subtract(pixels[index - 1]);
        const count = Math.max(1, Math.ceil(Math.hypot(step.x, step.y) / SAMPLE_PIXELS));
        for (let part = 1; part <= count; part += 1) {
          samples.push(pixels[index - 1].add(step.multiplyBy(part / count)));
        }
      }
      return samples.map((sample) => {
        const near = nearestOnPath(sample, reference);
        const drawn = near.distance < LANE_PIXELS ? near.on.add(near.right.multiplyBy(LANE_PIXELS)) : sample;
        return map.unproject(drawn, zoom);
      });
    };
  });
}
