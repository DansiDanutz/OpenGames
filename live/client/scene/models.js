import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ITEM } from '../../shared/config.js';

/** Give a geometry one flat vertex colour; boost > 1 makes it glow under bloom. */
function paint(geometry, color, boost = 1) {
  const c = new THREE.Color(color).multiplyScalar(boost);
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = plain.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
  plain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  plain.deleteAttribute('uv');
  return plain;
}
const at = (geometry, x, y, z) => geometry.translate(x, y, z);
const block = (w, h, d, r = 0.05) => new RoundedBoxGeometry(w, h, d, 2, r);
const join = (parts) => mergeGeometries(parts);
const blob = (r, sx, sy, sz) => new THREE.SphereGeometry(r, 12, 8).scale(sx, sy, sz);

const SNOW = '#eef4ff';

export const tile = () => new RoundedBoxGeometry(0.97, 0.24, 0.97, 2, 0.05).translate(0, -0.12, 0);

/** Presents: paper, a darker shade of it for the edges, and a ribbon. */
export const WRAPS = [['#cf4a3f', '#8f2a28', '#ffd98a'], ['#2f9a86', '#1c6258', '#fff1d6'], ['#cf8443', '#94562c', '#d8313f'], ['#7f57c9', '#4f3390', '#ffd98a']];
export const crate = ([paper, edge, ribbon]) => {
  const parts = [paint(at(block(0.76, 0.62, 0.76, 0.04), 0, 0.33, 0), paper), paint(at(block(0.84, 0.17, 0.84, 0.04), 0, 0.62, 0), paper), paint(at(block(0.8, 0.05, 0.8, 0.02), 0, 0.51, 0), edge), paint(at(block(0.8, 0.06, 0.8, 0.02), 0, 0.03, 0), edge)];
  parts.push(paint(at(block(0.14, 0.71, 0.86, 0.02), 0, 0.36, 0), ribbon, 1.1), paint(at(block(0.86, 0.71, 0.14, 0.02), 0, 0.36, 0), ribbon, 1.1));
  for (const turn of [0.75, -0.75]) parts.push(paint(at(new THREE.TorusGeometry(0.11, 0.04, 6, 14).scale(1.25, 0.85, 1).rotateY(turn), turn * 0.16, 0.79, 0), ribbon, 1.1));
  parts.push(paint(at(new THREE.SphereGeometry(0.055, 10, 8), 0, 0.76, 0), edge), paint(at(blob(0.13, 1.3, 0.45, 1), -0.25, 0.72, -0.24), SNOW));
  return join(parts);
};

export const stone = () => join([
  paint(at(block(0.94, 0.44, 0.94, 0.09), 0, 0.22, 0), '#6a6f94'),
  paint(at(block(0.8, 0.36, 0.8, 0.1), 0.02, 0.58, 0), '#7f85ab'),
  paint(at(block(0.9, 0.16, 0.9, 0.08), 0, 0.8, 0), SNOW),
  paint(at(blob(0.24, 1.3, 0.5, 1), -0.1, 0.88, 0.05), SNOW),
]);

export const pine = () => {
  const parts = [paint(at(new THREE.CylinderGeometry(0.1, 0.13, 0.25, 7), 0, 0.12, 0), '#5a3622')];
  [[0.48, 0.5, 0.42], [0.38, 0.46, 0.72], [0.26, 0.42, 1.0]].forEach(([radius, height, y], i) => {
    parts.push(paint(at(new THREE.ConeGeometry(radius, height, 9), 0, y, 0), ['#1f6b5a', '#268069', '#2f967a'][i]));
    parts.push(paint(at(new THREE.ConeGeometry(radius * 0.62, height * 0.56, 9), 0, y + height * 0.25, 0), SNOW));
  });
  [[0.3, 0.38, 0.28, '#ffb648'], [-0.25, 0.66, 0.24, '#ff6a5c'], [0.05, 0.4, 0.45, '#67d8ff']].forEach(([x, y, z, color]) =>
    parts.push(paint(at(new THREE.SphereGeometry(0.05, 8, 6), x, y, z), color, 3)));
  return join(parts);
};

