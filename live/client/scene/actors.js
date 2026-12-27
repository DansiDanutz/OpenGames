import * as THREE from 'three';
import { PALETTE, SLOTS, FUSE } from '../../shared/config.js';
import * as models from './models.js';
import { worldX, worldZ } from './stage.js';

const FACING = [0, Math.PI, Math.PI / 2, 0, -Math.PI / 2];
const TURN_SPEED = 16;
const OUT_TIME = 0.9;
/** Lean towards the high camera so faces stay readable. */
const LEAN = -0.5;
const BODY_SIZE = 1.14;

function label(text, { size = 40, color = '#ffffff', height = 0.36 } = {}) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const font = `800 ${size}px "Baloo 2 Variable", sans-serif`;
  context.font = font;
  canvas.width = Math.ceil(context.measureText(text).width) + 20;
  canvas.height = size * 1.5;
  context.font = font;
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 9;
  context.strokeStyle = 'rgba(16,20,48,0.85)';
  context.strokeText(text, 10, canvas.height / 2);
  context.fillStyle = color;
  context.fillText(text, 10, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, toneMapped: false }));
  sprite.scale.set((canvas.width / canvas.height) * height, height, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function disposeLabel(sprite) {
  sprite.material.map.dispose();
  sprite.material.dispose();
  sprite.removeFromParent();
}

function haloTexture() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

/** A living paper lantern: glows, waddles, blinks when protected. */
class Lantern {
  constructor(scene, slot, shared) {
    this.scene = scene;
    this.color = new THREE.Color(PALETTE[slot]);
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.paper = new THREE.Mesh(shared.paper, new THREE.MeshStandardMaterial({ color: this.color, emissive: this.color, emissiveIntensity: 0.6, roughness: 0.7 }));
    this.feet = [-0.12, 0.12].map((x) => {
      const foot = new THREE.Mesh(shared.foot, shared.solid);
      foot.position.x = x;
      return foot;
    });
    this.hat = new THREE.Mesh(shared.hat, shared.solid);
    this.hat.position.y = 0.8;
    this.halo = new THREE.Mesh(shared.haloGeometry, new THREE.MeshBasicMaterial({ map: shared.halo, color: this.color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.halo.position.y = 0.025;
    this.body.add(this.paper, new THREE.Mesh(shared.frame, shared.solid), this.hat);
    this.body.traverse((node) => { node.castShadow = true; });
    this.lean = new THREE.Group();
    this.lean.rotation.x = LEAN;
    this.lean.scale.setScalar(BODY_SIZE);
    this.lean.add(this.body);
    this.root.add(this.lean, ...this.feet, this.halo);
    this.root.visible = false;
    this.phase = slot * 1.3;
    this.outFor = -1;
    scene.add(this.root);
  }

  setName(text, isMe) {
    if (this.nameText === text && this.isMe === isMe) return;
    this.nameText = text;
    this.isMe = isMe;
    if (this.name) disposeLabel(this.name);
    this.name = null;
    if (!text) return;
    this.name = label(isMe ? `▼ ${text}` : text, { color: isMe ? '#ffe9b0' : '#ffffff', height: isMe ? 0.44 : 0.36 });
    this.name.position.y = 1.32;
    this.root.add(this.name);
  }

  emote(text) {
    if (this.bubble) disposeLabel(this.bubble);
    this.bubble = label(text, { size: 64, height: 0.95 });
    this.bubbleLeft = 2;
    this.root.add(this.bubble);
  }

  reset() {
    this.outFor = -1;
    this.body.rotation.set(0, 0, 0);
    this.root.scale.setScalar(1);
  }

  knockOut() { this.outFor = 0; }

  update(dt, view) {
    this.updateBubble(dt);
    if (this.outFor >= 0) {
      this.updateOut(dt);
      return;
    }
    this.root.visible = Boolean(view?.alive);
    if (!view?.alive) return;
    this.root.position.set(worldX(view.x), 0, worldZ(view.y));
    const turn = Math.atan2(Math.sin(FACING[view.dir] - this.body.rotation.y), Math.cos(FACING[view.dir] - this.body.rotation.y));
    this.body.rotation.y += turn * Math.min(1, dt * TURN_SPEED);
    this.phase += dt * (view.moving ? 13 : 2.6);
    const swing = view.moving ? Math.sin(this.phase) : 0;
    this.body.rotation.z = swing * 0.12;
    this.body.position.y = view.moving ? Math.abs(Math.cos(this.phase)) * 0.07 : Math.sin(this.phase) * 0.015;
    const squash = 1 + Math.sin(this.phase * (view.moving ? 2 : 1)) * 0.03;
    this.body.scale.set(2 - squash, squash, 2 - squash);
    this.feet.forEach((foot, i) => {
      const stride = (i ? 1 : -1) * swing;
      const yaw = this.body.rotation.y;
      const side = i ? 0.12 : -0.12;
      foot.position.set(Math.cos(yaw) * side + Math.sin(yaw) * stride * 0.12, Math.max(0, stride) * 0.08, -Math.sin(yaw) * side + Math.cos(yaw) * stride * 0.12);
      foot.rotation.y = yaw;
    });
    this.hat.visible = view.hat;
    const flicker = 0.62 + Math.sin(this.phase * 3.1) * 0.07;
    const chill = Math.max(0, 1 - view.cold / 2);
    this.paper.material.emissiveIntensity = view.grace ? (Math.sin(performance.now() / 45) > 0 ? 2.2 : 0.3) : flicker * (0.15 + chill * 0.85);
    this.halo.material.opacity = 0.15 + chill * 0.35;
  }

  updateBubble(dt) {
    if (!this.bubble) return;
    this.bubbleLeft -= dt;
    this.bubble.position.y = 1.75 + Math.sin(this.bubbleLeft * 6) * 0.06;
    if (this.bubbleLeft > 0) return;
    disposeLabel(this.bubble);
    this.bubble = null;
  }

  updateOut(dt) {
    this.outFor += dt;
    const k = Math.min(1, this.outFor / OUT_TIME);
    this.body.position.y = Math.sin(k * Math.PI) * 1.7;
    this.body.rotation.x = k * 9;
    this.root.scale.setScalar(Math.max(0.001, 1 - k * k));
    this.paper.material.emissiveIntensity = 2.5 * (1 - k);
    if (k < 1) return;
    this.reset();
    this.root.visible = false;
    this.outFor = 0;
    this.root.scale.setScalar(0.001);
  }
}

export class Actors {
  constructor(scene) {
    this.scene = scene;
    this.solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    const shared = {
      paper: models.lanternPaper(), frame: models.lanternFrame(), foot: models.foot(), hat: models.woolHat(), solid: this.solid,
      halo: haloTexture(), haloGeometry: new THREE.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2),
    };
    this.lanterns = Array.from({ length: SLOTS }, (_, slot) => new Lantern(scene, slot, shared));
    this.nutGeometry = models.chestnut();
    this.crackGeometry = models.chestnutCracks();
    this.nuts = new Map();
  }

  reset() {
    for (const lantern of this.lanterns) lantern.reset();
    for (const id of [...this.nuts.keys()]) this.removeNut(id);
  }

  updatePlayers(dt, views) { this.lanterns.forEach((lantern, slot) => lantern.update(dt, views[slot])); }

  makeNut(owner) {
    const group = new THREE.Group();
    const shell = new THREE.Mesh(this.nutGeometry, this.solid);
    shell.castShadow = true;
    const cracks = new THREE.Mesh(this.crackGeometry, new THREE.MeshBasicMaterial({ color: PALETTE[owner] }));
    group.add(shell, cracks);
    group.userData = { cracks, color: new THREE.Color(PALETTE[owner]) };
    this.scene.add(group);
    return group;
  }

  removeNut(id) {
    const group = this.nuts.get(id);
    group.userData.cracks.material.dispose();
    this.scene.remove(group);
    this.nuts.delete(id);
  }

  updateNuts(views) {
    const present = new Set(views.map((n) => n.id));
    for (const id of [...this.nuts.keys()]) if (!present.has(id)) this.removeNut(id);
    for (const nut of views) {
      if (!this.nuts.has(nut.id)) this.nuts.set(nut.id, this.makeNut(nut.owner));
      const group = this.nuts.get(nut.id);
      const heat = 1 - Math.max(0, nut.fuse) / FUSE;
      const pulse = Math.sin(heat * heat * 60);
      const size = 1 + heat * 0.12 + pulse * (0.03 + heat * 0.06);
      group.position.set(worldX(nut.x), 0, worldZ(nut.y));
      group.scale.set(size, 2 - size + heat * 0.2, size);
      group.rotation.z = pulse * heat * 0.07;
      group.userData.cracks.material.color.copy(group.userData.color).multiplyScalar(0.7 + heat * 3.5 + pulse * heat);
    }
  }
}
