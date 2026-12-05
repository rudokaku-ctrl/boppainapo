import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, Matrix4, PerspectiveCamera, Scene, Vector3 } from 'three';
import { createCrowd } from '../src/crowd.js';

const camera = new PerspectiveCamera(65, 1.5, 0.045, 65);
camera.position.set(0, 2.5, 3.4);
camera.lookAt(0, 1.3, -7);
const hit = { type: 'hit', at: 1, attackId: 17, attacker: 0, defender: 1,
  point: new Vector3(0, 1.3, -2), flightDirection: new Vector3(0, 0, -1), strength: 0.34 };

function display() {
  const scene = new Scene();
  const crowd = createCrowd(scene);
  const stands = scene.children[0].children;
  const poses = () => {
    const matrix = new Matrix4();
    const batch = stands[0].children[0];
    return Array.from({ length: batch.count }, (_, i) => {
      batch.getMatrixAt(i, matrix);
      return matrix.toArray();
    });
  };
  return { crowd, stands, poses, draw: (time, ko = null, fighters = [], mobile = false) => crowd.update(camera, time, ko, mobile, true, fighters) };
}

test('human spectators vary by outfit and react once, with more reacting to a strong flying hit', () => {
  const quiet = display(), light = display(), strong = display(), duplicate = display();
  const strongHit = { ...hit, launched: true, special: true, strength: 1 };
  light.crowd.react(hit, 1);
  strong.crowd.react(strongHit, 1);
  duplicate.crowd.react(strongHit, 1);
  duplicate.crowd.react({ ...strongHit, at: 1.3, point: new Vector3(2, 2, 2) }, 1.3);
  for (const display of [quiet, light, strong, duplicate]) display.draw(1.58);
  const batch = quiet.stands[0].children[0];
  const colors = new Set();
  const color = new Color();
  for (let i = 0; i < batch.count; i++) { batch.getColorAt(i, color); colors.add(color.getHex()); }
  assert.ok(colors.size >= 12);
  const baseline = quiet.poses();
  const changed = posed => posed.poses().filter((matrix, index) => matrix.join() !== baseline[index].join()).length;
  assert.ok(changed(light) > 0);
  assert.ok(changed(strong) > changed(light) * 1.4);
  assert.deepEqual(duplicate.poses(), strong.poses());
  const fighters = [null, { phase: 'launch', body: { translation: () => new Vector3(3, 2, -1) } }];
  strong.draw(1.58, null, fighters);
  assert.notDeepEqual(strong.poses(), duplicate.poses());
  quiet.draw(3.5);
  strong.draw(3.5);
  assert.deepEqual(strong.poses(), quiet.poses());
  quiet.draw(3.5, null, [], true);
  assert.ok(quiet.poses().length < baseline.length);
});

test('KO throws are timed once, bounded to the stands, and gone by the next set', () => {
  const { crowd, stands, draw } = display();
  const matrix = new Matrix4(), point = new Vector3();
  const count = () => stands.reduce((total, stand) => total + stand.children[2].count, 0);
  crowd.knockout(hit);
  crowd.knockout(hit);
  draw(1, { elapsed: 0, duration: 3.5 });
  assert.equal(count(), 0);
  draw(1, { elapsed: 1.45, duration: 3.5 });
  assert.ok(count() >= 40 && count() <= 60);
  for (const stand of stands) {
    const [, , fruit, leaves] = stand.children;
    assert.equal(leaves.count, fruit.count * 4);
    for (let i = 0; i < fruit.count; i++) {
      fruit.getMatrixAt(i, matrix);
      point.setFromMatrixPosition(matrix);
      assert.ok(Math.abs(point.x) < 8.1 && point.z < -7.9 && point.y > 1.6 && point.y < 5.1);
    }
  }
  draw(1, { elapsed: 3.5, duration: 3.5 });
  assert.equal(count(), 0);
  crowd.reset();
  draw(0);
  assert.equal(count(), 0);
});
