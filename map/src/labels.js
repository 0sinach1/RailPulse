// labels.js — writes station names next to their dots, hiding any that would overlap.
// The interchange and line ends are placed first, so they stay when space is short; more appear on zooming in.
// Reads: nothing itself; stations.js passes the stations. Writes: nothing.

import { shortName } from './names.js';

const FONT = '600 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const HEIGHT = 16;
const GAP = 11;

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// Possible label boxes around a dot. Blue runs north-south, so beside the dot is clearest;
// Yellow runs east-west, so above or below is. Yellow never uses the left, where a name lands over
// the next station's dot.
function candidateBoxes(station, dot, width) {
  const box = (x, y) => ({ x, y, width, height: HEIGHT });
  const right = box(dot.x + GAP, dot.y - HEIGHT / 2);
  const left = box(dot.x - GAP - width, dot.y - HEIGHT / 2);
  const above = box(dot.x - width / 2, dot.y - GAP - HEIGHT);
  const below = box(dot.x - width / 2, dot.y + GAP);
  return station.line_ids.includes('yellow-line') ? [above, below, right] : [right, left, above, below];
}

export function renderLabels(map, stations) {
  const layer = L.layerGroup().addTo(map);
  const context = document.createElement('canvas').getContext('2d');
  context.font = FONT;

  const isLineEnd = (station) =>
    station.line_ids.some((lineId) => {
      const positions = stations.filter((other) => other.line_ids.includes(lineId)).map((other) => other.sequence[lineId]);
      return [Math.min(...positions), Math.max(...positions)].includes(station.sequence[lineId]);
    });
  const rank = (station) => (station.is_interchange ? 0 : isLineEnd(station) ? 1 : 2);
  const ordered = [...stations].sort((a, b) => rank(a) - rank(b));

  function draw() {
    layer.clearLayers();
    const size = map.getSize();
    const dots = new Map(ordered.map((station) => [station, map.latLngToContainerPoint([station.lat, station.lng])]));
    const taken = [...dots.values()].map((dot) => ({ x: dot.x - 8, y: dot.y - 8, width: 16, height: 16 }));

    ordered.forEach((station) => {
      const dot = dots.get(station);
      const name = shortName(station.name);
      const width = Math.ceil(context.measureText(name).width) + 4;
      const free = candidateBoxes(station, dot, width).filter((box) => !taken.some((other) => overlaps(box, other)));
      const onScreen = free.find((box) => box.x >= 0 && box.x + width <= size.x && box.y >= 0 && box.y + HEIGHT <= size.y);
      const box = onScreen ?? free[0];
      if (!box) return;
      taken.push(box);

      const label = document.createElement('span');
      label.textContent = name;
      L.marker([station.lat, station.lng], {
        icon: L.divIcon({
          className: 'station-label',
          html: label,
          iconSize: [width, HEIGHT],
          iconAnchor: [dot.x - box.x, dot.y - box.y],
        }),
        interactive: false,
        keyboard: false,
      }).addTo(layer);
    });
  }

  draw();
  map.on('zoomend resize', draw);
}
