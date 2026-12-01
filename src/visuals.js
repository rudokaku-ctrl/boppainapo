import * as T from 'three';
import { BODY_Y, fighterPosition, fighterRotation, RING, shoulderPosition } from './physics.js';
import { createCombatCamera } from './camera.js';

const color = (value, options = {}) => new T.MeshStandardMaterial({ color: value, roughness: 0.78, ...options });
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const gold = color(0xf9ad26);
const amber = color(0xb96a1e);
const facets = [color(0xf8b728), color(0xffca3c), color(0xffd951), color(0xe89b28)];
const green = [color(0x55ba36, { side: T.DoubleSide }), color(0x188956, { side: T.DoubleSide }), color(0x92d744, { side: T.DoubleSide })];
const white = color(0xfff7e4);
const line = color(0x302144);
const sphere = new T.SphereGeometry(1, 22, 16);
const cube = new T.BoxGeometry(1, 1, 1);
const armColors = [color(0xffbd4f), color(0xf4a63d)];
const gloves = [color(0x28cdb1), color(0xff577f)];
const stitching = [color(0x8df9de), color(0xffaec2)];

function mesh(parent, geometry, material, position, scale) {
  const object = new T.Mesh(geometry, material);
  object.position.set(...position);
  object.scale.set(...scale);
  parent.add(object);
  return object;
}
const ball = (p, mat, pos, scale) => mesh(p, sphere, mat, pos, scale);
const box = (p, mat, pos, scale) => mesh(p, cube, mat, pos, scale);

