// SPDX-License-Identifier: MIT
/* Where a board stands and what things are made of. Everything is painted here when a game opens, so there are no
   pictures to load and nothing to license.

     createBoard(element, { place: 'space' })                    a place, for kit/board3d.js
     new THREE.MeshStandardMaterial({ map: wood('#b5793e') })    a surface */
import * as T from './three.js';

/* ---- noise: the same everywhere, so a board looks alike on both screens */
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const smooth = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j);
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}
function cloud(x, y, octaves = 4) {
  let sum = 0, size = 0.5;
  for (let i = 0; i < octaves; i++) { sum += noise(x, y) * size; x = x * 2.03 + 17; y = y * 2.03 + 9; size /= 2; }
  return sum;
}
const rgb = (color) => { const v = Number.parseInt(color.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; };
const sheet = (size) => { const c = Object.assign(document.createElement('canvas'), { width: size, height: size }); return [c, c.getContext('2d')]; };
/* Colours every point of a square: shade(x, y) gives [from, to, how much of the second]. */
function dye(size, shade) {
  const [c, g] = sheet(size), image = g.createImageData(size, size);
  for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o += 4) {
    const [a, b, t] = shade(x / size, y / size), part = Math.max(0, Math.min(1, t));
    for (let k = 0; k < 3; k++) image.data[o + k] = mix(a[k], b[k], part);
    image.data[o + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  return c;
}
function texture(canvas, repeat = 1) {
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
  map.wrapS = map.wrapT = T.MirroredRepeatWrapping;
  map.repeat.set(repeat, repeat);
  return map;
}

/* ---- surfaces */
export function wood(base, dark = '#3a1f0e', { repeat = 1, size = 512, rings = 9 } = {}) {
  const a = rgb(base), b = rgb(dark);
  return texture(dye(size, (x, y) => {
    const bend = cloud(x * 1.6, y * 3.2) * 1.5, ring = (Math.sin((y * rings + bend) * 6.283) + 1) / 2, fibre = noise(x * 7, y * 190);
    return [a, b, ring ** 3 * 0.34 + fibre * 0.22 + cloud(x * 3 + 40, y * 3) * 0.14];
  }), repeat);
}
export function marble(base, vein, { repeat = 1, size = 256, strength = 0.75 } = {}) {
  const a = rgb(base), b = rgb(vein);
  return texture(dye(size, (x, y) => {
    const line = Math.abs(Math.sin((x * 1.4 + y * 2.1 + cloud(x * 4, y * 4, 5) * 3.4) * 3.1416));
    return [a, b, (1 - line) ** 6 * strength + cloud(x * 6 + 20, y * 6) * 0.2];
  }), repeat);
}
/* Rock, felt, snow or frost: spots of another colour, coarse or fine. */
export function speckle(base, spot, { repeat = 1, size = 256, coarse = 5, fine = 90, strength = 0.8 } = {}) {
  const a = rgb(base), b = rgb(spot);
  return texture(dye(size, (x, y) => [a, b, (cloud(x * coarse, y * coarse) * 0.75 + noise(x * fine, y * fine) * 0.3 - 0.12) * strength]), repeat);
}
/* Linen with the red and black cross-stitch of a Romanian blouse. */
export function stitched({ linen = '#d9c9a6', repeat = 1 } = {}) {
  const c = dye(512, (x, y) => [rgb(linen), rgb('#8f7b56'), (Math.sin(x * 804) * Math.sin(y * 804) + 1) * 0.12 + noise(x * 60, y * 60) * 0.16]), g = c.getContext('2d'), unit = 8;
  const ROWS = ['...R...R', '..RRR.R.', '.RRKRR..', 'RRK.KRR.', '.RRKRR..', '..RRR.R.', '...R...R'];
  const cross = (x, y, color) => { g.strokeStyle = color; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x + 1, y + 1); g.lineTo(x + unit - 1, y + unit - 1); g.moveTo(x + unit - 1, y + 1); g.lineTo(x + 1, y + unit - 1); g.stroke(); };
  for (const top of [36, 292]) for (let col = 0; col < 64; col++) {
    ROWS.forEach((row, r) => { const kind = row[col % 8]; if (kind !== '.') cross(col * unit, top + r * unit, kind === 'R' ? '#a3211c' : '#251713'); });
    for (const y of [-14, 62]) if (col % 2) cross(col * unit, top + y, '#251713');
  }
  return texture(c, repeat);
}

/* ---- the sky behind a board */
function sky(size, [low, high], clouds, stars, more) {
  const small = dye(192, (x, y) => [rgb(low), rgb(high), Math.max(0, 1 - Math.hypot(x - 0.5, y - 0.45) * 1.5)]), g0 = small.getContext('2d');
  for (const [color, power, seed, scale] of clouds) {
    const [c, g] = sheet(192), image = g.createImageData(192, 192), tint = rgb(color);
    for (let y = 0, o = 0; y < 192; y++) for (let x = 0; x < 192; x++, o += 4) {
      const v = cloud((x / 192) * scale + seed + cloud(x / 50, y / 50) * 1.4, (y / 192) * scale + seed * 2, 5);
      image.data.set([...tint, Math.max(0, v - 0.42) * 2.6 * power * 255], o);
    }
    g.putImageData(image, 0, 0);
    g0.globalCompositeOperation = 'lighter';
    g0.drawImage(c, 0, 0);
  }
  const [canvas, g] = sheet(size);
  g.drawImage(small, 0, 0, size, size);
  for (let i = 0; i < stars; i++) {
    const r = hash(i, 5) ** 6 * 1.7 + 0.45;
    g.globalAlpha = 0.25 + hash(i, 6) * 0.7; g.fillStyle = ['#fff', '#cfe0ff', '#ffe6c4'][i % 3];
    g.beginPath(); g.arc(hash(i, 1) * size, hash(i, 2) * size, r, 0, 7); g.fill();
  }
  g.globalAlpha = 1;
  more?.(g, size);
  return texture(canvas);
}
const glowAt = (g, x, y, r, color) => { const f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, color); f.addColorStop(1, `${color.slice(0, 7)}00`); g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2); };

