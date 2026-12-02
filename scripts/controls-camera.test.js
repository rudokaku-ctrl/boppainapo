import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, PerspectiveCamera, Quaternion, Raycaster, Vector3 } from 'three';
import { clampViewPitch, GAME_KEYS, readControls } from '../src/input.js';
import { createCombatCamera } from '../src/camera.js';
import { fighterPosition, newMatch, preparePhysics, RING, STEP } from '../src/physics.js';
import { centerAimDirection } from '../src/aim.js';
import { createTouchInput } from '../src/touch.js';

await preparePhysics();

test('screen-center aiming matches the camera at desktop and phone sizes', () => {
  const camera = new PerspectiveCamera();
  const ray = new Raycaster();
  const yaw = -0.81, pitch = 0.26;
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.updateMatrixWorld(true);
  for (const [fov, aspect] of [[74, 16 / 9], [55, 20 / 9], [88, 4 / 3]]) {
    camera.fov = fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    ray.setFromCamera({ x: 0, y: 0 }, camera);
    assert.ok(ray.ray.direction.distanceTo(centerAimDirection(yaw, pitch)) < 1e-9);
  }
});

test('the same aim and arm feed produce the same shot for a swipe and keyboard controls', () => {
  const touch = createTouchInput();
  touch.begin(1, 'look', 240, 120);
  touch.move(1, 305, 94);
  const swipe = touch.consumeLook();
  touch.begin(2, 'right', 590, 250);
  const yaw = -swipe.x * 0.006;
  const pitch = clampViewPitch(-swipe.y * 0.005);
  const directions = [];
  for (const controls of [{ yaw, pitch, held: touch.held() }, readControls(new Set(['KeyD']), [false, false], yaw, pitch)]) {
    const match = newMatch(Math.random, { practice: true });
    try {
      for (let i = 0; i < 54; i++) match.step({ yaw, pitch, held: [false, false] }, false);
      match.step(controls, false);
      directions.push(match.fighters[0].arms[1].strikeDirection);
    } finally { match.free(); }
  }
  assert.ok(directions[0].distanceTo(directions[1]) < 1e-9);
});

test('W/S are unbound, Space is reserved for special activation, and keyboard or mouse can hold each arm open', () => {
  const keys = new Set(['KeyW', 'Space', 'KeyA', 'KeyD']);
  const buttons = [true, true];
  const read = () => readControls(keys, buttons, 0, 0);
  assert.deepEqual(read(), { held: [true, true], yaw: 0, pitch: 0 });
  keys.delete('KeyA');
  buttons[1] = false;
  assert.deepEqual(read().held, [true, true]);
  buttons[0] = false;
  keys.delete('KeyD');
  assert.deepEqual(read().held, [false, false]);
  assert.equal(GAME_KEYS.has('KeyW'), false);
  assert.equal(GAME_KEYS.has('KeyS'), false);
  assert.equal(GAME_KEYS.has('Space'), true);
  keys.add('KeyS');
  assert.deepEqual(read(), { held: [false, false], yaw: 0, pitch: 0 });
});

test('landing from a physical fall sways the leaves and squashes the body', () => {
  const match = newMatch();
  const [player] = match.fighters;
  const bodies = [player.body, ...player.arms.flatMap(arm => arm.links.map(part => part.link))];
  try {
    for (const body of bodies) {
      const { x, y, z } = body.translation();
      body.setTranslation({ x, y: y + 0.85, z }, true);
    }
    const controls = { yaw: 0, pitch: 0, held: [false, false] };
    match.step(controls, false);
    assert.equal(player.grounded, false);
    for (let i = 0; i < 150 && !player.grounded; i++) match.step(controls, false);
    assert.equal(player.grounded, true);
    assert.ok(player.leafVelocity.length() > 0.25);
    assert.ok(player.landing > 0.04);
  } finally {
    match.free();
  }
});

