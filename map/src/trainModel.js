// trainModel.js — builds the low-poly train: a locomotive styled on photos of NRC's CDD5 diesels
// (green cab, black face, white sides, yellow and red buffer) and matching coaches.
// Drawn from code, so there is no model file or loader for a phone to download.
// Reads: nothing; the caller passes three.js in. Writes: nothing.
//
// Model axes: x forward, y left, z up, with the origin on the rails under the middle of the vehicle.
// Units are screen pixels. Width and height are exaggerated so the train reads at map size.

export const LOCO_LENGTH = 66;
export const COACH_LENGTH = 58;
export const COUPLING_GAP = 3;

const HALF_WIDTH = 8.5;
const ROOF = 23;

const COLORS = {
  green: 0x0b8a4b,
  darkGreen: 0x07623a,
  white: 0xf4f5f2,
  silver: 0xd5dadd,
  yellow: 0xf6c915,
  red: 0xc4261d,
  black: 0x1b2025,
  glass: 0x5d7f95,
  roof: 0x555c62,
  vent: 0x3a4147,
  under: 0x2a2d31,
  light: 0xfffbe0,
};

// Collects coloured triangles into a single geometry, so each vehicle is one draw call.
class MeshBuilder {
  constructor(THREE) {
    this.THREE = THREE;
    this.positions = [];
    this.colors = [];
  }

  // Corners in order around a flat, convex shape.
  face(corners, colorName) {
    const color = new this.THREE.Color(COLORS[colorName]);
    for (let index = 1; index < corners.length - 1; index += 1) {
      [corners[0], corners[index], corners[index + 1]].forEach((corner) => {
        this.positions.push(...corner);
        this.colors.push(color.r, color.g, color.b);
      });
    }
  }

  box(x0, x1, y0, y1, z0, z1, side, top = side) {
    this.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], side);
    this.face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], side);
    this.face([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], side);
    this.face([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], side);
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], top);
  }

  // The same panel on both sides, standing slightly proud of the body.
  sidePanels(x0, x1, z0, z1, colorName, proud = 0.12) {
    [-1, 1].forEach((side) => {
      const y = side * (HALF_WIDTH + proud);
      this.face([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], colorName);
    });
  }

  roof(x0, x1, z, colorName) {
    const inner = HALF_WIDTH * 0.62;
    this.face([[x0, -inner, z + 2], [x1, -inner, z + 2], [x1, inner, z + 2], [x0, inner, z + 2]], colorName);
    [-1, 1].forEach((side) => {
      this.face([[x0, side * HALF_WIDTH, z], [x1, side * HALF_WIDTH, z], [x1, side * inner, z + 2], [x0, side * inner, z + 2]], colorName);
    });
    [x0, x1].forEach((x) => {
      this.face([[x, -HALF_WIDTH, z], [x, HALF_WIDTH, z], [x, inner, z + 2], [x, -inner, z + 2]], colorName);
    });
  }

  wheels(length) {
    [-length * 0.31, length * 0.31].forEach((center) => {
      this.box(center - 8, center + 8, -HALF_WIDTH * 0.8, HALF_WIDTH * 0.8, 0.3, 4, 'under');
    });
  }

  build() {
    const { THREE } = this;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  }
}

