import { createEffects } from './effects.js';
import { DASH_ATTACK } from './dash.js';
import * as T from 'three';
import { BODY_Y, fighterPosition, fighterRotation, RING } from './physics.js';
import { createCombatCamera, SCENE_FOV, updateViewFov } from './camera.js';
import { CPU_CHARACTER, DEFAULT_CHARACTER } from './characters.js';
import { armMesh, fadeShadow, pineapple, poseHolyFace, poseLeg, poseShadow, updateAura, updateHolyGlove, updateImpactGlove, updateTube } from './fighter-model.js';
import { createSpecialView } from './special-view.js';
import { frameKnockoutCamera } from './knockout.js';
import { frameVictoryCamera } from './victory.js';
import { frameSetCamera, setParticlePosition } from './set-celebration.js';
import { createCrowd, STAND_TIERS, standCenter } from './crowd.js';

const color = (value, options = {}) => new T.MeshStandardMaterial({ color: value, roughness: 0.78, ...options });
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const sphere = new T.SphereGeometry(1, 22, 16);
const cube = new T.BoxGeometry(1, 1, 1);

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

function lightFighters(scene) {
  scene.add(new T.HemisphereLight(0xfff4da, 0x7d5bb3, 2.28));
  const key = new T.DirectionalLight(0xfff1c7, 2.1);
  key.position.set(-4, 7, 4);
  scene.add(key);
  const rim = new T.DirectionalLight(0xc4d4ff, 1.45);
  rim.position.set(4, 5, -5);
  scene.add(rim);
}