test('a corner knockback tracks without spinning and blends back to the original view', () => {
  const playCamera = createCombatCamera();
  const camera = new PerspectiveCamera(63, 1.5, 0.045, 65);
  const fighter = (x, y, z) => ({ phase: 'ready', body: { translation: () => ({ x, y, z }) } });
  const player = fighter(RING - 0.45, 0.86, RING - 0.45);
  const cpu = fighter(2.4, 0.86, 1.6);
  const input = { yaw: 0.40, pitch: 0.08 };
  const frame = () => playCamera.update(camera, player, cpu, input, STEP, 0, 0);
  const sceneProjection = camera.projectionMatrix.elements[5];
  assert.equal(frame(), 0);
  assert.equal(camera.fov, 74);
  assert.ok(camera.projectionMatrix.elements[5] < sceneProjection);
  player.phase = 'launch';
  player.knockback = { origin: fighterPosition(player), large: true };
  const firstBlend = frame();
  assert.ok(firstBlend > 0 && firstBlend < 0.07);
  assert.ok(camera.fov > 63 && camera.fov < 74);
  for (let i = 0; i < 35; i++) frame();
  assert.equal(frame(), 1);
  assert.equal(camera.fov, 63);
  assert.ok(Math.abs(camera.position.x) < RING && Math.abs(camera.position.z) < RING && camera.position.y > 2);
  camera.updateMatrixWorld();
  for (const actor of [player, cpu]) {
    const center = fighterPosition(actor).add(new Vector3(0, 0.38, 0)).project(camera);
    assert.ok(Math.abs(center.x) < 1 && Math.abs(center.y) < 1 && center.z < 1);
  }
  player.phase = 'recover';
  assert.ok(frame() < 1);
  player.phase = 'ready';
  assert.ok(frame() < 1);
  for (let i = 0; i < 48; i++) frame();
  assert.equal(frame(), 0);
  assert.equal(camera.fov, 74);
  assert.ok(camera.position.distanceTo(fighterPosition(player).add(new Vector3(0, 1.045, 0))) < 0.15);
  const firstPerson = new Quaternion().setFromEuler(new Euler(input.pitch, input.yaw, 0, 'YXZ'));
  assert.ok(camera.quaternion.angleTo(firstPerson) < 0.001);
});

test('a small knockback or an ordinary fall keeps the first-person framing until the threshold is crossed', () => {
  const playCamera = createCombatCamera();
  const camera = new PerspectiveCamera(63, 1.5, 0.045, 65);
  const position = new Vector3(0, 0.8, 0);
  const player = { phase: 'recover', body: { translation: () => position } };
  const frame = (shake = 0) => playCamera.update(camera, player, undefined, { yaw: 0, pitch: 0 }, STEP, 0, shake);
  assert.equal(frame(), 0);
  player.phase = 'launch';
  player.knockback = { origin: position.clone(), large: false };
  position.set(0.25, 1.1, 0.3);
  assert.equal(frame(1), 0);
  assert.equal(camera.fov, 74);
  assert.ok(camera.position.distanceTo(new Vector3(0.25, 2.145, 0.3)) < 0.001);
  player.knockback.large = true;
  assert.ok(frame() > 0);
  for (let i = 0; i < 35; i++) frame();
  assert.equal(frame(), 1);
  player.phase = 'recover';
  position.set(0, 0.8, 0);
  for (let i = 0; i < 48; i++) frame();
  assert.equal(frame(), 0);
  assert.ok(camera.position.distanceTo(new Vector3(0, 1.845, 0)) < 0.001);
});

test('the first person camera can face straight down without flipping past the floor', () => {
  const view = createCombatCamera();
  const camera = new PerspectiveCamera();
  const player = { phase: 'ready', body: { translation: () => ({ x: 0, y: 0.86, z: 0 }) } };
  const controls = { yaw: 1.4, pitch: clampViewPitch(-5) };
  const downward = new Vector3(0, -1, 0);
  for (const shake of [0, 1]) {
    view.update(camera, player, undefined, controls, STEP, 3 * Math.PI / 126, shake);
    assert.ok(camera.getWorldDirection(new Vector3()).distanceTo(downward) < 1e-9);
  }
  controls.pitch = clampViewPitch(controls.pitch + 0.2);
  view.update(camera, player, undefined, controls, STEP, 0, 0);
  assert.ok(camera.getWorldDirection(new Vector3()).y > -1);
});

test('the first person camera caps upward tilt at 30 degrees even when shaken', () => {
  const view = createCombatCamera();
  const camera = new PerspectiveCamera();
  const player = { phase: 'ready', body: { translation: () => ({ x: 0, y: 0.86, z: 0 }) } };
  assert.equal(clampViewPitch(6), Math.PI / 6);
  assert.equal(clampViewPitch(0.25), 0.25);

  for (const yaw of [0, Math.PI / 2]) {
    view.update(camera, player, undefined, { yaw, pitch: clampViewPitch(6) }, STEP, Math.PI / 126, 1);
    const direction = camera.getWorldDirection(new Vector3());
    assert.ok(Math.abs(direction.y - 0.5) < 1e-9);
    assert.ok(Math.abs(Math.atan2(-direction.x, -direction.z) - yaw) < 1e-9);
  }
});
