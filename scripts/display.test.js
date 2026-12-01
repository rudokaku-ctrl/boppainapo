import assert from 'node:assert/strict';
import test from 'node:test';
import { createDisplay } from '../src/display.js';

test('mobile requests fullscreen on the game element, then locks landscape; exit releases both', async () => {
  const calls = [];
  const doc = { async exitFullscreen() { calls.push('exit'); doc.fullscreenElement = null; } };
  const element = { async requestFullscreen() { calls.push('fullscreen'); doc.fullscreenElement = element; } };
  const orientation = { async lock(value) { calls.push(value); }, unlock() { calls.push('unlock'); } };
  const storage = { getItem: () => 'window', setItem: (key, value) => calls.push(value) };
  const display = createDisplay(element, doc, orientation, storage);
  assert.equal(display.preferred, false);
  display.prefer(true);
  assert.equal(await display.enter(true), true);
  assert.equal(await display.exit(), true);
  assert.deepEqual(calls, ['full', 'fullscreen', 'landscape', 'unlock', 'exit']);
});

test('denied or absent browser features leave a playable viewport and keep the display preference', async () => {
  const denied = () => { throw new Error('not supported'); };
  const display = createDisplay({ requestFullscreen: denied }, {}, { lock: denied, unlock: denied },
    { getItem: denied, setItem: denied });
  assert.equal(display.preferred, true);
  assert.equal(await display.enter(true), false);
  assert.equal(await display.exit(), true);
  display.prefer(false);
  assert.equal(display.preferred, false);
  const browser = createDisplay({}, {}, {}, {});
  assert.equal(await browser.enter(true), false);
});
