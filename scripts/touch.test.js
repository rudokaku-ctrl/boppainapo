import assert from 'node:assert/strict';
import test from 'node:test';
import { createTouchInput } from '../src/touch.js';

test('only glove touches start controls; a captured finger can drag across the canvas', () => {
  const input = createTouchInput();
  assert.ok(input.begin(71, 'left', 11, 100));
  assert.ok(input.begin(72, 'right', 700, 100));
  assert.equal(input.begin(74, 'look', 310, 50), false);
  input.move(74, 324, 32);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });

  input.move(72, 330, 82);
  assert.deepEqual(input.held(), [true, true]);
  assert.deepEqual(input.consumeLook(), { x: -370, y: -18 });

  input.end(72);
  input.move(71, 290, 74);
  assert.deepEqual(input.held(), [true, false]);
  assert.deepEqual(input.consumeLook(), { x: 279, y: -26 });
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
  assert.deepEqual(input.held(), [true, false]);
});

test('knockback suppresses inputs and rotating clears captured fingers and pending deltas', () => {
  const input = createTouchInput();
  input.begin(1, 'right', 600, 110);
  input.move(1, 630, 145);
  input.setLocked(true);
  assert.equal(input.begin(4, 'left', 10, 80), false);
  assert.deepEqual(input.held(), [false, false]);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  input.move(1, 680, 160);
  input.setLocked(false);
  assert.deepEqual(input.held(), [false, true]);
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  input.move(1, 695, 165);
  assert.deepEqual(input.consumeLook(), { x: 15, y: 5 });
  input.move(1, 723, 147);
  input.clear();
  assert.deepEqual(input.consumeLook(), { x: 0, y: 0 });
  assert.deepEqual(input.held(), [false, false]);
});
