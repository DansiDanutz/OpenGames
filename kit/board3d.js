// SPDX-License-Identifier: MIT
/* A square board in 3D: light, camera, pointer, effects. One cell is one unit; row 0 is at the back.

     const board = createBoard(element, { onPick });
     board.setSize(6);
     board.add(board.slab({ r0: 0, c0: 0, r1: 1, c1: 2 }, { color: '#ff9d00' }));
     const cell = board.cellAt(pointerEvent);

   The look: `frame` and `floor` are colours, `place` is a name from kit/scenery.js, `map` a surface for the frame,
   `trim` a line of light inside the frame, `studs` the colour of its corners, `decor(board, group)` puts things around it.
   The element keeps its own keyboard handling and its words for screen readers; this only draws. */
import * as T from './three.js';
import { PLACES, motes, shade } from './scenery.js';

export { T as THREE };
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const FOV = 30, TILT = 0.5, FRAME = 0.62, SLOW_MS = 30, MAX_PARTICLES = 700;
const NARROW = 640, FROM_ABOVE = 0.1, FRAME_ABOVE = 0.55, LAMP_ASIDE = 0.95;   // pixels, radians, cells, radians
const AWAKE_MS = 25_000, DOZE_MS = 1500, AMBIENT_MS = 30;   // the air stands still when nobody has done anything for a while
const ease = (t) => 1 - (1 - t) ** 3;
export const bounce = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

function dotTexture() {
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), g = c.getContext('2d');
  const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, '#fff'); fill.addColorStop(0.4, '#ffffffaa'); fill.addColorStop(1, '#fff0');
  g.fillStyle = fill; g.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(c);
}
/* A rounded square ring, for the frame. */
function ringShape(half, radius, hole, holeRadius) {
  const trace = (path, h, r) => {
    path.moveTo(-h + r, -h); path.lineTo(h - r, -h); path.quadraticCurveTo(h, -h, h, -h + r); path.lineTo(h, h - r); path.quadraticCurveTo(h, h, h - r, h);
    path.lineTo(-h + r, h); path.quadraticCurveTo(-h, h, -h, h - r); path.lineTo(-h, -h + r); path.quadraticCurveTo(-h, -h, -h + r, -h);
    return path;
  };
  const shape = trace(new T.Shape(), half, radius);
  shape.holes.push(trace(new T.Path(), hole, holeRadius));
  return shape;
}
export const gloss = (color, more = {}) => new T.MeshPhysicalMaterial({ color, roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.18, envMapIntensity: 0.9, ...more });

function drop(node) {
  node.traverse((x) => {
    x.geometry?.dispose();
    for (const m of [x.material].flat()) if (m) { m.map?.dispose(); m.dispose(); }
  });
  node.removeFromParent();
}