function roof(width, height, depth) {
  const shape = new THREE.Shape([new THREE.Vector2(-width / 2, 0), new THREE.Vector2(width / 2, 0), new THREE.Vector2(0, height)]);
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.03, bevelSegments: 2 })
    .translate(0, 0, -depth / 2);
}

export const cabin = () => join([
  paint(at(block(0.84, 0.56, 0.8, 0.03), 0, 0.28, 0), '#8c4b3a'),
  paint(at(block(0.88, 0.1, 0.84, 0.02), 0, 0.05, 0), '#5c3040'),
  paint(at(roof(0.98, 0.42, 0.86), 0, 0.56, 0), SNOW),
  paint(at(block(0.13, 0.3, 0.13, 0.02), 0.26, 0.86, -0.15), '#6a4a58'),
  paint(at(block(0.2, 0.2, 0.03, 0.01), -0.18, 0.32, 0.41), '#ffc65c', 3.2),
  paint(at(block(0.2, 0.36, 0.03, 0.01), 0.19, 0.22, 0.41), '#4a2734'),
]);

export const WALL_MODELS = { stone, pine, cabin };

/** Chestnut: squat teardrop with a pale base and a curled tip. */
export function chestnut() {
  const outline = [[0, 0], [0.2, 0.01], [0.33, 0.1], [0.37, 0.24], [0.31, 0.4], [0.17, 0.52], [0.05, 0.6], [0, 0.66]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  return join([
    paint(new THREE.LatheGeometry(new THREE.SplineCurve(outline).getPoints(18), 22), '#7a2f14'),
    paint(at(blob(0.27, 1, 0.3, 1), 0, 0.045, 0), '#dba86a'),
    paint(at(blob(0.09, 1.1, 0.5, 0.6), -0.13, 0.42, 0.2), '#d98a5a'),
  ]);
}

/** Glowing cracks shown brighter as the chestnut gets hotter. */
export function chestnutCracks() {
  const parts = [0, 1, 2, 3].map((i) =>
    new THREE.TorusGeometry(0.33, 0.018, 5, 10, 1.15).rotateZ(-0.25).rotateY((i * Math.PI) / 2 + 0.4).translate(0, 0.25, 0));
  return join(parts.map((g) => paint(g, '#ffffff')));
}

/** Ribbed paper globe of a lantern character. */
export function lanternPaper() {
  const points = [];
  const STEPS = 42;
  for (let i = 0; i <= STEPS; i++) {
    const a = (i / STEPS) * Math.PI;
    const rib = 1 + 0.035 * Math.cos((i / STEPS) * Math.PI * 14);
    points.push(new THREE.Vector2(Math.max(0.12, Math.sin(a) * 0.36 * rib), 0.47 - Math.cos(a) * 0.29));
  }
  return new THREE.LatheGeometry(points, 28);
}

export function lanternFrame() {
  const eye = (x) => paint(at(blob(0.052, 0.8, 1.35, 0.45), x, 0.5, 0.35), '#1a1026');
  const shine = (x) => paint(at(new THREE.SphereGeometry(0.017, 6, 5), x, 0.535, 0.375), '#ffffff', 1.6);
  return join([
    paint(at(new THREE.CylinderGeometry(0.17, 0.2, 0.08, 16), 0, 0.18, 0), '#3a2238'),
    paint(at(new THREE.CylinderGeometry(0.13, 0.15, 0.06, 16), 0, 0.77, 0), '#c98d2e'),
    paint(at(new THREE.TorusGeometry(0.1, 0.022, 6, 14, Math.PI), 0, 0.81, 0), '#d9a441'),
    eye(-0.115), eye(0.115), shine(-0.1), shine(0.13),
    paint(at(new THREE.TorusGeometry(0.045, 0.012, 5, 10, Math.PI).rotateZ(Math.PI), 0, 0.42, 0.36), '#1a1026'),
  ]);
}

export const foot = () => paint(at(blob(0.1, 0.85, 0.7, 1.25), 0, 0.06, 0.02), '#3a2238');

export const woolHat = (scale = 1) => join([
  paint(at(new THREE.SphereGeometry(0.24, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.05, 1), 0, 0.03, 0), '#e5484d'),
  paint(at(new THREE.TorusGeometry(0.23, 0.055, 8, 18).rotateX(Math.PI / 2), 0, 0.03, 0), SNOW),
  paint(at(new THREE.SphereGeometry(0.075, 10, 8), 0, 0.31, 0), SNOW),
]).scale(scale, scale, scale);

const chili = () => {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.2, 0.2, 0), new THREE.Vector3(0.02, -0.08, 0), new THREE.Vector3(0.24, 0.04, 0));
  const pod = new THREE.TubeGeometry(curve, 14, 0.085, 9);
  const position = pod.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const along = Math.floor(i / 10) / 14;
    const centre = curve.getPoint(along);
    const k = 1.1 - along * 0.95;
    position.setXYZ(i, centre.x + (position.getX(i) - centre.x) * k, centre.y + (position.getY(i) - centre.y) * k, position.getZ(i) * k);
  }
  return join([paint(pod, '#ff3b30', 1.4), paint(at(new THREE.SphereGeometry(0.09, 8, 6), -0.2, 0.21, 0), '#4caf50'),
    paint(new THREE.CylinderGeometry(0.02, 0.025, 0.14, 6).rotateZ(0.7).translate(-0.27, 0.28, 0), '#4caf50')]);
};
const skate = () => join([
  paint(at(block(0.2, 0.26, 0.17, 0.05), -0.07, 0.15, 0), '#46b4ff'), paint(at(block(0.38, 0.15, 0.17, 0.05), 0.02, 0.06, 0), '#46b4ff'),
  paint(at(block(0.22, 0.06, 0.19, 0.02), -0.07, 0.29, 0), SNOW), paint(at(block(0.46, 0.05, 0.04, 0.01), 0.03, -0.08, 0), '#d5e2f5', 1.5),
]);
const mitten = () => join([
  paint(at(blob(0.18, 1, 1.15, 0.6), 0, 0.12, 0), '#35c08b'), paint(at(blob(0.08, 0.9, 1.4, 0.8).rotateZ(-0.6), 0.18, 0.08, 0), '#35c08b'),
  paint(at(block(0.3, 0.1, 0.2, 0.04), 0, -0.08, 0), SNOW),
]);

