import assert from 'node:assert/strict';
import test from 'node:test';
import { NearestFilter, PerspectiveCamera, Scene, Vector3 } from 'three';
import { createEffects } from '../src/effects.js';

test('floor, combat and wall effects use sharp pooled billboards and expire', () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
  try {
    const scene = new Scene();
    const effects = createEffects(scene);
    const sprites = [...scene.children];
    const camera = new PerspectiveCamera(60, 1.5);
    const point = new Vector3(0, 0, -3);
    const direction = new Vector3(1, -1, 0).normalize();
    for (const [type, attack, phase] of [
      ['floor'], ['slide'], ['swing', 'jab'], ['swing', 'hook'], ['swing', 'slam'], ['swing', 'spin'],
      ['guard'], ['hit', 'hook'], ['flight'], ['wall'], ['special', 'impact'], ['shadow-trail'],
      ['shadow-vanish'], ['special', 'teleport', 'warp'], ['dash-start'], ['dash-trail'],
      ['dash-punch-start'], ['dash-punch-trail'], ['clash'], ['guard-break'],
    ]) {
      effects.reset();
      effects.burst({ type, attack, phase, point, direction, color: 0xffe9a2, strength: 0.8, hard: true, launched: true });
      const visible = sprites.filter(sprite => sprite.visible);
      assert.ok(visible.length > 0, type);
      if (type === 'dash-punch-trail') assert.equal(new Set(visible.map(sprite => sprite.material.color.getHex())).size, 6);
      assert.ok(visible.every(sprite => sprite.isSprite && sprite.material.map.magFilter === NearestFilter));
      effects.update(camera, 0.05);
      assert.ok(visible.every(sprite => Number.isFinite(sprite.material.rotation)));
      effects.update(camera, 0.5);
      assert.ok(sprites.every(sprite => !sprite.visible));
    }
    for (let i = 0; i < 100; i++) effects.burst({ type: 'wall', point, direction, strength: 1 });
    assert.ok(sprites.length < 100);
    assert.deepEqual(scene.children, sprites);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});