export function createBoard(element, { frame = '#d9a441', floor = '#171028', tilt = TILT, place = 'night', map = null, trim = null, studs = null, decor = null } = {}) {
  const renderer = new T.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  Object.assign(renderer.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', pointerEvents: 'none' });
  renderer.domElement.setAttribute('aria-hidden', 'true');
  element.prepend(renderer.domElement);

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, 1, 0.1, 200), world = new T.Group(), pieces = new T.Group();
  const { back, table, shine = 1, glow, motes: air } = PLACES[place], surface = table?.(), dark = table ? shade() : null;
  scene.background = back();
  const room = new T.RoomEnvironment(), pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();
  scene.add(world, new T.HemisphereLight('#cdbcff', '#1a1030', 0.3));
  world.add(pieces);
  const sun = new T.DirectionalLight('#fff3df', 1.9), rim = new T.DirectionalLight('#8a6bff', 1.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  scene.add(sun, rim);

  const target = new T.WebGLRenderTarget(2, 2, { type: T.HalfFloatType, samples: 4 }), composer = new T.EffectComposer(renderer, target);
  const bloom = new T.UnrealBloomPass(new T.Vector2(2, 2), 0.28, 0.45, 1.05);
  composer.addPass(new T.RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(new T.OutputPass());

  let n = 0, tray = null, dirty = true, last = 0, slow = 0, ratio = Math.min(2, devicePixelRatio), shakeFor = 0, isGone = false, touched = performance.now(), clock = 0, painted = 0, isPlain = false, dust = null;
  const ambient = new Set();
  const tweens = new Set(), each = new Set(), home = new T.Vector3();
  const at = (r, c, y = 0) => new T.Vector3(c - (n - 1) / 2, y, r - (n - 1) / 2);
  const wake = () => { touched = performance.now(); };
  const redraw = () => { dirty = true; wake(); };

  /* As close as the camera can be while the whole frame stays in view. On a phone it looks from above, so that every
     cell is as large as the screen allows. */
  function fit() {
    const { clientWidth: w, clientHeight: h } = element;
    if (!w || !h || !n) return;
    renderer.setPixelRatio(ratio); composer.setPixelRatio(ratio);
    renderer.setSize(w, h, false); composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    let lift = 0;
    const isNarrow = w <= NARROW && w <= h * 1.4, lean = isNarrow ? Math.min(tilt, FROM_ABOVE) : tilt, edge = isNarrow ? 0.998 : 0.97;
    // Seen from above, the lamp of the room would shine back from the middle of the board.
    scene.environmentRotation.set(isNarrow ? LAMP_ASIDE : 0, 0, 0);
    const half = n / 2 + (isNarrow ? FRAME_ABOVE : FRAME), corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => (isNarrow ? [0] : [0, 0.5]).map((y) => new T.Vector3(x * half, y, z * half))));
    const isInside = (d) => {
      camera.position.set(0, Math.cos(lean) * d, Math.sin(lean) * d);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      return corners.every((v) => { const p = v.clone().project(camera); return Math.abs(p.x) < edge && Math.abs(p.y) < edge; });
    };
    const closest = () => {
      let near = 2, far = 160;
      for (let i = 0; i < 24; i++) { const mid = (near + far) / 2; if (isInside(mid)) far = mid; else near = mid; }
      isInside(far);
    };
    // The near edge looks larger than the far one, so the picture is moved until both margins are equal.
    camera.clearViewOffset();
    for (let i = 0; i < 4; i++) {
      closest();
      const ys = corners.map((v) => v.clone().project(camera).y), off = (Math.max(...ys) + Math.min(...ys)) / 2;
      lift += off * 0.5;
      camera.setViewOffset(w, h, 0, -lift * h, w, h);
    }
    closest();
    home.copy(camera.position);
    if (dust) dust.material.uniforms.scale.value = (h * ratio) / (2 * Math.tan((FOV * Math.PI) / 360));
    // The picture behind the board keeps its shape: what does not fit is cut off.
    const { background } = scene, wide = w / h;
    background.repeat.set(Math.min(1, wide), Math.min(1, 1 / wide)); background.offset.set((1 - background.repeat.x) / 2, (1 - background.repeat.y) / 2);
    redraw();
    // A canvas is empty after its size changes. Drawing at once keeps the board from blinking.
    if (painted) composer.render();
  }
  /* What is under and around the board: a table with a dark edge, or light when it floats. */
  function setGround() {
    const flat = (size, material, y) => { const m = new T.Mesh(new T.PlaneGeometry(size, size), material); m.rotation.x = -Math.PI / 2; m.position.y = y; tray.add(m); return m; };
    if (table) {
      flat(n * 6, new T.MeshStandardMaterial({ map: surface, bumpMap: surface, bumpScale: 1.5, roughness: 0.8, color: new T.Color().setScalar(shine) }), -0.42).receiveShadow = true;
      flat(n * 6, new T.MeshBasicMaterial({ map: dark, transparent: true, depthWrite: false }), -0.4).renderOrder = 1;
    } else if (glow) flat(n * 2.1, new T.MeshBasicMaterial({ map: dot, color: glow, transparent: true, opacity: 0.5, depthWrite: false, blending: T.AdditiveBlending }), -0.5);
    dust = null;
    if (air && !isCalm() && !isPlain) { dust = motes(air, n); tray.add(dust); }
  }
  function setSize(size, { keepPieces = false } = {}) {
    if (!keepPieces) clear();
    if (size === n) { fit(); return; }
    n = size;
    if (tray) drop(tray);
    tray = new T.Group();
    // One picture covers the whole frame, so that no edge of it shows.
    if (map) { map.repeat.setScalar(1 / (n + 1.5)); map.offset.set(0.5, 0.5); }
    const half = n / 2, ring = new T.Mesh(new T.ExtrudeGeometry(ringShape(half + 0.42, 0.5, half + 0.06, 0.16), { depth: 0.3, bevelEnabled: true, bevelSize: 0.09, bevelThickness: 0.09, bevelSegments: 5, curveSegments: 16 }),
      map ? new T.MeshPhysicalMaterial({ map, bumpMap: map, bumpScale: 1.2, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.25 }) : new T.MeshPhysicalMaterial({ color: frame, metalness: 1, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.22;
    ring.castShadow = ring.receiveShadow = true;
    const base = new T.Mesh(new T.BoxGeometry(n + 0.3, 0.2, n + 0.3), new T.MeshPhysicalMaterial({ color: floor, roughness: 0.5, metalness: 0.2 }));
    base.position.y = -0.22; base.receiveShadow = true;
    tray.add(ring, base);
    if (trim) {
      const line = new T.Mesh(new T.ExtrudeGeometry(ringShape(half + 0.085, 0.16, half + 0.045, 0.14), { depth: 0.02, bevelEnabled: false, curveSegments: 12 }), new T.MeshBasicMaterial({ color: new T.Color(trim).multiplyScalar(1.7), toneMapped: false }));
      line.rotation.x = -Math.PI / 2; line.position.y = 0.11;
      tray.add(line);
    }
    if (studs) for (const x of [-1, 1]) for (const z of [-1, 1]) {
      const stud = new T.Mesh(new T.SphereGeometry(0.13, 24, 14), new T.MeshPhysicalMaterial({ color: studs, metalness: 0.9, roughness: 0.18, clearcoat: 1 }));
      stud.scale.y = 0.55; stud.position.set(x * (half + 0.2), 0.17, z * (half + 0.2)); stud.castShadow = true;
      tray.add(stud);
    }
    setGround();
    decor?.(api, tray);
    world.add(tray);
    const s = n * 0.95;
    sun.position.set(-n * 0.7, n * 1.5, n * 0.35); rim.position.set(n, n * 0.5, -n);
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.1, far: n * 4 });
    sun.shadow.camera.updateProjectionMatrix();
    fit();
  }
  const add = (node) => { pieces.add(node); redraw(); return node; };
  const remove = (node) => { if (node) { drop(node); redraw(); } };
  const clear = () => { tweens.clear(); for (const x of [...pieces.children]) drop(x); redraw(); };

  /* Runs fn(0..1). With reduced motion it only runs the end. */
  function tween(ms, fn, { curve = ease, delay = 0 } = {}) {
    if (isCalm() || ms <= 0) { fn(1); redraw(); return Promise.resolve(); }
    return new Promise((done) => {
      fn(0);
      tweens.add({ start: performance.now() + delay, ms, fn, curve, done });
      redraw();
    });
  }
  function slab({ r0, c0, r1, c1 }, { height = 0.34, gap = 0.07, radius = 0.12, material, color = '#fff', grain = null } = {}) {
    const w = c1 - c0 + 1, d = r1 - r0 + 1;
    const mesh = new T.Mesh(new T.RoundedBoxGeometry(w - gap, height, d - gap, 4, Math.min(radius, height / 2 - 0.01)), material ?? gloss(color));
    mesh.position.copy(at((r0 + r1) / 2, (c0 + c1) / 2, height / 2 - 0.1));
    // Every tile shows another part of the same surface, so they can share one material.
    if (grain !== null) { const { uv } = mesh.geometry.attributes, x = (grain * 0.37) % 0.72, y = (grain * 0.61) % 0.72; for (let i = 0; i < uv.count; i++) uv.setXY(i, x + uv.getX(i) * 0.27, y + uv.getY(i) * 0.27); }
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
  /* A flat outline around cells, for the pointer and the keyboard. */
  function outline({ r0, c0, r1, c1 }, color, y = 0.32) {
    const w = (c1 - c0 + 1) / 2 - 0.03, d = (r1 - r0 + 1) / 2 - 0.03, t = 0.07, group = new T.Group();
    const material = new T.MeshBasicMaterial({ color, toneMapped: false });
    for (const [x, z, sx, sz] of [[0, -d, 2 * w, t], [0, d, 2 * w, t], [-w, 0, t, 2 * d], [w, 0, t, 2 * d]]) {
      const bar = new T.Mesh(new T.BoxGeometry(sx, t * 0.6, sz), material);
      bar.position.set(x, 0, z);
      group.add(bar);
    }
    group.position.copy(at((r0 + r1) / 2, (c0 + c1) / 2, y));
    return group;
  }
  function label(text, { size = 0.62, color = '#fff', edge = '#160c26' } = {}) {
    const c = Object.assign(document.createElement('canvas'), { width: 160, height: 160 }), g = c.getContext('2d');
    g.font = `800 ${String(text).length > 1 ? 92 : 112}px ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 18; g.strokeStyle = edge; g.strokeText(text, 80, 86);
    g.fillStyle = color; g.fillText(text, 80, 86);
    const map = new T.CanvasTexture(c);
    map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
    const mesh = new T.Mesh(new T.PlaneGeometry(size * 1.5, size * 1.5), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 5;
    return mesh;
  }

  /* ---- effects */
  const dot = dotTexture();
  let flying = 0;
  function burst(position, { color = '#ffd27a', count = 40, speed = 3, size = 0.16, gravity = 5, ms = 900, up = 1, isSmoke = false } = {}) {
    if (isCalm() || flying + count > MAX_PARTICLES) return;
    flying += count;
    const start = new Float32Array(count * 3), go = Array.from({ length: count }, () => {
      const a = Math.random() * Math.PI * 2, f = Math.random() * speed;
      return [Math.cos(a) * f, (0.4 + Math.random()) * speed * up, Math.sin(a) * f];
    });
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(start, 3));
    const points = new T.Points(geometry, new T.PointsMaterial({ map: dot, color: new T.Color(color).multiplyScalar(isSmoke ? 1 : 2.2), size, transparent: true, depthWrite: false, blending: isSmoke ? T.NormalBlending : T.AdditiveBlending, toneMapped: false }));
    points.position.copy(position); points.frustumCulled = false;
    world.add(points);
    tween(ms, (t) => {
      const s = (t * ms) / 1000;
      go.forEach(([x, y, z], i) => { start[i * 3] = x * s; start[i * 3 + 1] = Math.max(-0.1 - position.y, y * s - (gravity * s * s) / 2); start[i * 3 + 2] = z * s; });
      geometry.attributes.position.needsUpdate = true;
      points.material.opacity = (1 - t * t) * (isSmoke ? 0.45 : 1);
      if (isSmoke) points.material.size = size * (0.5 + t * 1.6);
    }, { curve: (t) => t }).then(() => { flying -= count; points.material.dispose(); geometry.dispose(); points.removeFromParent(); });
  }
  function ripple(position, color = '#bfe8ff', size = 0.9) {
    if (isCalm()) return;
    const mesh = new T.Mesh(new T.RingGeometry(0.42, 0.5, 48), new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.copy(position);
    world.add(mesh);
    tween(700, (t) => { mesh.scale.setScalar(0.2 + t * size * 2); mesh.material.opacity = 1 - t; }).then(() => drop(mesh));
  }
  const shake = (power = 0.12) => { if (!isCalm()) { shakeFor = Math.max(shakeFor, power); redraw(); } };
  function flash(position, color, power = 30, ms = 450) {
    if (isCalm()) return;
    const light = new T.PointLight(color, power, 6);
    light.position.copy(position);
    world.add(light);
    tween(ms, (t) => { light.intensity = power * (1 - t); }).then(() => light.removeFromParent());
  }
  /* Light that lies around a thing. It belongs to whatever it is added to. */
  function halo(color, size = 1, opacity = 0.6) {
    const mesh = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial({ map: dot, color, transparent: true, opacity, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 2;
    return mesh;
  }
  /* A line of light from a to b. It fades away, or stays with the pieces when `isKept`. */
  function beam(a, b, color, { ms = 900, isKept = false, width = 0.12 } = {}) {
    const group = new T.Group(), long = a.distanceTo(b), bright = new T.Color(color).multiplyScalar(2);
    const bar = (w, opacity) => new T.Mesh(new T.PlaneGeometry(1, w), new T.MeshBasicMaterial({ color: bright, transparent: true, opacity, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
    const parts = [bar(width, 0.95), bar(width * 3.4, 0.28)];
    for (const x of parts) { x.rotation.x = -Math.PI / 2; x.renderOrder = 4; group.add(x); }
    group.position.copy(a); group.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    (isKept ? pieces : world).add(group);
    const grow = (t) => { const l = Math.max(0.001, long * Math.min(1, t * 3)); for (const x of parts) { x.scale.x = l; x.position.x = l / 2; } };
    if (isCalm() && !isKept) { group.removeFromParent(); return Promise.resolve(); }
    return tween(ms, (t) => { grow(t); if (!isKept) { parts[0].material.opacity = 0.95 * (1 - t ** 3); parts[1].material.opacity = 0.28 * (1 - t ** 3); } }, { curve: (t) => t }).then(() => { if (!isKept) drop(group); });
  }
  /* A word that jumps up from the board, such as "+5". Screen readers hear the same from the page. */
  function shout(text, position, { color = '#ffe08a', size = 34 } = {}) {
    if (isCalm()) return;
    const word = Object.assign(document.createElement('span'), { textContent: text }), p = position.clone().project(camera);
    word.setAttribute('aria-hidden', 'true');
    Object.assign(word.style, { position: 'absolute', left: '0', top: `${Math.max(12, ((1 - p.y) / 2) * 100)}%`, color, font: `900 ${size}px/1 var(--round, system-ui)`, whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 3, textShadow: '0 2px 0 #0009, 0 0 18px currentColor, 0 0 3px #000' });
    element.append(word);
    // The whole word stays on the board, also when it is at its largest.
    const wide = element.clientWidth, fits = Math.min(1, (wide - 16) / (word.offsetWidth * 1.25)), half = (word.offsetWidth * 1.25 * fits) / 2 + 6;
    word.style.fontSize = `${size * fits}px`;
    word.style.left = `${Math.max(half, Math.min(wide - half, ((p.x + 1) / 2) * wide))}px`;
    word.animate([{ transform: 'translate(-50%,-20%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-90%) scale(1.25)', opacity: 1, offset: 0.2 }, { transform: 'translate(-50%,-110%) scale(1)', opacity: 1, offset: 0.65 }, { transform: 'translate(-50%,-190%) scale(.9)', opacity: 0 }], { duration: 1300, easing: 'ease-out' }).onfinish = () => word.remove();
  }
  /* The board rises and turns into place when a game begins. */
  const intro = () => tween(900, (t) => { world.rotation.y = (1 - t) * 0.5; world.position.y = (t - 1) * 1.6; world.scale.setScalar(0.86 + 0.14 * t); });
  /* Paper that falls over the whole picture. */
  function confetti(colors) {
    const count = 150, papers = new T.InstancedMesh(new T.PlaneGeometry(0.16, 0.24), new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false }), count), turn = new T.Object3D();
    const go = Array.from({ length: count }, (_, i) => { papers.setColorAt(i, new T.Color(colors[i % colors.length])); return { x: (Math.random() - 0.5) * n * 1.5, z: (Math.random() - 0.5) * n * 1.5, y: 2 + Math.random() * 3.5, spin: 4 + Math.random() * 9, late: Math.random() * 0.25 }; });
    papers.frustumCulled = false;
    world.add(papers);
    tween(3400, (t) => {
      go.forEach(({ x, y, z, spin, late }, i) => {
        const s = Math.max(0, t - late) / (1 - late);
        turn.position.set(x + Math.sin(s * spin) * 0.4, y - s * (y + 1.2), z + Math.cos(s * spin) * 0.3);
        turn.rotation.set(s * spin * 2, s * spin, s * spin * 1.4); turn.scale.setScalar(s <= 0 || s >= 1 ? 0 : Math.min(1, (1 - s) * 6));
        turn.updateMatrix(); papers.setMatrixAt(i, turn.matrix);
      });
      papers.instanceMatrix.needsUpdate = true;
    }, { curve: (t) => t }).then(() => { papers.geometry.dispose(); papers.material.dispose(); papers.dispose(); papers.removeFromParent(); });
  }
  function celebrate() {
    const colors = ['#ffcf6b', '#ff5fb0', '#6bd4ff', '#8dff9a', '#c18bff'];
    if (!isCalm()) confetti(colors);
    for (let i = 0; i < 10; i++) {
      setTimeout(() => { if (!isGone) burst(at(Math.random() * (n - 1), Math.random() * (n - 1), 0.4), { color: colors[i % colors.length], count: 34, speed: n * 0.55, size: 0.22, ms: 1300 }); }, i * 160);
    }
  }

  /* ---- pointer */
  const ray = new T.Raycaster(), ground = new T.Plane(new T.Vector3(0, 1, 0), 0), hit = new T.Vector3(), xy = new T.Vector2();
  function cellAt({ clientX, clientY }, { isClamped = true } = {}) {
    const b = element.getBoundingClientRect();
    xy.set(((clientX - b.left) / b.width) * 2 - 1, 1 - ((clientY - b.top) / b.height) * 2);
    ray.setFromCamera(xy, camera);
    if (!ray.ray.intersectPlane(ground, hit)) return null;
    const c = Math.floor(hit.x + n / 2), r = Math.floor(hit.z + n / 2), keep = (v) => Math.max(0, Math.min(n - 1, v));
    if (!isClamped && (r !== keep(r) || c !== keep(c))) return null;
    return { r: keep(r), c: keep(c) };
  }
  /* Where the middle of a cell is on the screen. */
  element.pointOf = (r, c) => {
    const b = element.getBoundingClientRect(), p = at(r, c).project(camera);
    return { x: b.left + ((p.x + 1) / 2) * b.width, y: b.top + ((1 - p.y) / 2) * b.height };
  };

  /* ---- drawing, only when something changes */
  for (const type of ['pointerdown', 'pointermove', 'keydown']) element.addEventListener(type, wake, { passive: true });
  /* How fast the air moves: 1, or less and less when nobody has done anything for a while. */
  const pace = (now) => (isPlain || !(ambient.size || dust) ? 0 : Math.max(0, Math.min(1, 1 - (now - touched - AWAKE_MS) / DOZE_MS)));
  function draw(now) {
    if (isGone) return;
    requestAnimationFrame(draw);
    const gone = now - last, speed = pace(now);
    clock += (Math.min(gone, 100) / 1000) * speed;
    const isBusy = dirty || tweens.size || each.size || shakeFor;
    if (!isBusy && !(speed && now - painted >= AMBIENT_MS)) { last = now; return; }
    if (!element.clientWidth || !element.clientHeight) return;
    painted = now;
    ambient.forEach((fn) => fn(clock));
    if (dust) dust.material.uniforms.time.value = clock;
    dirty = false;
    for (const t of [...tweens]) {
      const part = Math.min(1, (now - t.start) / t.ms);
      if (part < 0) continue;
      t.fn(t.curve(part));
      if (part >= 1) { tweens.delete(t); t.done(); dirty = true; }
    }
    each.forEach((fn) => fn(now / 1000));
    camera.position.copy(home);
    if (shakeFor > 0.002) {
      camera.position.x += (Math.random() - 0.5) * shakeFor; camera.position.y += (Math.random() - 0.5) * shakeFor;
      shakeFor *= 0.88;
    } else shakeFor = 0;
    composer.render();
    if (shakeFor || tweens.size) dirty = true;
    // A slow computer gets fewer pixels, no glow and still air, and the game stays smooth.
    slow = gone > SLOW_MS && gone < 1500 ? slow + (gone > 100 ? 5 : 1) : Math.max(0, slow - 1);
    if (slow > 40 && !isPlain) {
      slow = 0;
      if (ratio > 1) { ratio = 1; fit(); } else if (bloom.enabled) bloom.enabled = false; else { isPlain = true; dust?.removeFromParent(); dust = null; }
    }
    last = now;
  }
  const watch = new ResizeObserver(fit);
  watch.observe(element);
  requestAnimationFrame(draw);

  const api = { scene, world, at, add, remove, clear, setSize, tween, slab, outline, label, burst, ripple, shake, flash, halo, beam, shout, intro, celebrate, cellAt, redraw,
    get n() { return n; },
    /* fn(seconds) on every frame, for things that always move. Nothing moves with reduced motion. */
    onFrame: (fn) => { if (isCalm()) { fn(0); return () => {}; } each.add(fn); return () => each.delete(fn); },
    /* The same for small things nobody has to see, such as a glow that breathes: slower, and not when nothing happens. */
    onAir: (fn) => { fn(0); if (isCalm()) return () => {}; ambient.add(fn); return () => ambient.delete(fn); },
    /* Whether there is more room above and below the board than beside it. */
    get isTall() { return element.clientHeight > element.clientWidth; },
    pan: (c) => (n > 1 ? (c / (n - 1)) * 1.4 - 0.7 : 0),
    dispose: () => { isGone = true; watch.disconnect(); renderer.dispose(); renderer.domElement.remove(); } };
  return api;
}
