import assert from 'node:assert/strict';
import test from 'node:test';
import { bindTouchPad, createTouchInput, createTouchSensitivity } from '../src/touch.js';

test('touch view sensitivity keeps the default, saves valid choices and works without storage', () => {
  let saved = '25';
  const storage = { getItem: () => saved, setItem: (_key, value) => { saved = value; } };
  const preference = createTouchSensitivity(storage);
  assert.equal(preference.percent, 100);
  preference.set(175);
  preference.set(NaN);
  preference.set(205);
  assert.equal(createTouchSensitivity(storage).percent, 175);
  const unavailable = createTouchSensitivity({
    getItem() { throw new Error('Storage disabled'); },
    setItem() { throw new Error('Storage disabled'); },
  });
  assert.equal(unavailable.percent, 100);
  unavailable.set(50);
  assert.equal(unavailable.percent, 50);
});

test('arm drags keep their initial glove held after leaving the button', () => {
  const input = createTouchInput();
  assert.ok(input.begin(71, 'left', 11, 100));
  assert.ok(input.begin(72, 'right', 700, 100));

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

test('touch surface routes a drag outside the buttons to look only', () => {
  const surfaceEvents = new Map();
  const windowEvents = new Map();
  const input = createTouchInput();
  const captures = [];
  const surface = {
    querySelector: () => null,
    addEventListener: (type, handle) => surfaceEvents.set(type, handle),
    setPointerCapture: id => captures.push(id),
  };
  const previousWindow = globalThis.window;
  try {
    globalThis.window = { addEventListener: (type, handle) => windowEvents.set(type, handle) };
    bindTouchPad(surface, input, () => true);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  const blank = { closest: () => null };
  const left = { closest: () => ({ dataset: { touchRole: 'left' } }) };
  const point = (id, target, x, y) => ({
    pointerType: 'touch', pointerId: id, target, clientX: x, clientY: y, preventDefault() {},
  });

  surfaceEvents.get('pointerdown')(point(1, blank, 200, 150));
  windowEvents.get('pointermove')(point(1, left, 55, 240));
  assert.deepEqual(captures, [1]);
  assert.deepEqual(input.held(), [false, false]);
  assert.deepEqual(input.consumeLook(), { x: -145, y: 90 });

  surfaceEvents.get('pointerdown')(point(2, left, 55, 240));
  windowEvents.get('pointermove')(point(2, blank, 200, 180));
  assert.deepEqual(input.held(), [true, false]);
  assert.deepEqual(input.consumeLook(), { x: 145, y: -60 });
  windowEvents.get('pointerup')(point(1, left, 55, 240));
  assert.deepEqual(input.held(), [true, false]);
  windowEvents.get('pointerup')(point(2, blank, 200, 180));
  assert.deepEqual(input.held(), [false, false]);
});