function paintedFloor() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#8569ab';
  ctx.fillRect(0, 0, 1024, 1024);
  ctx.strokeStyle = '#9d84bc';
  ctx.lineWidth = 2;
  for (let i = 64; i < 1024; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0); ctx.lineTo(i, 1024);
    ctx.moveTo(0, i); ctx.lineTo(1024, i);
    ctx.stroke();
  }
  ctx.strokeStyle = '#ede0f1';
  ctx.lineWidth = 11;
  ctx.strokeRect(47, 47, 930, 930);
  ctx.strokeStyle = '#c6acd9';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(512, 512, 212, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#c6acd9';
  ctx.textAlign = 'center';
  ctx.font = '900 italic 90px system-ui, sans-serif';
  ctx.fillText('BOP!', 512, 546);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(512, 512);
    ctx.rotate(i * Math.PI / 2);
    ctx.fillStyle = i % 2 ? '#e7a1bd' : '#a6e6d7';
    ctx.fillRect(-85, 397, 170, 21);
    ctx.restore();
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function bannerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#302049';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#fad650';
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillRect(0, 178, 1024, 14);
  ctx.fillStyle = '#fce759';
  ctx.textAlign = 'center';
  ctx.font = '900 italic 83px system-ui, sans-serif';
  ctx.fillText('PINEAPPLE RING', 512, 124);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function stadium(scene) {
  scene.background = new T.Color(0xb9a3d4);
  scene.fog = new T.Fog(0xa991c7, 12, 40);
  scene.add(new T.HemisphereLight(0xfff4da, 0x7d5bb3, 2.28));
  const key = new T.DirectionalLight(0xfff1c7, 2.1);
  key.position.set(-4, 7, 4);
  scene.add(key);
  const rim = new T.DirectionalLight(0xc4d4ff, 1.45);
  rim.position.set(4, 5, -5);
  scene.add(rim);

  const plaid = color(0xffffff, { map: paintedFloor() });
  const dark = color(0x35224c);
  const plum = color(0x5e4283);
  const soft = color(0x70558f);
  const ropeMat = [color(0xffe4ec), color(0xff798b), color(0x64ddce)];
  const floor = mesh(scene, new T.PlaneGeometry(RING * 2 + 0.04, RING * 2 + 0.04), plaid, [0, 0.005, 0], [1, 1, 1]);
  floor.rotation.x = -Math.PI / 2;
  box(scene, dark, [0, -0.28, 0], [12.0, 0.46, 12.0]);
  box(scene, soft, [0, -0.56, 0], [76, 0.12, 76]);
  const barrier = new T.MeshStandardMaterial({ color: 0xcdb8e6, transparent: true, opacity: 0.27, roughness: 1, depthWrite: false });
  const corners = [-RING, RING];
  for (const side of corners) {
    box(scene, barrier, [side, 0.26, 0], [0.12, 0.52, RING * 2]);
    box(scene, barrier, [0, 0.26, side], [RING * 2, 0.52, 0.12]);
    for (const [index, y] of [0.56, 1.12, 1.70].entries()) {
      box(scene, ropeMat[index], [side, y, 0], [0.07, 0.065, RING * 2]);
      box(scene, ropeMat[index], [0, y, side], [RING * 2, 0.065, 0.07]);
    }
    for (const end of corners) {
      box(scene, dark, [side, 0.96, end], [0.28, 2.24, 0.28]);
      const padding = side * end < 0 ? ropeMat[1] : ropeMat[2];
      box(scene, padding, [side, 1.27, end], [0.48, 1.04, 0.47]);
      ball(scene, ropeMat[0], [side, 2.13, end], [0.15, 0.15, 0.15]);
    }
  }

  const crowd = [0xbda4d4, 0x8968a4, 0xc487a9, 0xb197c7, 0x9a89b8].map(value => color(value));
  for (let direction = 0; direction < 4; direction++) {
    const stand = new T.Group();
    stand.rotation.y = direction * Math.PI / 2;
    scene.add(stand);
    for (let tier = 0; tier < 4; tier++) {
      const y = tier * 0.50 - 0.20;
      const z = -8.25 - tier * 0.94;
      box(stand, tier % 2 ? plum : dark, [0, y, z], [17.5, 0.52, 0.98]);
      for (let i = 0; i < 23; i++) {
        const x = (i - 11) * 0.74;
        if ((i * 3 + tier * 5 + direction) % 9 === 0) continue;
        const size = 0.18 + ((i * 13 + tier * 9) % 6) * 0.023;
        ball(stand, crowd[(i * 7 + tier + direction) % crowd.length], [x, y + 0.42, z], [size, size * 1.42, size]);
      }
    }
    const banner = mesh(stand, new T.PlaneGeometry(7.6, 1.42), new T.MeshBasicMaterial({ map: bannerTexture() }), [0, 3.75, -12.5], [1, 1, 1]);
    box(stand, dark, [0, 3.75, -12.63], [7.9, 1.59, 0.2]);
    for (const x of [-8.1, 8.1]) {
      box(stand, dark, [x, 2.3, -11.7], [0.19, 5.5, 0.19]);
      box(stand, ropeMat[2], [x, 5.0, -11.7], [0.53, 0.20, 0.25]);
    }
  }
}

function skinTile() {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([
    0, 0, 0.34, -1, 0, 0, 0, -1, 0, 1, 0, 0, 0, 1, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}
const tile = skinTile();

function leafGeometry(length, width, curve) {
  const positions = [];
  const indices = [];
  for (let n = 0; n <= 10; n++) {
    const t = n / 10;
    const half = Math.sin(Math.PI * t) * width * (1 - 0.38 * t) + 0.004;
    for (const side of [-1, 0, 1]) {
      positions.push(half * side, length * t, curve * t * t + (side === 0 ? 0.045 * Math.sin(Math.PI * t) : 0));
    }
    if (!n) continue;
    const a = n * 3;
    indices.push(a - 3, a, a - 2, a - 2, a, a + 1, a - 2, a + 1, a - 1, a - 1, a + 1, a + 2);
  }
  const shape = new T.BufferGeometry();
  shape.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  shape.setIndex(indices);
  shape.computeVertexNormals();
  return shape;
}

function pineapple(scene, id) {
  const root = new T.Group();
  const fruit = new T.Group();
  root.add(fruit);
  scene.add(root);
  ball(fruit, amber, [0, 1.14, 0], [0.555, 0.865, 0.494]);


  for (let row = 0; row < 8; row++) {
    const angle = -1.08 + row * 0.285;
    const ring = Math.cos(angle);
    const count = Math.round(13 * ring);
    for (let i = 0; i < count; i++) {
      const lon = (i + row * 0.48) / count * 2 * Math.PI;
      const p = vec(Math.sin(lon) * 0.546 * ring, 1.14 + Math.sin(angle) * 0.853, Math.cos(lon) * 0.488 * ring);
      const scale = Math.cos(angle) * 0.135 + 0.024;
      const sp = mesh(fruit, tile, facets[(row * 5 + i * 3) % facets.length], p.toArray(), [scale, 0.119, 0.145]);
      sp.lookAt(vec(Math.sin(lon) * ring * 1.5, 1.14 + Math.sin(angle) * 1.15, Math.cos(lon) * ring * 1.5));
    }
  }

  for (const side of [-1, 1]) {
    const x = side * 0.187;
    ball(fruit, line, [x, 1.53, -0.425], [0.145, 0.185, 0.090]);
    ball(fruit, white, [x, 1.54, -0.458], [0.122, 0.158, 0.089]);
    ball(fruit, line, [x - 0.018, 1.54, -0.532], [0.063, 0.089, 0.027]);
    ball(fruit, white, [x - 0.040, 1.574, -0.553], [0.018, 0.024, 0.010]);
    const brow = ball(fruit, line, [x, 1.737, -0.365], [0.145, 0.041, 0.052]);
    brow.rotation.z = side * 0.21;
    ball(fruit, stitching[id], [side * 0.27, 1.33, -0.467], [0.083, 0.036, 0.028]);
  }
  ball(fruit, line, [0, 1.28, -0.499], [0.148, 0.085, 0.035]);
  ball(fruit, white, [0, 1.30, -0.527], [0.105, 0.028, 0.012]);

  const crown = new T.Group();
  crown.position.y = 1.93;
  fruit.add(crown);
  for (let i = 0; i < 12; i++) {
    const inner = i >= 7;
    const leaf = mesh(crown, leafGeometry(inner ? 0.63 + i % 3 * 0.075 : 0.51 + i % 3 * 0.059,
      inner ? 0.102 : 0.139, inner ? 0.26 : 0.49), green[i % green.length], [0, 0, 0], [1, 1, 1]);
    leaf.rotation.y = i * 2.39996;
    leaf.rotation.x = inner ? -0.1 : 0.19;
  }
  const legs = [-1, 1].map(side => {
    const leg = new T.Group();
    leg.position.set(side * 0.255, 0.39, 0);
    fruit.add(leg);
    ball(leg, gold, [0, -0.125, 0], [0.15, 0.24, 0.155]);
    ball(leg, line, [0, -0.286, -0.041], [0.212, 0.116, 0.30]);
    ball(leg, gloves[id], [0, -0.235, -0.07], [0.206, 0.119, 0.286]);
    const strap = ball(leg, stitching[id], [0, -0.184, -0.11], [0.177, 0.037, 0.083]);
    strap.rotation.x = -0.10;
    return leg;
  });
  return { root, fruit, crown, legs };
}

const TUBE_ROWS = 27;
const TUBE_SIDES = 10;
function armMesh(scene, id) {
  const positions = new Float32Array(TUBE_ROWS * TUBE_SIDES * 3);
  const indices = [];
  for (let row = 0; row < TUBE_ROWS - 1; row++) {
    for (let i = 0; i < TUBE_SIDES; i++) {
      const a = row * TUBE_SIDES + i;
      const b = row * TUBE_SIDES + (i + 1) % TUBE_SIDES;
      indices.push(a, b, a + TUBE_SIDES, b, b + TUBE_SIDES, a + TUBE_SIDES);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
  geometry.setIndex(indices);
  const tube = mesh(scene, geometry, armColors[id], [0, 0, 0], [1, 1, 1]);
  tube.frustumCulled = false;

  const fist = new T.Group();
  scene.add(fist);
  ball(fist, gloves[id], [0, 0.014, -0.014], [0.282, 0.251, 0.300]);
  ball(fist, stitching[id], [0, 0, 0.195], [0.176, 0.170, 0.083]);
  ball(fist, gloves[id], [0.178, -0.088, 0.062], [0.13, 0.121, 0.161]);
  for (const x of [-0.091, 0, 0.091]) {
    ball(fist, stitching[id], [x, 0.182, -0.163], [0.049, 0.046, 0.090]);
  }
  return { tube, fist, points: Array.from({ length: 7 }, () => vec()), positions, curve: null };
}

function updateTube(visual) {
  const curve = visual.curve ??= new T.CatmullRomCurve3(visual.points);
  const tangent = vec(), normal = vec(), binormal = vec(), point = vec(), reference = vec();
  let vertex = 0;
  for (let row = 0; row < TUBE_ROWS; row++) {
    const t = row / (TUBE_ROWS - 1);
    curve.getPoint(t, point);
    curve.getTangent(t, tangent);
    // Keep a consistent frame around the curve when it bends through vertical.
    if (row === 0) reference.set(Math.abs(tangent.y) > 0.92 ? 1 : 0, Math.abs(tangent.y) > 0.92 ? 0 : 1, 0);
    normal.crossVectors(tangent, reference).normalize();
    binormal.crossVectors(tangent, normal).normalize();
    reference.copy(binormal);
    for (let i = 0; i < TUBE_SIDES; i++) {
      const angle = i / TUBE_SIDES * 2 * Math.PI;
      const radius = (0.162 - t * 0.047) * (1 + 0.06 * Math.cos(angle * 5 - t * 4));
      const u = Math.cos(angle) * radius, w = Math.sin(angle) * radius;
      visual.positions[vertex++] = point.x + normal.x * u + binormal.x * w;
      visual.positions[vertex++] = point.y + normal.y * u + binormal.y * w;
      visual.positions[vertex++] = point.z + normal.z * u + binormal.z * w;
    }
  }
  visual.tube.geometry.attributes.position.needsUpdate = true;
  visual.tube.geometry.computeVertexNormals();
  visual.fist.position.copy(visual.points.at(-1));
  tangent.copy(visual.points.at(-1)).sub(visual.points.at(-2)).normalize();
  visual.fist.quaternion.setFromUnitVectors(vec(0, 0, -1), tangent);
}

function shadowMesh(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 3, 32, 32, 32);
  gradient.addColorStop(0, '#211234a6');
  gradient.addColorStop(1, '#21123400');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const map = new T.CanvasTexture(canvas);
  const shadow = mesh(scene, new T.PlaneGeometry(1.8, 1.65),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }), [0, 0.019, 0], [1, 1, 1]);
  shadow.rotation.x = -Math.PI / 2;
  return shadow;
}

export function createView(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const mobileDisplay = window.matchMedia('(pointer: coarse)');
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene();
  stadium(scene);
  const camera = new T.PerspectiveCamera(63, 1, 0.045, 65);
  const combatCamera = createCombatCamera();
  const models = [0, 1].map(id => ({
    ...pineapple(scene, id), arms: [armMesh(scene, id), armMesh(scene, id)], shadow: shadowMesh(scene),
  }));
  const sparkMaterial = new T.MeshBasicMaterial({ color: 0xffdf63 });
  const guardMaterial = new T.MeshBasicMaterial({ color: 0xa5ffe6 });
  const sparkGeometry = new T.OctahedronGeometry(0.075);
  const particles = Array.from({ length: 44 }, () => {
    const object = mesh(scene, sparkGeometry, sparkMaterial, [0, 0, 0], [1, 1, 1]);
    object.visible = false;
    return { object, velocity: vec(), life: 0, duration: 0 };
  });

  function fit() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobileDisplay.matches ? 1.25 : 1.65));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(fit);
  resizeObserver.observe(canvas);
  window.addEventListener('resize', fit);
  fit();

  function burst(report) {
    const count = report.type === 'hit' ? 9 : 5;
    for (const particle of particles.filter(p => p.life <= 0).slice(0, count)) {
      particle.life = particle.duration = 0.23 + Math.random() * 0.20;
      particle.object.position.copy(report.point);
      particle.object.material = report.type === 'hit' ? sparkMaterial : guardMaterial;
      particle.object.visible = true;
      particle.velocity.set((Math.random() - 0.5) * 6, Math.random() * 3 + 1, (Math.random() - 0.5) * 6);
    }
  }

  function render(match, screen, input, dt, shake) {
    const title = screen === 'title';
    const end = screen === 'result';
    const [player, cpu] = match.fighters;
    if (!cpu) {
      const rival = models[1];
      rival.root.visible = rival.shadow.visible = false;
      for (const { tube, fist } of rival.arms) tube.visible = fist.visible = false;
    }
    const blend = title || end ? 0 : combatCamera.update(camera, player, cpu, input, dt, match.time, shake);
    for (const fighter of match.fighters) {
      const { root, fruit, crown, legs, arms, shadow } = models[fighter.id];
      const position = fighterPosition(fighter);
      root.position.copy(position);
      root.quaternion.copy(fighterRotation(fighter));
      root.visible = fighter.id === 1 || end || blend > 0.26;
      shadow.visible = root.visible;
      shadow.position.set(position.x, 0.019, position.z);
      shadow.scale.setScalar(1 + Math.max(0, position.y - BODY_Y) * 0.25);
      const pulse = Math.cos(match.time * 19) * fighter.wobble;
      fruit.rotation.z = pulse * fighter.tilt.x * 0.35;
      fruit.rotation.x = pulse * fighter.tilt.z * 0.40;
      const squash = fighter.landing;
      fruit.scale.set(1 + pulse * 0.12 + squash * 0.5, 1 - Math.abs(pulse) * 0.16 - squash, 1 + pulse * 0.10 + squash * 0.5);
      const weakKo = end && fighter.hp <= 0 && fighter.phase === 'ready';
      if (weakKo) fruit.rotation.z += fighter.id === 0 ? -0.68 : 0.68;
      fruit.position.y = -BODY_Y - (weakKo ? 0.12 : 0);
      const leafSway = fighter.leaves;
      crown.rotation.z = leafSway.z + pulse * 0.31 + Math.sin(match.time * 2.3) * 0.025;
      crown.rotation.x = leafSway.x - pulse * 0.28;
      for (const [i, leg] of legs.entries()) {
        leg.rotation.x = fighter.grounded && fighter.phase === 'ready'
          ? (fighter.arms[i].planted ? -0.13 : 0) + fighter.landing * 0.9
          : 0.22 + Math.sin(i * Math.PI + match.time * 8) * (fighter.phase === 'ready' ? 0.14 : 0.28);
      }
      fighter.arms.forEach((physical, i) => {
        const visual = arms[i];
        visual.tube.visible = visual.fist.visible = !title || fighter.id === 1;
        if (!visual.tube.visible) return;
        visual.points[0].copy(shoulderPosition(fighter, physical));
        physical.links.forEach((part, j) => {
          const p = part.link.translation();
          visual.points[j + 1].set(p.x, p.y, p.z);
        });
        updateTube(visual);
      });
    }
    if (title || end) {
      if (title) {
        camera.position.set(1.24, 1.93, 1.90);
        camera.lookAt(-Math.min(camera.aspect * 1.29, 1.85), 1.31, -2.15);
      } else {
        camera.position.set(5.3, 3.45, 4.7);
        camera.lookAt(fighterPosition(player).lerp(fighterPosition(cpu), 0.5).setY(0.9));
      }
    }
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      particle.life -= dt;
      particle.object.visible = particle.life > 0;
      particle.velocity.y -= dt * 7;
      particle.object.position.addScaledVector(particle.velocity, dt);
      particle.object.rotation.x += dt * 7;
      particle.object.scale.setScalar(Math.max(0, particle.life / particle.duration) * 1.4);
    }
    renderer.render(scene, camera);
    return blend;
  }
  return {
    render, burst, reset() {
      combatCamera.reset();
      for (const particle of particles) {
        particle.life = 0;
        particle.object.visible = false;
        particle.object.visible = false;
      }
    },
  };
}