function stadium(scene) {
  scene.background = new T.Color(0xb9a3d4);
  scene.fog = new T.Fog(0xa991c7, 12, 40);
  lightFighters(scene);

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

  for (let direction = 0; direction < 4; direction++) {
    const stand = new T.Group();
    stand.rotation.y = direction * Math.PI / 2;
    scene.add(stand);
    for (let tier = 0; tier < STAND_TIERS; tier++) {
      const y = tier * 0.50 - 0.20;
      const z = standCenter(tier);
      box(stand, tier % 2 ? plum : dark, [0, y, z], [17.5, 0.52, 0.98]);
      box(stand, plum, [0, y + 0.47, z - 0.16], [15.6, 0.13, 0.34]);
    }
    const banner = mesh(stand, new T.PlaneGeometry(7.6, 1.42), new T.MeshBasicMaterial({ map: bannerTexture() }), [0, 3.75, -12.5], [1, 1, 1]);
    box(stand, dark, [0, 3.75, -12.63], [7.9, 1.59, 0.2]);
    for (const x of [-8.1, 8.1]) {
      box(stand, dark, [x, 2.3, -11.7], [0.19, 5.5, 0.19]);
      box(stand, ropeMat[2], [x, 5.0, -11.7], [0.53, 0.20, 0.25]);
    }
  }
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
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  const mobileDisplay = window.matchMedia('(pointer: coarse)');
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene();
  stadium(scene);
  const crowd = createCrowd(scene);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const camera = new T.PerspectiveCamera(SCENE_FOV, 1, 0.045, 65);
  const combatCamera = createCombatCamera();
  const specialView = createSpecialView();
  const fruitPieces = new T.Group();
  fruitPieces.visible = false;
  scene.add(fruitPieces);
  const pieceShapes = {
    flesh: new T.IcosahedronGeometry(1), leaf: new T.OctahedronGeometry(1), juice: new T.SphereGeometry(1, 7, 5),
  };
  const pieces = Array.from({ length: 36 }, () => {
    const piece = new T.Mesh(pieceShapes.flesh, color(0xffffff));
    fruitPieces.add(piece);
    return piece;
  });
  const makeModel = ({ id, palette, stats }) => {
    const model = pineapple(scene, palette);
    if (model.aura) scene.add(model.aura.root);
    const arms = [-1, 1].map(side => armMesh(scene, palette, side, stats.armWidth, id === 'yellow-piner' && side === 1));
    const motion = model.shadowStyle ? { velocity: vec(), direction: vec(), speed: 0, dip: 0, lean: 0, bank: 0, nextTrail: 0,
      parts: [model.root, ...arms.flatMap(({ fist, tube }) => [fist, tube])] } : null;
    return { ...model, arms, motion, shadow: shadowMesh(scene), up: vec() };
  };
  const playerModels = new Map();
  function getPlayerModel(character, seat) {
    const key = `${seat}:${character.id}:${character.palette}`;
    if (!playerModels.has(key)) playerModels.set(key, makeModel(character));
    return playerModels.get(key);
  }
  const models = [getPlayerModel(DEFAULT_CHARACTER, 0), getPlayerModel(CPU_CHARACTER, 1)];
  const previewScene = new T.Scene();
  lightFighters(previewScene);
  const previewCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  const pedestal = mesh(previewScene, new T.CylinderGeometry(1.13, 1.24, 0.14, 48),
    color(0xd79629), [0, -0.07, 0], [1, 1, 1]);
  const pedestalRim = mesh(previewScene, new T.CylinderGeometry(1.09, 1.12, 0.024, 48),
    color(0xffda5c), [0, 0.002, 0], [1, 1, 1]);
  const previewShadow = shadowMesh(previewScene);
  const previews = new Map();
  const effects = createEffects(scene);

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

  function previewFor(character) {
    if (previews.has(character.id)) return previews.get(character.id);
    const turntable = new T.Group();
    const { fruit, aura, legs, shadowStyle } = pineapple(turntable, character.palette);
    const [width, height, depth] = character.stats.size;
    const holy = character.id === 'white-nappoi';
    const displayReach = character.id === 'green-pple' ? 1.18 : holy ? 0.88 : 1;
    fruit.scale.set(width, height, depth);
    if (shadowStyle) {
      fruit.rotation.x = -0.10;
      fruit.rotation.z = -0.035;
      legs.forEach((leg, i) => poseLeg(leg, fruit, i ? -0.19 : 0.17, 1, i ? 0.12 : 0.02, 0.019));
    }
    if (holy) {
      fruit.rotation.x = -0.045;
      legs.forEach((leg, i) => poseLeg(leg, fruit, i ? -0.11 : 0.17, 1, 0, 0.019));
    }
    for (const side of [-1, 1]) {
      const arm = armMesh(turntable, character.palette, side, character.stats.armWidth);
      for (const [i, point] of arm.points.entries()) {
        const t = i / 6;
        point.set(side * (0.50 - 0.19 * t) * width, (BODY_Y + 0.64 - 0.23 * Math.sin(t * 2.1)) * height,
          -0.20 * depth - 0.185 * i * character.stats.reach * displayReach);
      }
      arm.points[0].x *= 0.83;
      if (shadowStyle || holy) {
        fruit.localToWorld(arm.points[0].set(side * 0.415, BODY_Y + 0.64, -0.20));
        for (const [i, point] of arm.points.entries()) {
          point.z += i / 6 * side * (holy ? 0.12 : 0.23);
          point.y += i / 6 * side * (holy ? 0.08 : 0.10);
        }
      }
      updateTube(arm);
    }
    const bounds = new T.Box3().setFromObject(turntable);
    const aimHeight = (bounds.min.y + bounds.max.y) / 2;
    // Use a rotation-invariant bound so the preview never changes scale during a turn.
    const turnRadius = Math.hypot(
      Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)), Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)));
    turntable.visible = false;
    previewScene.add(turntable);
    const preview = { turntable, aura, shadowStyle, aimHeight, turnRadius, halfHeight: bounds.max.y - aimHeight };
    previews.set(character.id, preview);
    return preview;
  }

  function drawPreview(preview, angle, aspect, halfHeight, aimHeight, showPedestal) {
    const halfWidth = halfHeight * aspect;
    previewCamera.left = -halfWidth;
    previewCamera.right = halfWidth;
    previewCamera.top = halfHeight;
    previewCamera.bottom = -halfHeight;
    previewCamera.position.set(0, aimHeight + (showPedestal ? 0.68 : 0.14), 7);
    previewCamera.lookAt(0, aimHeight, 0);
    pedestal.visible = pedestalRim.visible = previewShadow.visible = showPedestal;
    preview.turntable.visible = true;
    preview.turntable.rotation.y = angle;
    updateAura(preview.aura, angle);
    poseShadow(preview.shadowStyle, angle, 0.22);
    previewCamera.updateProjectionMatrix();
    renderer.render(previewScene, previewCamera);
    preview.turntable.visible = false;
  }

  function renderSelection(character, stage, angle) {
    const area = stage.getBoundingClientRect();
    const surface = canvas.getBoundingClientRect();
    if (area.width < 1 || area.height < 1) return;
    const preview = previewFor(character);
    const aspect = area.width / area.height;
    const halfHeight = Math.max(preview.halfHeight * 1.22 + 0.12, (preview.turnRadius + 0.13) / aspect);
    renderer.setViewport(area.left - surface.left, surface.bottom - area.bottom, area.width, area.height);
    drawPreview(preview, angle, aspect, halfHeight, preview.aimHeight - 0.06, true);
    renderer.setViewport(0, 0, canvas.clientWidth, canvas.clientHeight);
  }

  function portrait(character) {
    const preview = previewFor(character);
    renderer.setPixelRatio(1);
    renderer.setSize(128, 128, false);
    const framing = character.id === 'green-pple' ? 0.47 : 0.60;
    drawPreview(preview, Math.PI - 0.25, 1, preview.halfHeight * framing, preview.aimHeight + preview.halfHeight * 0.46, false);
    const image = canvas.toDataURL('image/png');
    fit();
    return image;
  }

  function render(match, screen, input, dt, shake, replay, victory, local = 0, setBurst = null, knockoutDuration = 0) {
    const title = screen === 'title';
    const end = Boolean(victory);
    const player = match.fighters[local];
    const cpu = match.fighters[1 - local];
    for (const [id, previous] of models.entries()) {
      const fighter = match.fighters[id];
      const next = fighter && getPlayerModel(fighter.character, id);
      if (next === previous) continue;
      previous.root.visible = previous.shadow.visible = false;
      if (previous.aura) previous.aura.root.visible = false;
      for (const { tube, fist } of previous.arms) tube.visible = fist.visible = false;
      if (next) models[id] = next;
    }
    const blend = title || end || replay ? 0 : combatCamera.update(camera, player, cpu, input, dt, match.time, shake);
    for (const fighter of match.fighters) {
      const frozenAt = !replay && !end ? fighter.frozenAt : null;
      const visualTime = (frozenAt ?? match.time) + (replay?.time ?? victory?.elapsed ?? 0);
      const fighterDt = frozenAt == null ? dt : 0;
      const { root, fruit, crown, legs, arms, eyes, brows, smile, victorySmile, shadow, up, aura, shadowStyle, motion } = models[fighter.id];
      const [width, height, depth] = fighter.stats.size;
      const heavy = fighter.character.id === 'red-palun';
      const holy = fighter.character.id === 'white-nappoi';
      const pose = (replay ?? victory)?.poses[fighter.id];
      const bursting = setBurst?.loser === fighter.id;
      const dance = pose?.dance;
      const defeated = end && !dance;
      if (victorySmile) {
        for (const part of smile.children) part.visible = part === victorySmile ? Boolean(dance) : !dance;
      }
      const position = pose?.position ?? fighterPosition(fighter);
      const grounded = pose?.grounded ?? fighter.grounded;
      const warping = shadowStyle && fighter.special?.phase === 'warp';
      const charge = warping && !end ? 1 - T.MathUtils.smoothstep(visualTime - fighter.special.since, 0, 0.22) : 0;
      root.position.copy(position);
      root.quaternion.copy(pose?.rotation ?? fighterRotation(fighter));
      up.set(0, 1, 0).applyQuaternion(root.quaternion);
      root.visible = !(bursting && setBurst.hidden) && (fighter.id !== local || end || Boolean(replay) || blend > 0.26);
      shadow.visible = root.visible;
      shadow.position.set(position.x, 0.019, position.z);
      const shadowSize = 1 + Math.max(0, position.y - BODY_Y) * 0.25;
      shadow.scale.set(shadowSize * (heavy ? 1.27 : 1), shadowSize * (heavy ? 1.19 : 1), shadowSize);
      const pulse = Math.cos(visualTime * (heavy ? 12 : 19)) * (pose?.wobble ?? fighter.wobble) * (heavy ? 0.78 : 1);
      fruit.rotation.z = pulse * fighter.tilt.x * 0.35;
      fruit.rotation.x = pulse * fighter.tilt.z * 0.40;
      const breath = heavy && fighter.grounded && fighter.phase === 'ready' && !fighter.special
        ? 0.009 * (1 - Math.cos(visualTime * 2.8)) : 0;
      const spinning = holy && fighter.special?.phase === 'spin';
      let holyFocus = 0;
      if (holy) {
        const [left, right] = fighter.arms.map(arm => arm.phase === 'extend' || arm.phase === 'attack'
          ? T.MathUtils.smoothstep(arm.extension, 0.02, 0.64) : arm.phase === 'return' ? arm.extension * 0.35 : 0);
        holyFocus = spinning ? 1 : Math.max(left, right);
        poseHolyFace(eyes, brows, end ? 0 : holyFocus);
        if (fighter.phase === 'ready') {
          const { x, z } = fighter.body.linvel();
          const forward = -(x * Math.sin(fighter.bodyYaw) + z * Math.cos(fighter.bodyYaw));
          fruit.rotation.x -= 0.027 + Math.max(0, Math.min(forward, 3)) * 0.014 + holyFocus * 0.11;
          fruit.rotation.z += (right - left) * 0.067;
        }
      }
      if (motion) {
        const { x, z } = fighter.body.linvel();
        const speed = Math.hypot(x, z);
        const turn = speed > 0.5 && motion.speed > 1.5 && x * motion.velocity.x + z * motion.velocity.z < 0;
        const braking = motion.speed > 1.6 && speed < motion.speed * 0.72;
        const ease = 1 - Math.exp(-fighterDt * 15);
        const stable = fighter.phase === 'ready' && !warping;
        const yaw = fighter.bodyYaw;
        motion.lean = T.MathUtils.lerp(motion.lean, stable ? -0.085 + T.MathUtils.clamp(x * Math.sin(yaw) + z * Math.cos(yaw), -3, 3) * 0.034 : 0, ease);
        motion.bank = T.MathUtils.lerp(motion.bank, stable ? T.MathUtils.clamp(x * Math.cos(yaw) - z * Math.sin(yaw), -3, 3) * -0.035 : 0, ease);
        if (fighterDt > 0 && !replay && !end) {
          motion.dip = (turn || braking) && stable ? 0.033 : motion.dip * Math.exp(-dt * 12);
          if (speed > 2 || turn || braking) {
            const source = (turn || braking) ? motion.velocity : motion.direction.set(x, 0, z);
            if (!title && !end && !warping && match.time >= motion.nextTrail) {
              motion.direction.copy(source).normalize();
              const point = position.clone().addScaledVector(motion.direction, -0.55).add(vec(0, root.visible ? 0.29 : -0.44, 0));
              effects.burst({ type: 'shadow-trail', point, direction: motion.direction, strength: Math.min(1, Math.max(speed, motion.speed) / 5) });
              motion.nextTrail = match.time + 0.082;
            }
          }
          motion.velocity.set(x, 0, z);
          motion.speed = speed;
        }
        fruit.rotation.x += motion.lean;
        fruit.rotation.z += motion.bank + (stable && fighter.grounded ? 0.020 * Math.sin(visualTime * 7.2) : 0);
        poseShadow(shadowStyle, defeated ? 0 : visualTime, dance ? 0.60 : Math.min(1, speed / 4), motion.bank * 7,
          end ? 0 : Math.max(charge, fighter.arms.some(arm => arm.phase === 'attack') ? 0.32 : 0));
        fadeShadow(shadowStyle, motion.parts, charge * 0.94);
      }
      const landing = pose?.landing ?? fighter.landing;
      const squash = landing * (heavy ? 0.82 : motion ? 0.45 : 1) + breath + (motion?.dip ?? 0);
      fruit.scale.set(width * (1 + pulse * 0.12 + squash * 0.5), height * (1 - Math.abs(pulse) * 0.16 - squash),
        depth * (1 + pulse * 0.10 + squash * 0.5));
      const weakKo = replay?.title && fighter.hp <= 0 && fighter.phase === 'ready';
      if (weakKo) fruit.rotation.z += fighter.id === 0 ? -0.68 : 0.68;
      fruit.position.y = -BODY_Y * height - (weakKo ? 0.12 : 0);
      if (holy && fighter.grounded && fighter.phase === 'ready' && !weakKo && !spinning) {
        fruit.position.y += 0.012 * Math.sin(visualTime * 3.1) - holyFocus * 0.023;
      }
      const leafSway = pose?.leaves ?? fighter.leaves;
      if (fighter.special?.phase === 'dash') fruit.rotation.x -= 0.32;
      crown.rotation.z = leafSway.z + pulse * 0.31 + Math.sin(visualTime * 2.3) * 0.025;
      crown.rotation.x = leafSway.x - pulse * 0.28;
      if (end) {
        fruit.rotation.set(dance?.lean ?? 0, 0, dance?.roll ?? 0);
        fruit.scale.set(width, height * (1 + (dance?.stretch ?? 0)), depth);
        fruit.position.y = -BODY_Y * height;
        crown.rotation.set(dance ? Math.sin(visualTime * 5) * 0.028 : 0, 0, 0);
      }
      if (bursting && !setBurst.hidden) {
        const squash = setBurst.squash;
        fruit.scale.x *= 1 + 0.13 * squash;
        fruit.scale.y *= 1 - 0.21 * squash;
        fruit.scale.z *= 1 + 0.13 * squash;
      }
      if (aura) {
        aura.root.visible = !title && !defeated && !(bursting && setBurst.hidden);
        fruit.getWorldPosition(aura.root.position);
        fruit.getWorldQuaternion(aura.root.quaternion);
        aura.root.scale.copy(fruit.scale);
        updateAura(aura, visualTime, !root.visible, dance && holy ? victory.zoom : holy ? holyFocus : charge,
          !end && spinning);
      }
      if (root.visible) {
        const planted = grounded && !weakKo ? T.MathUtils.smoothstep(up.y, 0.67, 0.90) : 0;
        for (const [i, leg] of legs.entries()) {
          const angle = planted > 0 ? (fighter.arms[i].planted ? -0.13 : 0) + landing * 0.9
              + (motion ? (i ? -0.17 : 0.15) : 0)
            : 0.22 + Math.sin(i * Math.PI + visualTime * (heavy ? 4.5 : motion ? 11 : 8))
              * (fighter.phase === 'ready' ? 0.14 : 0.28) * (heavy ? 0.66 : 1);
          const heel = motion && fighter.phase === 'ready' ? (i ? 0.085 : 0.025)
            + 0.055 * Math.min(1, motion.speed / 3) * (1 + Math.sin(i * Math.PI + visualTime * 10)) : 0;
          poseLeg(leg, fruit, end ? dance?.legs[i] ?? 0 : angle, dance && position.y > BODY_Y * height + 0.07 ? 0 : planted, end ? 0 : heel);
        }
      }
      fighter.arms.forEach((physical, i) => {
        const visual = arms[i];
        visual.tube.visible = visual.fist.visible = !(bursting && setBurst.hidden) && (!title || fighter.id === 1);
        if (!visual.tube.visible) return;
        const anchor = physical.anchor;
        fruit.localToWorld(visual.points[0].set(anchor.x * 0.83 / width, BODY_Y + anchor.y / height, anchor.z / depth));
        const hand = dance?.arms[i].clone().applyQuaternion(root.quaternion).add(position);
        physical.links.forEach((part, j) => {
          const p = pose?.arms[i][j] ?? part.link.translation();
          const point = visual.points[j + 1].set(p.x, p.y, p.z);
          if (dance) {
            const t = (j + 1) / physical.links.length;
            visual.point.copy(visual.points[0]).lerp(hand, t);
            visual.point.y -= Math.sin(t * Math.PI) * dance.bend;
            point.lerp(visual.point, dance.entry);
            point.y = Math.max(0.22, point.y);
          }
        });
        if (replay?.rebegun) visual.wristReady = false;
        const wristLimit = replay || end || physical.phase === 'special'
          ? Infinity : fighter.stats.armTurnRate * (fighter.dash ? DASH_ATTACK.turn : 1);
        updateTube(visual, up, replay?.effectDt ?? fighterDt, wristLimit);
        visual.fist.scale.setScalar((end && !physical.impactLevel ? 1 : physical.fistScale) * visual.width);
        if (visual.impactInk) updateImpactGlove(visual, physical.impactLevel, physical.impactChangedAt, visualTime);
        if (holy) {
          const handCharge = physical.phase === 'extend' && !physical.wantsGrip && !physical.grip
            ? Math.sin(Math.PI * T.MathUtils.clamp(physical.extension / 0.55, 0, 1)) : 0;
          updateHolyGlove(visual, dance ? victory.zoom * 0.56 : defeated ? 0 : spinning ? 0.65 : handCharge, visualTime);
        }
      });
    }
    if (victory) {
      frameVictoryCamera(camera, victory);
      if (victory.beat !== undefined || victory.resultBeat) {
        const character = match.fighters[victory.winner].character.id;
        const at = victory.poses[victory.winner].position.clone();
        at.y = victory.resultBeat ? 1.15 : character === 'red-palun' ? 0.09 : 0.70;
        if (!victory.resultBeat && character === 'black-papo') {
          at.addScaledVector(victory.front, -0.32);
          effects.burst({ type: 'shadow-trail', point: at, direction: victory.front, strength: 0.78 });
        } else effects.burst({ type: 'victory', point: at, color: victory.color, strength: victory.resultBeat ? 1 : 0.44 });
      }
    } else if (replay) {
      if (replay.rebegun) {
        effects.reset();
        effects.burst(replay.hit);
      }
      if (setBurst) frameSetCamera(camera, replay, setBurst);
      else frameKnockoutCamera(camera, replay);
    } else if (title) {
      updateViewFov(camera);
      camera.position.set(1.24, 1.93, 1.90);
      camera.lookAt(-Math.min(camera.aspect * 1.29, 1.85), 1.31, -2.15);
    }
    fruitPieces.visible = Boolean(setBurst?.hidden);
    if (fruitPieces.visible) {
      const { particles, origin, age } = setBurst;
      for (const [i, piece] of pieces.entries()) {
        const particle = particles[i];
        piece.visible = Boolean(particle && age < particle.life);
        if (!piece.visible) continue;
        const { kind, color: tint, size, life } = particle;
        piece.geometry = pieceShapes[kind];
        piece.material.color.setHex(tint);
        piece.material.roughness = kind === 'juice' ? 0.24 : 0.76;
        setParticlePosition(piece.position, origin, particle, age * (0.64 + age * 0.48));
        const scale = size * (1 - T.MathUtils.smoothstep(age, life - 0.19, life));
        piece.scale.set(scale, scale * (kind === 'flesh' ? 0.83 : 1.72), scale * (kind === 'leaf' ? 0.34 : 0.9));
        piece.rotation.set(i + age * 5, i * 2.4 + age * 4, i * 0.7 + age * 6);
      }
    }
    const ko = knockoutDuration ? { elapsed: replay.elapsed, duration: knockoutDuration } : null;
    crowd.update(camera, match.time, ko, mobileDisplay.matches, reducedMotion.matches, match.fighters);
    effects.update(camera, setBurst ? dt : replay?.effectDt ?? dt);
    renderer.render(scene, camera);
    return blend;
  }
  return {
    clearEffects: effects.reset,
    timeStopOrigin(fighter, local) {
      if (fighter.id === local) return [50, 50];
      const point = fighterPosition(fighter).add(vec(0, 0.55, 0));
      const toSource = point.clone().sub(camera.position);
      const projected = point.project(camera);
      if (toSource.dot(camera.getWorldDirection(vec())) <= 0) {
        const side = toSource.applyQuaternion(camera.quaternion.clone().invert()).x;
        return [side < 0 ? 0 : 100, 50];
      }
      return [T.MathUtils.clamp((projected.x + 1) * 50, 0, 100), T.MathUtils.clamp((1 - projected.y) * 50, 0, 100)];
    },
    renderSpecial(fighter, intro, frame, reduced) { specialView.draw(renderer, camera, scene, fighter, intro, frame, reduced); },
    render, renderSelection, portrait, burst: effects.burst, crowdHit: crowd.react, crowdKO: crowd.knockout, reset() {
      combatCamera.reset();
      specialView.reset();
      fruitPieces.visible = false;
      effects.reset();
      crowd.reset();
      for (const model of playerModels.values()) {
        for (const arm of model.arms) arm.wristReady = false;
        if (model.motion) {
          model.motion.velocity.set(0, 0, 0);
          Object.assign(model.motion, { speed: 0, lean: 0, bank: 0, dip: 0, nextTrail: 0 });
          fadeShadow(model.shadowStyle, model.motion.parts, 0);
        }
      }
    },
  };
}
