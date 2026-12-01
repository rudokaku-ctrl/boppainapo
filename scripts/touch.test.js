import assert from 'node:assert/strict';
import test from 'node:test';
import { createTouchInput } from '../src/touch.js';

test('both arms, center look and jump can be held; ending one finger leaves the others active', () => {
  const input = createTouchInput();
  assert.ok(input.begin(71, 'left', 11, 100));
  assert.ok(input.begin(72, 'right', 700, 100));
  assert.ok(input.begin(74, 'look', 310, 50));
  assert.ok(input.begin(75, 'jump', 340, 220));
  assert.equal(input.begin(76, 'move', 250, 215), false);

  input.move(72, 650, 82);
  assert.deepEqual(input.state(), { held: [true, true], jumping: true });
  assert.deepEqual(input.consumeLook(), { x: -50, y: -18 });
  assert.equal(input.consumeJump(), true);
  assert.equal(input.consumeJump(), false);

  input.end(72);
  input.move(74, 324, 32);
  assert.deepEqual(input.state(), { held: [true, false], jumping: true });
  assert.deepEqual(input.consumeLook(), { x: 14, y: -18 });
  input.end(75);
  assert.equal(input.state().jumping, false);
});

test('swipes apply only each finger’s travel and a stationary hold does not turn the camera', () => {
  const input = createTouchInput();
  input.begin(1, 'right', 600, 110);
  input.move(1, 621, 102);
  input.move(1, 629, 93);
  assert.deepEqual(input.consumeLook(), { x: 29, y: -17 });
  input.move(1, 629, 93);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  input.begin(3, 'left', 20, 100);
  input.move(3, 25, 105);
  input.move(1, 645, 108);
  assert.deepEqual(input.consumeLook(), { x: 16, y: 15 });
  input.move(1, 635, 110);
  input.end(1, true);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  assert.deepEqual(input.state().held, [true, false]);
});

test('knockback suppresses inputs and rotating clears captured fingers and pending deltas', () => {
  const input = createTouchInput();
  input.begin(1, 'right', 600, 110);
  input.begin(3, 'jump', 320, 235);
  input.move(1, 630, 145);
  input.setLocked(true);
  assert.equal(input.begin(4, 'left', 10, 80), false);
  assert.deepEqual(input.state(), { held: [false, false], jumping: false });
  assert.equal(input.consumeJump(), false);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  input.end(3);
  input.move(1, 680, 160);
  input.setLocked(false);
  assert.deepEqual(input.state(), { held: [false, true], jumping: false });
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  input.move(1, 695, 165);
  assert.deepEqual(input.consumeLook(), { x: 15, y: 5 });
  input.begin(5, 'jump', 320, 235);
  input.end(5, true);
  assert.equal(input.consumeJump(), false);
  input.move(1, 723, 147);
  input.clear();
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  assert.deepEqual(input.state(), { held: [false, false], jumping: false });
});
