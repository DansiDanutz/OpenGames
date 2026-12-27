import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { W, H } from '../../shared/config.js';

const TILT = THREE.MathUtils.degToRad(58);
const FOLLOW_BELOW_ASPECT = 1.2;
const FOLLOW_CELLS = 9.6;
const SLOW_FRAME = 1 / 42;
const SLOW_SECONDS = 2.5;
const FAST_FRAME = 1 / 52;
const RECOVER_SECONDS = 8;
const MAX_RECOVERIES = 2;
const TALL_ASPECT = 0.75;
const TALL_MARGINS = { top: 96, bottom: 24 };
const WIDE_MARGINS = { top: 60, bottom: 20 };
/** The button for the thumb, with the home bar of a phone below it. */
const THUMB_MARGIN = 165;
const CAPPED_FRAME = 1 / 36;
const USEFUL_GAIN = 0.88;
const NIGHT = '#0f1c40';
/** From lightest to richest; the game steps down on its own if frames get slow. */
const TIERS = [
  { ratio: 1, bloom: false, shadows: false },
  { ratio: 1.5, bloom: false, shadows: true },
  { ratio: 2, bloom: true, shadows: true },
];

export const worldX = (x) => x - (W - 1) / 2;
export const worldZ = (y) => y - (H - 1) / 2;

export class Stage {
  constructor(canvas, isMobile) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(NIGHT);
    this.scene.fog = new THREE.Fog(NIGHT, 24, 52);
    this.camera = new THREE.PerspectiveCamera(34, 1, 1, 90);
    this.focus = new THREE.Vector3();
    this.shake = 0;
    this.slowFor = 0;
    this.fastFor = 0;
    this.average = 1 / 60;
    this.recoveries = 0;
    this.isMobile = isMobile;
    this.bestTier = isMobile ? 1 : 2;
    this.addLights(isMobile);
    this.setTier(this.bestTier);
    // Follows address bars, keyboards and rotation, which phones report late or not at all.
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  /** Glow buffers are large, so they exist only where they are used. */
  makeComposer() {
    const composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.55, 0.95));
    composer.addPass(new OutputPass());
    return composer;
  }

  addLights(isMobile) {
    this.scene.add(new THREE.HemisphereLight('#8fa8f0', '#3a2550', 0.95));
    const moon = new THREE.DirectionalLight('#b9ccff', 1.75);
    moon.position.set(-9, 17, 7);
    moon.castShadow = true;
    moon.shadow.mapSize.setScalar(isMobile ? 1024 : 2048);
    Object.assign(moon.shadow.camera, { left: -12, right: 12, top: 10, bottom: -10, near: 4, far: 38 });
    moon.shadow.normalBias = 0.03;
    moon.shadow.radius = 3;
    this.moon = moon;
    const warm = new THREE.DirectionalLight('#ff9450', 1.0);
    warm.position.set(10, 6, 9);
    this.scene.add(moon, warm);
  }

  setTier(tier) {
    this.tier = tier;
    this.moon.castShadow = TIERS[tier].shadows;
    this.resize();
  }

  get isFollowing() { return this.camera.aspect < FOLLOW_BELOW_ASPECT; }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.renderer.domElement;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio, TIERS[this.tier].ratio);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    if (TIERS[this.tier].bloom) {
      this.composer ??= this.makeComposer();
      this.composer.setPixelRatio(ratio);
      this.composer.setSize(width, height);
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.distance = this.isFollowing ? this.followDistance() : this.fitDistance();
    this.range = this.verticalRange(height);
  }

  followDistance() {
    const halfWidth = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
    return FOLLOW_CELLS / 2 / halfWidth;
  }

  /** Camera limits that keep the first row below the scores and the last row above the thumbs. */
  verticalRange(height) {
    const margins = this.camera.aspect < TALL_ASPECT ? TALL_MARGINS : WIDE_MARGINS;
    const { top } = margins;
    const bottom = this.isMobile ? THUMB_MARGIN : margins.bottom;
    const screenY = (z, point) => {
      this.place(new THREE.Vector3(0, 0, z), this.distance);
      return ((1 - point.clone().project(this.camera).y) / 2) * height;
    };
    const first = new THREE.Vector3(0, 1.45, -H / 2);
    const last = new THREE.Vector3(0, 0, H / 2);
    let low = -6;
    let high = 6;
    while (low < 6 && screenY(low, last) > height - bottom) low += 0.1;
    while (high > -6 && screenY(high, first) < top) high -= 0.1;
    // Everything fits: hold still under the scores. Otherwise follow the player between the limits.
    return low <= high ? [high, high] : [high, low];
  }

  /** Smallest distance at which all four arena corners stay on screen. */
  fitDistance() {
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => new THREE.Vector3((x * (W + 0.6)) / 2, 0, (z * (H + 0.6)) / 2));
    for (let distance = 14; distance < 60; distance += 0.4) {
      this.place(new THREE.Vector3(0, 0, -0.35), distance);
      const fits = corners.every((corner) => {
        const p = corner.clone().project(this.camera);
        return Math.abs(p.x) < 0.98 && p.y > -0.97 && p.y < 0.84;
      });
      if (fits) return distance;
    }
    return 60;
  }

  place(target, distance) {
    this.camera.position.set(target.x, target.y + Math.sin(TILT) * distance, target.z + Math.cos(TILT) * distance);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  addShake(amount) { this.shake = Math.min(0.5, this.shake + amount); }

  update(dt, subject) {
    const goal = new THREE.Vector3(0, 0, -0.35);
    if (this.isFollowing && subject) {
      goal.set(THREE.MathUtils.clamp(worldX(subject.x), -4.4, 4.4), 0, THREE.MathUtils.clamp(worldZ(subject.y), ...this.range));
    }
    this.focus.lerp(goal, 1 - Math.exp(-dt * 7));
    this.shake *= Math.exp(-dt * 7);
    const jitter = () => (Math.random() - 0.5) * this.shake;
    this.place(new THREE.Vector3(this.focus.x + jitter(), jitter(), this.focus.z + jitter()), this.distance);
  }

  render(dt) {
    this.watchSpeed(dt);
    if (TIERS[this.tier].bloom) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  watchSpeed(dt) {
    if (dt > 0.2 || this.isCapped) return;
    this.average += (dt - this.average) * 0.05;
    if (this.trial) this.judgeTrial(dt);
    this.slowFor = dt > SLOW_FRAME ? this.slowFor + dt : Math.max(0, this.slowFor - dt * 0.5);
    this.fastFor = dt < FAST_FRAME ? this.fastFor + dt : 0;
    if (this.slowFor > SLOW_SECONDS && this.tier > 0 && !this.trial) {
      this.trial = { left: SLOW_SECONDS, before: this.average };
      this.changeTier(-1);
    }
    // A short hiccup (background tab, notification) should not lower the picture for good.
    else if (this.fastFor > RECOVER_SECONDS && this.tier < this.bestTier && this.recoveries < MAX_RECOVERIES) {
      this.recoveries += 1;
      this.changeTier(1);
    }
  }

  /** Battery saver caps phones at 30 fps; a plainer picture would not help, so restore it. */
  judgeTrial(dt) {
    this.trial.left -= dt;
    if (this.trial.left > 0) return;
    const hasHelped = this.average < this.trial.before * USEFUL_GAIN;
    this.trial = null;
    if (hasHelped || this.average > CAPPED_FRAME) return;
    this.isCapped = true;
    this.changeTier(1);
  }

  changeTier(change) {
    this.slowFor = 0;
    this.fastFor = 0;
    this.setTier(this.tier + change);
  }
}