export const ITEM_MODELS = {
  [ITEM.NUT]: () => chestnut().scale(0.62, 0.62, 0.62).translate(0, -0.12, 0),
  [ITEM.CHILI]: chili,
  [ITEM.SKATES]: skate,
  [ITEM.MITTEN]: mitten,
  [ITEM.HAT]: () => woolHat(0.95).translate(0, -0.05, 0),
};

/** Street lamp with a snowy cap; the glass glows. */
export const lamp = () => join([
  paint(at(new THREE.CylinderGeometry(0.11, 0.16, 0.2, 8), 0, 0.1, 0), '#2a2440'), paint(at(new THREE.CylinderGeometry(0.045, 0.06, 1.6, 8), 0, 0.95, 0), '#2a2440'),
  paint(at(new THREE.SphereGeometry(0.17, 14, 10), 0, 1.85, 0), '#ffd08a', 2.6), paint(at(new THREE.ConeGeometry(0.22, 0.16, 10), 0, 2.04, 0), '#2a2440'), paint(at(blob(0.17, 1, 0.4, 1), 0, 2.12, 0), SNOW),
]);

/** Fair stall for the scenery around the arena. */
export const stall = (canopy) => {
  const parts = [
    paint(at(block(2.2, 0.8, 1, 0.04), 0, 0.4, 0), '#7b4630'), paint(at(block(2.4, 0.1, 1.2, 0.03), 0, 0.84, 0), '#a7633c'),
    paint(at(block(2, 0.7, 0.05, 0.02), 0, 1.25, -0.45), '#ffb75a', 1.5),
  ];
  for (const x of [-1.08, 1.08]) parts.push(paint(at(block(0.1, 1.9, 0.1, 0.02), x, 0.95, 0.5), '#5b3426'));
  for (let i = 0; i < 6; i++) {
    parts.push(paint(at(block(0.42, 0.09, 1.6, 0.03).rotateX(0.28), -1.05 + i * 0.42, 1.95, 0.05), i % 2 ? '#f4ead8' : canopy));
  }
  parts.push(paint(at(blob(0.5, 2.3, 0.22, 0.9), 0, 2.13, -0.3), SNOW));
  return join(parts);
};
