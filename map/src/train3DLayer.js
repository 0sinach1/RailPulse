// train3DLayer.js — WebGL (three.js) overlay drawing a 3D train on top of the Leaflet map
// once the user zooms in past the threshold in config.js. Kept separate from
// trainAnimation.js (the 2D trail) so either can be worked on independently.
// Reads: train positions from trainAnimation's subscribe(). Writes: nothing.
//
// three.js and the model are loaded lazily on first zoom-in, so a zoomed-out map on a
// metered phone connection never pays for them.

import { train3DZoomThreshold, train3DModelUrl } from './config.js';

const THREE_MODULE_URL = 'https://unpkg.com/three@0.160.1/build/three.module.min.js';
// GLTFLoader imports the bare specifier 'three', resolved by the import map in map/index.html.
const GLTF_LOADER_URL = 'https://unpkg.com/three@0.160.1/examples/jsm/loaders/GLTFLoader.js';

const TRAIN_PIXEL_SIZE = 60;

let threePromise = null;

function loadThree() {
  if (!threePromise) threePromise = import(THREE_MODULE_URL);
  return threePromise;
}

// Stand-in used until the project owner picks a .glb asset (PHASE1_MAP.md leaves that
// choice to them). Deliberately a few dozen triangles.
function buildPlaceholderTrain(THREE) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(TRAIN_PIXEL_SIZE, TRAIN_PIXEL_SIZE * 0.4, TRAIN_PIXEL_SIZE * 0.45),
    new THREE.MeshLambertMaterial({ color: 0xf5f5f5 })
  );
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(TRAIN_PIXEL_SIZE * 0.3, TRAIN_PIXEL_SIZE * 0.22, TRAIN_PIXEL_SIZE * 0.42),
    new THREE.MeshLambertMaterial({ color: 0x1e90ff })
  );
  cab.position.set(TRAIN_PIXEL_SIZE * 0.34, TRAIN_PIXEL_SIZE * 0.3, 0);
  group.add(body, cab);
  return group;
}

function loadTrainMesh(THREE) {
  if (!train3DModelUrl) return Promise.resolve(buildPlaceholderTrain(THREE));
  return import(GLTF_LOADER_URL)
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(train3DModelUrl))
    .then((gltf) => {
      const model = gltf.scene;
      const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
      const scale = TRAIN_PIXEL_SIZE / Math.max(size.x, size.y, size.z, 1);
      model.scale.setScalar(scale);
      return model;
    })
    // A missing or broken model must not take the map down with it.
    .catch(() => buildPlaceholderTrain(THREE));
}

export function createTrain3DLayer(map, animation) {
  const container = map.getContainer();
  const canvas = document.createElement('canvas');
  canvas.className = 'train-3d-canvas';
  container.appendChild(canvas);

  let scene = null;
  let renderer = null;
  let camera = null;
  let templateMesh = null;
  let loading = false;
  // Terminal: set once WebGL or the module load fails, so render() stops retrying.
  let unavailable = false;
  let positions = [];
  const meshesByTrip = new Map();

  function isActive() {
    return map.getZoom() >= train3DZoomThreshold;
  }

  function resize() {
    if (!renderer || !camera) return;
    const { x: width, y: height } = map.getSize();
    renderer.setSize(width, height, false);
    camera.left = 0;
    camera.right = width;
    camera.top = 0;
    camera.bottom = height;
    camera.updateProjectionMatrix();
  }

  function ensureScene() {
    if (scene || loading) return Promise.resolve();
    loading = true;
    return loadThree()
      .then((THREE) =>
        loadTrainMesh(THREE).then((template) => {
          const { x: width, y: height } = map.getSize();
          scene = new THREE.Scene();
          camera = new THREE.OrthographicCamera(0, width, 0, height, -1000, 1000);
          camera.position.z = 500;
          scene.add(new THREE.AmbientLight(0xffffff, 0.8));
          const light = new THREE.DirectionalLight(0xffffff, 0.7);
          light.position.set(-1, -1, 1);
          scene.add(light);

          // Screen-space Y grows downward; flip so the model is not upside down.
          template.scale.y *= -1;
          templateMesh = template;

          renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
          resize();
        })
      )
      .catch(() => {
        // WebGL unavailable or CDN unreachable: the 2D markers stay, nothing else breaks.
        unavailable = true;
        canvas.remove();
      })
      .finally(() => {
        loading = false;
      });
  }

  // One mesh per active trip, so no train vanishes when the 2D markers are hidden.
  function syncMeshes() {
    const activeTripIds = new Set(positions.map((position) => position.tripId));
    meshesByTrip.forEach((mesh, tripId) => {
      if (activeTripIds.has(tripId)) return;
      scene.remove(mesh);
      meshesByTrip.delete(tripId);
    });

    positions.forEach((position) => {
      let mesh = meshesByTrip.get(position.tripId);
      if (!mesh) {
        mesh = templateMesh.clone(true);
        scene.add(mesh);
        meshesByTrip.set(position.tripId, mesh);
      }
      const point = map.latLngToContainerPoint(position.latLng);
      mesh.position.set(point.x, point.y, 0);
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
    syncMeshes();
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
