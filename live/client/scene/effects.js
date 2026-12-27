import * as THREE from 'three';
import { W, PALETTE } from '../../shared/config.js';
import { worldX, worldZ } from './stage.js';

const MAX = 2600;
const STRIDE = 16;
const FLAKES = 900;
const FLASH_TIME = 0.42;
// Particle record layout inside one Float32Array
const [X, Y, Z, VX, VY, VZ, R, G, B, SIZE, LIFE, SPAN, GRAVITY, DRAG, ADD, GROW] = Array(STRIDE).keys();

const particleMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  uniforms: { scale: { value: 1 } },
  vertexShader: `
    attribute vec4 tint; attribute vec2 look; varying vec4 vTint; varying float vAdd; uniform float scale;
    void main() { vTint = tint; vAdd = look.y; vec4 p = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * p; gl_PointSize = look.x * scale / -p.z; }`,
  // Premultiplied output lets glowing sparks and soft smoke share one draw call.
  fragmentShader: `
    varying vec4 vTint; varying float vAdd;
    void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, d) * vTint.a;
      gl_FragColor = vec4(vTint.rgb * a, a * (1.0 - vAdd));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

export class Effects {
  constructor(scene, isMobile) {
    this.data = new Float32Array(MAX * STRIDE);
    this.count = 0;
    this.budget = isMobile ? 0.55 : 1;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.tint = new THREE.BufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.BufferAttribute(new Float32Array(MAX * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('tint', this.tint);
    geometry.setAttribute('look', this.look);
    this.points = new THREE.Points(geometry, particleMaterial());
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.lights = Array.from({ length: isMobile ? 2 : 4 }, () => new THREE.PointLight('#ffb066', 0, 9, 1.6));
    this.flashes = [];
    this.flashGeometry = new THREE.SphereGeometry(0.5, 16, 10);
    this.nextLight = 0;
    scene.add(this.points, ...this.lights);
    this.scene = scene;
    this.addSnow();
  }

  emit(x, y, z, options) {
    if (this.count >= MAX) return;
    const { velocity = [0, 0, 0], color, boost = 1, size, life, gravity = 0, drag = 1, add = 1, grow = 0 } = options;
    const c = new THREE.Color(color).multiplyScalar(boost);
    this.data.set([x, y, z, ...velocity, c.r, c.g, c.b, size, life, life, gravity, drag, add, grow], this.count * STRIDE);
    this.count += 1;
  }

  scatter(amount, make) {
    const total = Math.max(1, Math.round(amount * this.budget));
    for (let i = 0; i < total; i++) make((Math.random() - 0.5) * 2, Math.random(), (Math.random() - 0.5) * 2);
  }

  boom({ x, y, cells, p }) {
    const color = PALETTE[p];
    const cx = worldX(x);
    const cz = worldZ(y);
    for (const cell of cells) {
      const px = worldX(cell % W);
      const pz = worldZ(Math.floor(cell / W));
      const delay = Math.hypot(px - cx, pz - cz) * 0.028;
      this.flash(px, pz, color, delay);
      this.scatter(5, (a, b, c) => this.emit(px + a * 0.3, 0.25 + b * 0.3, pz + c * 0.3, { velocity: [a * 1.3, 1 + b * 2.4, c * 1.3], color: b > 0.5 ? '#ffdc7a' : '#ff7a2a', boost: 2.4, size: 0.62, life: 0.3 + b * 0.25, drag: 3 }));
      this.scatter(2, (a, b, c) => this.emit(px + a * 0.3, 0.4, pz + c * 0.3, { velocity: [a * 0.4, 0.8 + b, c * 0.4], color: '#b9c3e6', size: 0.7, life: 0.8 + b * 0.6, add: 0, grow: 0.9, drag: 1 }));
    }
    this.scatter(34, (a, b, c) => this.emit(cx, 0.4, cz, { velocity: [a * 6, 2.5 + b * 6, c * 6], color, boost: 3, size: 0.17, life: 0.5 + b * 0.6, gravity: 11, drag: 0.6 }));
    this.scatter(9, (a, b, c) => this.emit(cx, 0.4, cz, { velocity: [a * 4, 3 + b * 3, c * 4], color: '#6b2a12', size: 0.24, life: 0.9, gravity: 12, add: 0 }));
    this.light(cx, cz, color);
  }

  flash(x, z, color, delay) {
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const mesh = new THREE.Mesh(this.flashGeometry, material);
    mesh.position.set(x, 0.3, z);
    mesh.visible = false;
    this.scene.add(mesh);
    this.flashes.push({ mesh, age: -delay, warm: new THREE.Color('#fff0c0').multiplyScalar(2.4), cool: new THREE.Color(color) });
  }

  light(x, z, color) {
    const light = this.lights[this.nextLight];
    this.nextLight = (this.nextLight + 1) % this.lights.length;
    light.position.set(x, 1.3, z);
    light.color.set(color).lerp(new THREE.Color('#ffb060'), 0.55);
    light.intensity = 60;
  }

  crateBreak(cell) {
    const x = worldX(cell % W);
    const z = worldZ(Math.floor(cell / W));
    this.scatter(14, (a, b, c) => this.emit(x + a * 0.3, 0.3 + b * 0.3, z + c * 0.3, { velocity: [a * 3.2, 2 + b * 4, c * 3.2], color: b > 0.3 ? '#c27a42' : '#c5303c', size: 0.24, life: 0.55 + b * 0.4, gravity: 13, add: 0 }));
    this.scatter(6, (a, b, c) => this.emit(x, 0.6, z, { velocity: [a * 1.6, 1 + b * 2, c * 1.6], color: '#f3f8ff', size: 0.4, life: 0.6, gravity: 4, add: 0, grow: 0.5 }));
  }

  pickup(x, y, color) {
    this.scatter(20, (a, b, c) => this.emit(worldX(x) + a * 0.35, 0.2 + b * 0.5, worldZ(y) + c * 0.35, { velocity: [a, 2 + b * 2, c], color, boost: 2.2, size: 0.16, life: 0.5 + b * 0.4, drag: 2 }));
  }

  knockOut(x, y, color) {
    this.scatter(46, (a, b, c) => this.emit(worldX(x), 0.6, worldZ(y), { velocity: [a * 4.5, 2 + b * 5, c * 4.5], color, boost: 2.6, size: 0.24, life: 0.7 + b * 0.6, gravity: 7, drag: 1 }));
  }

  fuse(x, y) {
    if (Math.random() > 0.55 * this.budget) return;
    this.emit(worldX(x), 0.72, worldZ(y), { velocity: [(Math.random() - 0.5) * 1.6, 1.2 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6], color: '#ffc861', boost: 3, size: 0.11, life: 0.32, gravity: 5 });
  }

  snowPuff(x, y) {
    this.emit(worldX(x), 0.06, worldZ(y) + 0.1, { velocity: [(Math.random() - 0.5) * 0.6, 0.5, (Math.random() - 0.5) * 0.6], color: '#eaf2ff', size: 0.2, life: 0.4, add: 0, grow: 0.5 });
  }

  confetti(x, y) {
    this.scatter(70, (a, b, c) => this.emit(worldX(x), 0.8, worldZ(y), { velocity: [a * 3.5, 5 + b * 5, c * 3.5], color: PALETTE[Math.floor(Math.random() * 6)], boost: 1.8, size: 0.2, life: 1.5 + b, gravity: 7, drag: 1.2 }));
  }

  addSnow() {
    const seeds = new Float32Array(FLAKES * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    geometry.setDrawRange(0, Math.round(FLAKES * this.budget));
    this.snow = new THREE.Points(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { time: { value: 0 }, storm: { value: 0 }, scale: { value: 1 } },
      vertexShader: `uniform float time, storm, scale; varying float a;
        void main() { float speed = 0.05 + position.x * 0.05 + storm * 0.12; vec3 p;
          p.y = (1.0 - fract(position.y + time * speed)) * 12.0;
          p.x = (fract(position.x * 7.3 + time * (0.004 + storm * 0.16) + sin(time * 0.6 + position.z * 20.0) * 0.008) - 0.5) * 34.0;
          p.z = (position.z - 0.5) * 26.0;
          vec4 v = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * v;
          gl_PointSize = (0.05 + position.x * 0.09) * scale / -v.z; a = 0.45 + storm * 0.35; }`,
      fragmentShader: `varying float a; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(0.93, 0.96, 1.0, smoothstep(1.0, 0.2, d) * a); }`,
    }));
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);
  }

  update(dt, { pixelHeight, fov, storm }) {
    const scale = pixelHeight / (2 * Math.tan((fov * Math.PI) / 360));
    this.points.material.uniforms.scale.value = scale;
    const snow = this.snow.material.uniforms;
    snow.scale.value = scale;
    snow.time.value += dt;
    snow.storm.value += (storm - snow.storm.value) * Math.min(1, dt);
    for (const light of this.lights) light.intensity *= Math.exp(-dt * 8);
    this.updateFlashes(dt);
    this.updateParticles(dt);
  }

  updateFlashes(dt) {
    for (const flash of this.flashes) {
      flash.age += dt;
      const k = Math.min(1, Math.max(0, flash.age / FLASH_TIME));
      flash.mesh.visible = flash.age > 0 && k < 1;
      flash.mesh.scale.setScalar(0.45 + Math.sqrt(k) * 0.85);
      flash.mesh.material.color.copy(flash.warm).lerp(flash.cool, k);
      flash.mesh.material.opacity = (1 - k) ** 1.5;
      if (k < 1) continue;
      this.scene.remove(flash.mesh);
      flash.mesh.material.dispose();
    }
    this.flashes = this.flashes.filter((flash) => flash.age < FLASH_TIME);
  }

  /** Hot loop: works in place on typed arrays to avoid garbage-collection hitches. */
  updateParticles(dt) {
    const d = this.data;
    for (let i = 0; i < this.count; i++) {
      let o = i * STRIDE;
      d[o + LIFE] -= dt;
      if (d[o + LIFE] <= 0) {
        this.count -= 1;
        d.copyWithin(o, this.count * STRIDE, (this.count + 1) * STRIDE);
        i -= 1;
        continue;
      }
      const slow = Math.exp(-d[o + DRAG] * dt);
      d[o + VX] *= slow;
      d[o + VZ] *= slow;
      d[o + VY] = d[o + VY] * slow - d[o + GRAVITY] * dt;
      d[o + X] += d[o + VX] * dt;
      d[o + Y] += d[o + VY] * dt;
      d[o + Z] += d[o + VZ] * dt;
      if (d[o + Y] < 0.04) {
        d[o + Y] = 0.04;
        d[o + VY] *= -0.35;
      }
      const k = d[o + LIFE] / d[o + SPAN];
      this.position.setXYZ(i, d[o + X], d[o + Y], d[o + Z]);
      this.tint.setXYZW(i, d[o + R], d[o + G], d[o + B], d[o + ADD] > 0 ? k : k * 0.6);
      this.look.setXY(i, d[o + SIZE] * (d[o + GROW] > 0 ? 1 + (1 - k) * d[o + GROW] : 0.4 + k * 0.6), d[o + ADD]);
    }
    this.points.geometry.setDrawRange(0, this.count);
    if (!this.count) return;
    for (const attribute of [this.position, this.tint, this.look]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}
