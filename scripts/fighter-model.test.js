import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Scene, Vector3 } from 'three';
import { armMesh, fadeShadow, pineapple, poseHolyFace, poseLeg, poseShadow, updateAura, updateHolyGlove, updateTube } from '../src/fighter-model.js';
import { CHARACTERS } from '../src/characters.js';

test('straight arm keeps its facets aligned from shoulder to wrist', () => {
  const arm = armMesh(new Scene(), 0, 1);
  for (const [i, point] of arm.points.entries()) point.set(0, 0, -i * 0.25);
  updateTube(arm);

  const positions = arm.tube.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i += 10) {
    assert.ok(Math.abs(positions.getX(i)) < 1e-6);
    assert.ok(positions.getY(i) > 0);
  }
  assert.ok(arm.fist.position.equals(arm.points.at(-1)));
});

test('steep and folded arm poses preserve a valid tube and wrist orientation', () => {
  const arm = armMesh(new Scene(), 0, -1);
  for (const [i, point] of arm.points.entries()) point.set(0, -i * 0.23, 0);
  updateTube(arm);
  const facing = new Vector3(0, 0, -1).applyQuaternion(arm.fist.quaternion);
  assert.ok(facing.distanceTo(new Vector3(0, -1, 0)) < 1e-6);

  arm.points[3].copy(arm.points[2]);
  arm.points[4].copy(arm.points[1]);
  updateTube(arm, new Vector3(0, 1, 0), 1 / 60);
  assert.ok(arm.positions.every(Number.isFinite));
  assert.ok(arm.tube.geometry.attributes.normal.array.every(Number.isFinite));
  assert.ok(arm.fist.quaternion.toArray().every(Number.isFinite));
});

test('the rendered fist follows the physics tip but cannot instantly turn at the wrist', () => {
  const arm = armMesh(new Scene(), 0, 1);
  const up = new Vector3(0, 1, 0);
  for (const [i, p] of arm.points.entries()) p.set(0, 0, -i * 0.25);
  updateTube(arm);
  const before = arm.fist.quaternion.clone();
  for (const [i, p] of arm.points.entries()) p.set(i * 0.25, 0, 0);
  updateTube(arm, up, 1 / 60, 9);
  assert.ok(Math.abs(before.angleTo(arm.fist.quaternion) - 9 / 60) < 1e-8);
  assert.ok(arm.fist.position.equals(arm.points.at(-1)));
  for (let i = 0; i < 60; i++) updateTube(arm, up, 1 / 60, 9);
  assert.ok(new Vector3(0, 0, -1).applyQuaternion(arm.fist.quaternion).x > 0.999);
});

test('planted shoes keep their soles on the floor during body tilt', () => {
  const { root, fruit, legs } = pineapple(new Scene(), 0);
  root.position.set(3, 0.15, -2);
  root.rotation.y = 0.35;
  fruit.rotation.x = -0.27;
  fruit.rotation.z = 0.14;

  for (const leg of legs) {
    poseLeg(leg, fruit, 0.19, 1);
    const sole = leg.shoe.localToWorld(new Vector3(0, 0, -0.054));
    const toe = leg.shoe.localToWorld(new Vector3(0, 0, -0.275));
    assert.ok(Math.abs(sole.y - 0.006) < 1e-6);
    assert.ok(Math.abs(toe.y - sole.y) < 1e-6);
  }
});

test('Green Pple has a taller, narrower silhouette with bands that follow the arm mesh', () => {
  const [yellow, green] = CHARACTERS;
  const models = [yellow, green].map(({ palette, stats }) => {
    const scene = new Scene();
    const model = pineapple(scene, palette);
    model.fruit.scale.set(...stats.size);
    return { ...model, arm: armMesh(scene, palette, 1, stats.armWidth) };
  });
  const dimensions = models.map(({ root }) => new Box3().setFromObject(root).getSize(new Vector3()));
  assert.ok(dimensions[1].y > dimensions[0].y * 1.17);
  assert.ok(dimensions[1].x < dimensions[0].x);
  assert.equal(models[0].arm.tube.geometry.hasAttribute('color'), false);
  const arm = models[1].arm;
  const bands = arm.tube.geometry.getAttribute('color');
  assert.equal(bands.count, arm.tube.geometry.getAttribute('position').count);
  assert.notEqual(bands.getY(0), bands.getY(90));
  for (const [i, point] of arm.points.entries()) point.set(0.06 * i, -0.13 * i, -0.21 * i);
  updateTube(arm);
  assert.ok(arm.fist.position.equals(arm.points.at(-1)));
  assert.ok(arm.positions.every(Number.isFinite));
});

