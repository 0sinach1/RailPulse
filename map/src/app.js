// app.js — entry point. Wires the map, line, station, animation and 3D modules together
// and renders the data-status notices. Holds no rendering logic of its own.
// Reads: unlocated-station info via dataService. Writes: nothing.

import { createMap, fitToBounds } from './map.js';
import { renderLines } from './lines.js';
import { renderStations } from './stations.js';
import { startTrainAnimation } from './trainAnimation.js';
import { createTrain3DLayer } from './train3DLayer.js';
import { renderLegend } from './legend.js';
import { getUnlocatedStations } from './dataService.js';

function showNotice(text) {
  const notices = document.getElementById('notices');
  const item = document.createElement('p');
  item.className = 'notice';
  item.textContent = text;
  notices.appendChild(item);
}

createMap('map')
  .then((map) =>
    Promise.all([renderLines(map), renderStations(map), getUnlocatedStations(), renderLegend(map)]).then(([lines, stations, unlocated]) => {
      fitToBounds(map, lines.flatMap((line) => line.latLngs));

      if (unlocated.length > 0) {
        showNotice(`${unlocated.length} station${unlocated.length === 1 ? '' : 's'} pending location data — not shown on the map.`);
      }

      return startTrainAnimation(map).then((animation) => {
        if (!animation.hasScheduleData) {
          showNotice('No schedule data published yet, so no train is shown. Train positions come from this project\u2019s own GTFS schedule (Phase 2), not a live feed.');
        } else if (!animation.hasServiceToday) {
          showNotice('No service is scheduled for today in the published schedule, so no train is shown.');
        } else {
          showNotice('Train positions are interpolated from scheduled times — not live tracking. We have not found any official live feed for this network.');
        }
        createTrain3DLayer(map, animation);
        return { map, stations, animation };
      });
    })
  )
  .catch((error) => {
    showNotice(`Could not load map data: ${error.message}`);
  });
