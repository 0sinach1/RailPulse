// train3DLayer.js — WebGL (three.js) overlay drawing a 3D train on top of the Leaflet map
// once the user zooms in past the threshold in config.js. Kept separate from
// trainAnimation.js (the 2D trail) so either can be worked on independently.
// Reads: train positions from trainAnimation's subscribe(). Writes: nothing.
//
// three.js is loaded lazily on first zoom-in, so a zoomed-out map on a metered phone
// connection never pays for it.

import { train3DZoomThreshold } from './config.js';
import { buildLocomotive, buildCoach, LOCO_LENGTH, COACH_LENGTH, COUPLING_GAP } from './trainModel.js';

const THREE_MODULE_URL = 'https://unpkg.com/three@0.160.1/build/three.module.min.js';

const COACHES_PER_TRAIN = 2;
// Lean of the view: a point this many pixels up is drawn LEAN times as far north, which shows the
// train's side and face as well as its roof while keeping its wheels exactly on the mapped track.
const LEAN = 0.85;
const CAMERA_HEIGHT = 200;

let threePromise = null;

function loadThree() {
  if (!threePromise) threePromise = import(THREE_MODULE_URL);
  return threePromise;
}

// The vehicles of one train, front to back, each with its distance behind the train's nose.
function buildTrain(THREE) {
  const vehicles = [{ mesh: buildLocomotive(THREE), length: LOCO_LENGTH }];
  const coach = buildCoach(THREE);
  for (let index = 0; index < COACHES_PER_TRAIN; index += 1) {
    vehicles.push({ mesh: coach.clone(), length: COACH_LENGTH });
  }
  let nose = 0;
  vehicles.forEach((vehicle) => {
    vehicle.nose = nose;
    nose += vehicle.length + COUPLING_GAP;
  });
  return vehicles;
}

export function createTrain3DLayer(map, animation) {
  const container = map.getContainer();
  const canvas = document.createElement('canvas');
  canvas.className = 'train-3d-canvas';
  container.appendChild(canvas);

  let scene = null;
  let renderer = null;
  let camera = null;
  let three = null;
  let loading = false;
  // Terminal: set once WebGL or the module load fails, so render() stops retrying.
  let unavailable = false;
  let positions = [];
  const trainsByTrip = new Map();

  function isActive() {
    return map.getZoom() >= train3DZoomThreshold;
  }

  function resize() {
    if (!renderer || !camera) return;
    const { x: width, y: height } = map.getSize();
    renderer.setSize(width, height, false);
    // Screen y grows downward, so the scene uses y = -screenY and stays right-handed.
    camera.left = 0;
    camera.right = width;
    camera.top = 0;
    camera.bottom = -height;
    camera.updateProjectionMatrix();
    const lean = new three.Matrix4().set(1, 0, 0, 0, 0, 1, LEAN, LEAN * CAMERA_HEIGHT, 0, 0, 1, 0, 0, 0, 0, 1);
    camera.projectionMatrix.multiply(lean);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  function ensureScene() {
    if (scene || loading) return Promise.resolve();
    loading = true;
    return loadThree()
      .then((THREE) => {
        three = THREE;
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        camera = new THREE.OrthographicCamera(0, 1, 0, -1, 1, CAMERA_HEIGHT + 10);
        camera.position.z = CAMERA_HEIGHT;
        resize();

        scene = new THREE.Scene();
        scene.add(new THREE.AmbientLight(0xffffff, 1.9));
        const light = new THREE.DirectionalLight(0xffffff, 1.7);
        light.position.set(-0.3, -0.8, 1);
        scene.add(light);
      })
      .catch(() => {
        // WebGL unavailable or CDN unreachable: the 2D markers stay, nothing else breaks.
        unavailable = true;
        canvas.remove();
      })
      .finally(() => {
        loading = false;
      });
  }

  // Sets each vehicle on the track by its two ends, so the train bends through curves.
  function placeTrain(vehicles, position) {
    const center = map.getCenter();
    const metersPerPixel = map.distance(center, map.unproject(map.project(center).add([100, 0]))) / 100;
    const screenPoint = (pixelsBehind) => map.latLngToContainerPoint(position.pointBehind(pixelsBehind * metersPerPixel));
    vehicles.forEach(({ mesh, length, nose }) => {
      const front = screenPoint(nose);
      const back = screenPoint(nose + length);
      mesh.position.set((front.x + back.x) / 2, -(front.y + back.y) / 2, 0);
      mesh.rotation.z = Math.atan2(back.y - front.y, front.x - back.x);
    });
  }

  // One train per active trip, so none vanishes when the 2D markers are hidden.
  function syncTrains() {
    const activeTripIds = new Set(positions.map((position) => position.tripId));
    trainsByTrip.forEach((vehicles, tripId) => {
      if (activeTripIds.has(tripId)) return;
      vehicles.forEach(({ mesh }) => scene.remove(mesh));
      trainsByTrip.delete(tripId);
    });

    positions.forEach((position) => {
      let vehicles = trainsByTrip.get(position.tripId);
      if (!vehicles) {
        vehicles = buildTrain(three);
        vehicles.forEach(({ mesh }) => scene.add(mesh));
        trainsByTrip.set(position.tripId, vehicles);
      }
      placeTrain(vehicles, position);
    });
  }

  function render() {
    if (unavailable) {
      animation.setMarkersHidden(false);
      return;
    }

    const active = isActive();
    if (!active) {
      canvas.style.display = 'none';
      animation.setMarkersHidden(false);
      return;
    }

    if (!scene) {
      animation.setMarkersHidden(false);
      if (!loading) {
        ensureScene().then(() => {
          if (!unavailable) render();
        });
      }
      return;
    }

    canvas.style.display = 'block';
    animation.setMarkersHidden(positions.length > 0);
    syncTrains();
    renderer.render(scene, camera);
  }

  animation.subscribe((nextPositions) => {
    positions = nextPositions;
    render();
  });

  map.on('zoomend move moveend', render);
  map.on('resize', () => {
    resize();
    render();
  });

  render();
  return { render };
}
