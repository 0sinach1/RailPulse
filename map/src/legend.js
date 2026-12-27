// legend.js — small key explaining the line colours and the pink trains.
// Reads: route names and colours via dataService. Writes: nothing.

import { getRoutes } from './dataService.js';
import { trailColor } from './config.js';

export function renderLegend(map) {
  return getRoutes().then((routes) => {
    const legend = L.control({ position: 'topright' });
    legend.onAdd = () => {
      const element = L.DomUtil.create('div', 'legend');
      const addRow = (swatchClass, color, text) => {
        const row = L.DomUtil.create('div', 'legend-row', element);
        L.DomUtil.create('span', swatchClass, row).style.background = color;
        row.append(text);
      };
      routes.forEach((route) => addRow('legend-line', `#${route.color}`, route.name));
      addRow('legend-train', trailColor, 'Train, by timetable');
      return element;
    };
    legend.addTo(map);
  });
}
