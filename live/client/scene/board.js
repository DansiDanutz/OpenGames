import * as THREE from 'three';
import { W, H, CELLS, WALL, CRATE, PALETTE, ringOf } from '../../shared/config.js';
import { ARENAS } from '../../shared/arenas.js';
import * as models from './models.js';
import { worldX, worldZ } from './stage.js';

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const GLOW_COLORS = PALETTE.map((hex) => new THREE.Color(hex));
const SNOW_TILES = [new THREE.Color('#9db4ea'), new THREE.Color('#7f97d2')];
/** Lit snow takes the owner's hue, so red and pink stay easy to tell apart. */
const tileColor = (cell, owner) => {
  const snow = SNOW_TILES[((cell % W) + Math.floor(cell / W)) % 2];
  return owner < 0 ? snow : snow.clone().lerp(GLOW_COLORS[owner], 0.85);
};
const cellX = (cell) => worldX(cell % W);
const cellZ = (cell) => worldZ(Math.floor(cell / W));

function softRound() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function softSquare() {
  const size = 64;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size * 0.62);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0.18)');
  context.fillStyle = gradient;
  context.beginPath();
  context.roundRect(3, 3, size - 6, size - 6, 9);
  context.fill();
  return new THREE.CanvasTexture(canvas);
}

/** Trodden snow: soft spots and a few bright grains, painted once. */
function snowTexture(size = 256) {
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const context = canvas.getContext('2d');
  context.fillStyle = '#e2e8f5';
  context.fillRect(0, 0, size, size);
  for (let i = 0; i < 420; i++) {
    const [x, y, r] = [(i * 0.618034) % 1, (i * 0.754878) % 1, 3 + ((i * 7) % 13)];
    context.fillStyle = i % 3 ? 'rgba(255,255,255,.22)' : 'rgba(96,116,170,.16)';
    context.beginPath();
    context.arc(x * size, y * size, i % 9 ? r : 1.2, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Everything that belongs to a grid cell: floor, obstacles, crates, items, light, frost. */
export class Board {
  constructor(scene) {
    this.scene = scene;
    this.solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
    this.heat = new Float32Array(CELLS);
    this.glow = new Int8Array(CELLS).fill(-1);
    this.items = new Map();
    this.itemGeometry = {};
    this.time = 0;
    this.frost = 0;
    this.addFloor();
    this.crates = models.WRAPS.map((wrap) => this.instanced(models.crate(wrap), this.solid, true));
    this.walls = Object.fromEntries(Object.entries(models.WALL_MODELS).map(([id, make]) => [id, this.instanced(make(), this.solid, true)]));
    this.addScenery();
  }

  instanced(geometry, material, castShadow) {
    const mesh = new THREE.InstancedMesh(geometry, material, CELLS);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    for (let cell = 0; cell < CELLS; cell++) mesh.setMatrixAt(cell, HIDDEN);
    this.scene.add(mesh);
    return mesh;
  }

  overlay(options) {
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({ map: softSquare(), transparent: true, depthWrite: false, ...options });
    const mesh = this.instanced(geometry, material, false);
    mesh.receiveShadow = false;
    return mesh;
  }

  addFloor() {
    const matrix = new THREE.Matrix4();
    this.floor = this.instanced(models.tile(), new THREE.MeshStandardMaterial({ map: snowTexture(), roughness: 0.5 }), false);
    this.light = this.overlay({ blending: THREE.AdditiveBlending });
    this.ice = this.overlay({ opacity: 0.72 });
    for (let cell = 0; cell < CELLS; cell++) {
      this.floor.setMatrixAt(cell, matrix.makeTranslation(cellX(cell), 0, cellZ(cell)));
      this.floor.setColorAt(cell, tileColor(cell, -1));
      this.light.setMatrixAt(cell, matrix.makeTranslation(cellX(cell), 0.012, cellZ(cell)));
      this.light.setColorAt(cell, new THREE.Color(0));
      this.ice.setColorAt(cell, new THREE.Color('#e4f6ff'));
    }
  }

  load({ arena, grid, items, glow }) {
    const wallKind = ARENAS[arena].wall;
    for (const [kind, mesh] of Object.entries(this.walls)) {
      for (let cell = 0; cell < CELLS; cell++) {
        mesh.setMatrixAt(cell, kind === wallKind && grid[cell] === WALL ? this.placed(cell, kind) : HIDDEN);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.heat.fill(0);
    this.setFrost(0);
    for (let cell = 0; cell < CELLS; cell++) this.setCell(cell, grid[cell], items[cell], glow[cell]);
  }

  placed(cell, kind) {
    const turn = kind === 'pine' ? cell * 1.7 : 0;
    const size = kind === 'pine' ? 0.94 + (cell % 5) * 0.03 : 1;
    return new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3(size, size, size)).setPosition(cellX(cell), 0, cellZ(cell));
  }

  setCell(cell, content, item, owner) {
    const crates = this.crates[(cell * 7 + Math.floor(cell / W) * 3) % this.crates.length];
    crates.setMatrixAt(cell, content === CRATE
      ? new THREE.Matrix4().makeRotationY(((cell * 37) % 7 - 3) * 0.03).setPosition(cellX(cell), 0, cellZ(cell)) : HIDDEN);
    crates.instanceMatrix.needsUpdate = true;
    this.glow[cell] = owner;
    this.floor.setColorAt(cell, tileColor(cell, owner));
    this.floor.instanceColor.needsUpdate = true;
    this.setItem(cell, item);
  }

  setItem(cell, item) {
    const current = this.items.get(cell);
    if (current?.userData.item === item) return;
    if (current) this.scene.remove(current);
    this.items.delete(cell);
    if (!item) return;
    this.itemGeometry[item] ??= models.ITEM_MODELS[item]();
    const mesh = new THREE.Mesh(this.itemGeometry[item], this.solid);
    mesh.position.set(cellX(cell), 0.4, cellZ(cell));
    mesh.castShadow = true;
    this.shine ??= { geometry: new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), material: this.pool('#ffe3a0', 0.55) };
    const shine = new THREE.Mesh(this.shine.geometry, this.shine.material);
    shine.position.y = -0.34;
    mesh.add(shine);
    mesh.userData = { item, born: this.time };
    this.scene.add(mesh);
    this.items.set(cell, mesh);
  }

  /** Flash a freshly lit cell so the light seems to pour into the snow. */
  ignite(cell) { this.heat[cell] = 1; }

  setFrost(rings) {
    this.frost = rings;
    for (let cell = 0; cell < CELLS; cell++) {
      const isFrozen = ringOf(cell % W, Math.floor(cell / W)) < rings;
      this.ice.setMatrixAt(cell, isFrozen ? new THREE.Matrix4().makeTranslation(cellX(cell), 0.03, cellZ(cell)) : HIDDEN);
    }
    this.ice.instanceMatrix.needsUpdate = true;
  }

  update(dt) {
    this.time += dt;
    const color = new THREE.Color();
    for (let cell = 0; cell < CELLS; cell++) {
      this.heat[cell] *= Math.exp(-dt * 3.2);
      const owner = this.glow[cell];
      if (owner < 0) color.setScalar(0);
      else color.copy(GLOW_COLORS[owner]).multiplyScalar(0.2 + 0.03 * Math.sin(this.time * 2.4 + cell) + this.heat[cell] * 1.6);
      this.light.setColorAt(cell, color);
    }
    this.light.instanceColor.needsUpdate = true;
    for (const mesh of this.items.values()) {
      const age = this.time - mesh.userData.born;
      mesh.scale.setScalar(Math.min(1.25, age * 6) * (age < 0.3 ? 1.1 : 1));
      mesh.position.y = 0.36 + Math.sin(this.time * 3 + mesh.position.x) * 0.06;
      mesh.rotation.y = this.time * 1.6;
    }
    this.bulbs.material.color.setScalar(1.5 + 0.25 * Math.sin(this.time * 2));
  }

  /** Light that lies on the snow. */
  pool(color, opacity) {
    this.round ??= softRound();
    return new THREE.MeshBasicMaterial({ map: this.round, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  }

  addScenery() {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(130, 90).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#5a72b4', roughness: 0.95 }));
    ground.position.y = -0.2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const put = (geometry, x, z, turn, size) => {
      const mesh = new THREE.Mesh(geometry, this.solid);
      mesh.position.set(x, -0.2, z);
      mesh.rotation.y = turn;
      mesh.scale.setScalar(size);
      this.scene.add(mesh);
    };
    const stalls = ['#d8434a', '#2f9c86', '#e0912f'].map(models.stall);
    for (let i = -3; i <= 3; i++) put(stalls[(i + 6) % 3], i * 3.7, -9.6, 0, 1.15);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) put(stalls[(i + (side > 0 ? 1 : 0)) % 3], side * 11.6, -4.5 + i * 4.6, -side * Math.PI / 2, 1.1);
    }
    const lamp = models.lamp();
    const warm = this.pool('#ffa640', 0.3);
    const spill = new THREE.PlaneGeometry(4.6, 4.6).rotateX(-Math.PI / 2);
    for (const [x, z] of [[-9.4, -7.4], [9.4, -7.4], [-9.4, 7.3], [9.4, 7.3], [-9.4, 0], [9.4, 0]]) {
      put(lamp, x, z, 0, 1);
      const light = new THREE.Mesh(spill, warm);
      light.position.set(x, 0.035, z);
      this.scene.add(light);
    }
    const tree = models.pine();
    for (let i = 0; i < 46; i++) {
      const angle = i * 2.399;
      const radius = 15 + (i % 9) * 1.7;
      const z = Math.sin(angle) * radius * 0.8;
      if (z < 9) put(tree, Math.cos(angle) * radius * 1.15, z - 2, angle, 1.7 + (i % 4) * 0.45);
    }
    this.addStringLights();
  }

  addStringLights() {
    const PER_STRING = 16;
    const strings = [[-10, -7.9, 10, -7.9], [-9.9, -7.9, -9.9, 7.5], [9.9, -7.9, 9.9, 7.5]];
    this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.085, 8, 6), new THREE.MeshBasicMaterial(), strings.length * PER_STRING);
    this.bulbs.frustumCulled = false;
    strings.forEach(([x1, z1, x2, z2], s) => {
      for (let i = 0; i < PER_STRING; i++) {
        const k = i / (PER_STRING - 1);
        const sag = Math.abs(Math.sin(k * Math.PI * 3)) * 0.5;
        const index = s * PER_STRING + i;
        this.bulbs.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x1 + (x2 - x1) * k, 1.75 - sag, z1 + (z2 - z1) * k));
        this.bulbs.setColorAt(index, new THREE.Color(PALETTE[(i + s) % PALETTE.length]));
      }
    });
    this.scene.add(this.bulbs);
  }
}