test('Red Palun has a wider stance and keeps its armored fists on the simulated arm tips', () => {
  const [yellow, , red] = CHARACTERS;
  const models = [yellow, red].map(({ palette, stats }) => {
    const scene = new Scene();
    const model = pineapple(scene, palette);
    model.fruit.scale.set(...stats.size);
    return { ...model, arm: armMesh(scene, palette, 1, stats.armWidth) };
  });
  const [standard, heavy] = models;
  const torsoWidth = ({ root }) => new Box3().setFromObject(root).getSize(new Vector3()).x;
  assert.ok(torsoWidth(heavy) > 1.3 * torsoWidth(standard));
  assert.ok(heavy.legs[0].hip.distanceTo(heavy.legs[1].hip) > standard.legs[0].hip.distanceTo(standard.legs[1].hip));
  const width = ({ fist }) => new Box3().setFromObject(fist).getSize(new Vector3()).x;
  assert.ok(width(heavy.arm) > width(standard.arm));
  for (const [i, point] of heavy.arm.points.entries()) point.set(0.12 * i, -0.08 * i, -0.23 * i);
  updateTube(heavy.arm);
  assert.ok(heavy.arm.fist.position.equals(heavy.arm.points.at(-1)));
  assert.ok(heavy.arm.positions.every(Number.isFinite));
});

test('Black Papo can dissolve and reassemble without changing another fighter or moving the glove', () => {
  const [yellow, , , black] = CHARACTERS;
  const scene = new Scene();
  const standard = pineapple(scene, yellow.palette);
  const model = pineapple(scene, black.palette);
  const arm = armMesh(scene, black.palette, 1, black.stats.armWidth);
  const materials = [model.fruit.children[0].material, arm.tube.material];
  const roots = [model.root, arm.tube, arm.fist];
  for (const [i, point] of arm.points.entries()) point.set(i * 0.06, 1 - i * 0.11, -i * 0.16);
  updateTube(arm);
  const idleRadius = Math.hypot(model.aura.motes[0].position.x, model.aura.motes[0].position.z);
  updateAura(model.aura, 0, false, 1);
  poseShadow(model.shadowStyle, 0.6, 1, 0.5, 1);
  assert.ok(Math.hypot(model.aura.motes[0].position.x, model.aura.motes[0].position.z) < idleRadius);
  assert.ok(model.shadowStyle.iris.emissiveIntensity > 1);
  fadeShadow(model.shadowStyle, roots, 0.85);
  assert.notEqual(model.fruit.children[0].material, materials[0]);
  assert.equal(standard.fruit.children[0].material, materials[0]);
  assert.equal(materials[0].opacity, 1);
  assert.ok(arm.tube.material.alphaHash);
  assert.ok(arm.fist.position.equals(arm.points.at(-1)));
  fadeShadow(model.shadowStyle, roots, 0);
  assert.equal(model.fruit.children[0].material, materials[0]);
  assert.equal(arm.tube.material, materials[1]);
});

test('White Nappoi keeps its glowing glove on the arm tip and its halo clear of the first-person view', () => {
  const character = CHARACTERS.find(({ id }) => id === 'white-nappoi');
  const scene = new Scene();
  const { crown, aura, eyes, brows } = pineapple(scene, character.palette);
  assert.ok(aura.halo.position.y > new Box3().setFromObject(crown).max.y);
  poseHolyFace(eyes, brows, 1);
  assert.ok(eyes.every(eye => eye.scale.y < 1));
  poseHolyFace(eyes, brows, 0);
  assert.ok(eyes.every(eye => eye.scale.y === 1));
  updateAura(aura, 0.25, true, 1, true);
  assert.equal(aura.halo.visible, false);
  assert.ok(aura.arcs.every(arc => arc.visible));

  const arm = armMesh(scene, character.palette, 1, character.stats.armWidth);
  for (const [i, point] of arm.points.entries()) point.set(i * 0.12, 1, -i * 0.09);
  updateTube(arm);
  updateHolyGlove(arm, 0.65, 0.25);
  assert.equal(arm.chargeLight.visible, true);
  assert.ok(arm.fist.position.equals(arm.points.at(-1)));
  updateHolyGlove(arm, 0, 0.5);
  assert.equal(arm.chargeLight.visible, false);
});