/* back: what is behind the board. table: what it stands on, lit in the middle and dark at the edge.
   glow: light under a board that floats. motes: what drifts through the air. */
export const PLACES = {
  night: { back: () => sky(512, ['#0c0719', '#2a1650'], [], 0), glow: '#6a45d8' },
  space: { back: () => sky(1024, ['#03061a', '#101c52'], [['#2f6bff', 0.55, 3, 3], ['#19c3c9', 0.3, 11, 4]], 420), glow: '#3d63ff', motes: { color: '#cfe0ff', count: 70, size: 0.07, wind: [0.05, -0.03, 0.03] } },
  nebula: { back: () => sky(1024, ['#0a0418', '#2a0f4d'], [['#ff3f9e', 0.5, 7, 3], ['#5a4dff', 0.6, 2, 3], ['#ff8a2f', 0.3, 19, 4]], 360), glow: '#a24dff', motes: { color: '#ffc6f2', count: 70, size: 0.08, wind: [0.03, 0.1, -0.02] } },
  dusk: { back: () => sky(1024, ['#0d0a26', '#1d1846'], [['#ff9d3c', 0.25, 5, 2], ['#6a4dff', 0.35, 13, 3]], 200, (g, s) => { glowAt(g, s * 0.06, s * 0.5, s * 0.6, '#ff9a2e88'); glowAt(g, s * 0.94, s * 0.4, s * 0.55, '#7a55ff88'); }), glow: '#ffb64d', motes: { color: '#ffe2a8', count: 50, size: 0.07, wind: [0.06, 0.05, 0] } },
  cave: { back: () => sky(256, ['#08040f', '#1c0f33'], [], 0), table: () => speckle('#3b2c58', '#120a20', { repeat: 2, size: 512, coarse: 7, strength: 1.3 }), shine: 0.8, motes: { color: '#e6b8ff', count: 60, size: 0.08, wind: [0.02, 0.12, 0.02] } },
  snow: { back: () => sky(256, ['#0a1a38', '#1d4a78'], [], 0), table: () => speckle('#9cc0ea', '#2f5f9e', { repeat: 2, size: 512, coarse: 4, strength: 1.1 }), shine: 0.4, motes: { color: '#ffffff', count: 160, size: 0.1, wind: [0.12, -0.55, 0.08] } },
  sea: { back: () => sky(256, ['#02121f', '#0a3b57'], [], 0), table: () => speckle('#0b4c6e', '#02131f', { repeat: 2, size: 512, coarse: 6, strength: 1.3 }), shine: 0.35 },
  parlour: { back: () => sky(256, ['#0d0603', '#2b160a'], [], 0), table: () => wood('#5e3218', '#1a0a04', { repeat: 2, rings: 5 }), shine: 0.5, motes: { color: '#ffd9a0', count: 34, size: 0.05, wind: [0.03, 0.03, 0.02] } },
  cottage: { back: () => sky(256, ['#160b05', '#3a2210'], [], 0), table: () => stitched({ repeat: 2.5 }), shine: 0.95, motes: { color: '#ffe7b8', count: 34, size: 0.05, wind: [0.03, 0.03, 0.02] } },
};

/* Fades a table into the dark, so that the light falls on the board. */
export function shade() {
  const [c, g] = sheet(256), fill = g.createRadialGradient(128, 128, 20, 128, 128, 128);
  fill.addColorStop(0, '#0000'); fill.addColorStop(0.24, '#0009'); fill.addColorStop(1, '#000e');
  g.fillStyle = fill; g.fillRect(0, 0, 256, 256);
  return new T.CanvasTexture(c);
}

/* Snow, dust or sparks in a box around the board. They are faint above the cells, so they never hide the game. */
export function motes({ color, count, size, wind }, n) {
  const seeds = new Float32Array(count * 3).map((_, i) => hash(i, 77)), geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(seeds, 3));
  const uniforms = { time: { value: 0 }, scale: { value: 500 }, wind: { value: new T.Vector3(...wind) }, wide: { value: n * 2.4 }, inner: { value: n / 2 + 0.4 }, size: { value: size }, color: { value: new T.Color(color) } };
  const points = new T.Points(geometry, new T.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `uniform float time, scale, wide, inner, size; uniform vec3 wind; varying float seen;
      void main() {
        vec3 box = vec3(wide, 3.4, wide), p = fract(position + wind * time * (.6 + position.y * .8) / box) * box - vec3(wide / 2., .2, wide / 2.);
        p.xz += .18 * vec2(sin(time * .7 + position.x * 40.), cos(time * .6 + position.z * 40.));
        seen = (max(abs(p.x), abs(p.z)) < inner ? .22 : .85) * (.55 + .45 * sin(time * 1.7 + position.z * 60.));
        vec4 v = modelViewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * v; gl_PointSize = max(1.5, size * (.5 + position.x) * scale / -v.z);
      }`,
    fragmentShader: 'uniform vec3 color; varying float seen; void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(color, smoothstep(1., .1, d) * seen); }' }));
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}