export function buildLocomotive(THREE) {
  const mesh = new MeshBuilder(THREE);
  const rear = -LOCO_LENGTH / 2;
  const front = LOCO_LENGTH / 2;
  const cab = front - 17;
  // The face leans back from the bumper to the roof: [x, z] from bottom to top.
  const chin = [front - 1.5, 7];
  const brow = [front - 2.5, 13];
  const windscreenTop = [front - 6, 20];
  const crown = [front - 9, ROOF + 1];

  mesh.wheels(LOCO_LENGTH);
  mesh.box(rear, cab, -HALF_WIDTH, HALF_WIDTH, 3.5, ROOF - 1, 'white');
  mesh.sidePanels(rear, cab, 3.5, 7, 'darkGreen');
  mesh.sidePanels(rear, cab, 7, 8.6, 'yellow');
  mesh.sidePanels(rear, cab, 19.5, ROOF - 1, 'green');
  for (let x = rear + 5; x < cab - 8; x += 9) mesh.sidePanels(x, x + 6, 11, 17.5, 'vent');

  mesh.roof(rear, cab, ROOF - 1, 'roof');
  [rear + 6, rear + 20, rear + 34].forEach((x) => mesh.box(x, x + 9, -4, 4, ROOF + 0.5, ROOF + 2.6, 'vent', 'black'));

  // Cab sides, with a window each side.
  [-1, 1].forEach((side) => {
    const y = side * HALF_WIDTH;
    mesh.face([[cab, y, 3.5], [chin[0], y, 3.5], [chin[0], y, chin[1]], [brow[0], y, brow[1]], [windscreenTop[0], y, windscreenTop[1]], [crown[0], y, ROOF - 1], [cab, y, ROOF - 1]], 'green');
    mesh.face([[windscreenTop[0], y, windscreenTop[1]], [crown[0], y, crown[1]], [crown[0], y, ROOF - 1]], 'black');
    const proud = side * (HALF_WIDTH + 0.15);
    mesh.face([[cab + 3, proud, 13], [brow[0] - 4, proud, 13], [windscreenTop[0] - 2, proud, 19], [cab + 3, proud, 19]], 'black');
  });

  const across = (low, high, halfWidth, colorName, proud = 0) =>
    mesh.face([[low[0] + proud, -halfWidth, low[1]], [low[0] + proud, halfWidth, low[1]], [high[0] + proud, halfWidth, high[1]], [high[0] + proud, -halfWidth, high[1]]], colorName);
  across([chin[0], 3.5], chin, HALF_WIDTH, 'green');
  across(chin, brow, HALF_WIDTH, 'green');
  across(brow, windscreenTop, HALF_WIDTH, 'green');
  across(windscreenTop, crown, HALF_WIDTH, 'black');
  mesh.roof(cab, crown[0], ROOF - 1, 'black');

  // Black mask, two windscreens, lamps and a plain round badge (not a copy of any logo).
  across(chin, brow, HALF_WIDTH - 1.2, 'black', 0.15);
  across(brow, windscreenTop, HALF_WIDTH - 0.8, 'black', 0.15);
  const onScreen = (t) => [brow[0] + (windscreenTop[0] - brow[0]) * t + 0.35, brow[1] + (windscreenTop[1] - brow[1]) * t];
  const [low, high] = [onScreen(0.14), onScreen(0.88)];
  [[-7, -0.5], [0.5, 7]].forEach(([y0, y1]) => {
    mesh.face([[low[0], y0, low[1]], [low[0], y1, low[1]], [high[0], y1, high[1]], [high[0], y0, high[1]]], 'glass');
  });
  const disc = (radius, colorName, proud) => {
    const corners = [];
    for (let step = 0; step < 12; step += 1) {
      const angle = (step / 12) * Math.PI * 2;
      const z = 10 + Math.sin(angle) * radius;
      corners.push([chin[0] + ((z - chin[1]) / (brow[1] - chin[1])) * (brow[0] - chin[0]) + proud, Math.cos(angle) * radius, z]);
    }
    mesh.face(corners, colorName);
  };
  disc(2.5, 'white', 0.35);
  disc(1.6, 'green', 0.5);
  [-1, 1].forEach((side) => mesh.box(chin[0] - 1, chin[0] + 0.4, side * 5.6 - 1, side * 5.6 + 1, 8.6, 10.4, 'light'));
  mesh.box(crown[0] - 1, crown[0] + 1.6, -1.6, 1.6, ROOF - 0.8, ROOF + 1.4, 'light');

  // Yellow buffer beam with red slanted stripes.
  mesh.box(front - 5, front, -HALF_WIDTH - 0.4, HALF_WIDTH + 0.4, 1.8, 6, 'yellow');
  for (let y = 1.2; y < HALF_WIDTH - 1.8; y += 3.4) {
    [-1, 1].forEach((side) => {
      mesh.face([[front + 0.15, side * y, 1.8], [front + 0.15, side * (y + 1.5), 1.8], [front + 0.15, side * (y + 2.6), 6], [front + 0.15, side * (y + 1.1), 6]], 'red');
    });
  }
  return mesh.build();
}

export function buildCoach(THREE) {
  const mesh = new MeshBuilder(THREE);
  const rear = -COACH_LENGTH / 2;
  const front = COACH_LENGTH / 2;
  mesh.wheels(COACH_LENGTH);
  mesh.box(rear, front, -HALF_WIDTH, HALF_WIDTH, 3.5, ROOF - 2, 'white');
  mesh.sidePanels(rear, front, 3.5, 7, 'darkGreen');
  mesh.sidePanels(rear, front, 7, 8.4, 'yellow');
  for (let x = rear + 8; x < front - 10; x += 7) mesh.sidePanels(x, x + 5, 11.5, 17, 'glass');
  [rear + 2, front - 5].forEach((x) => mesh.sidePanels(x, x + 3, 7, 18, 'silver', 0.2));
  mesh.roof(rear, front, ROOF - 2, 'silver');
  return mesh.build();
}
