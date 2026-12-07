import { CanvasTexture, NearestFilter, Sprite, SpriteMaterial, Vector3 } from 'three';

const SIZE = 24;
const RAINBOW = [0xff526d, 0xffa350, 0xffec65, 0x74ec77, 0x57baff, 0xb48aff];

function pixelTexture(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 11.5);
      const dy = Math.abs(y - 11.5);
      const r = Math.hypot(dx, dy);
      const lit = kind === 'star' ? (dx + dy < 6 || (Math.min(dx, dy) < 2 && dx + dy < 11))
        : kind === 'ring' ? r >= 8 && r < 10.7 && !(dx < 2 && dy > 8)
        : kind === 'crack' ? r < 11 && (Math.abs(x - (y < 11 ? 13 - y * 0.32 : 10 + (y - 11) * 0.42)) < 0.9
          || Math.abs(y - (x < 11 ? 6 + x * 0.43 : 11 - (x - 11) * 0.34)) < 0.9)
        : kind === 'line' ? dx < 10 && dy < 2.1 - dx * 0.13
        : kind === 'dust' ? (dx < 6 && dy < 4) || (Math.abs(x - 7) < 4 && Math.abs(y - 8) < 3)
          || (Math.abs(x - 18) < 2 && Math.abs(y - 12) < 2)
        : dx < 3 && dy < 3;
      if (lit) ctx.fillRect(x, y, 1, 1);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.magFilter = texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

export function createEffects(scene) {
  const maps = Object.fromEntries(['star', 'ring', 'line', 'dust', 'pixel', 'crack'].map(kind => [kind, pixelTexture(kind)]));
  const pool = Array.from({ length: 88 }, () => {
    const sprite = new Sprite(new SpriteMaterial({ map: maps.pixel, transparent: true, depthWrite: false, toneMapped: false }));
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, velocity: new Vector3(), heading: new Vector3(), life: 0 };
  });
  const ahead = new Vector3();
  const screenPoint = new Vector3();
  const spread = new Vector3();
  const still = new Vector3();
  let cursor = 0;

  function emit(kind, position, color, size, life, velocity, heading = null) {
    const p = pool[cursor];
    cursor = (cursor + 1) % pool.length;
    Object.assign(p, { kind, size, life, duration: life });
    p.velocity.set(0, 0, 0).add(velocity);
    p.heading.set(0, 0, 0);
    if (heading) p.heading.copy(heading);
    p.sprite.position.copy(position);
    p.sprite.scale.setScalar(size);
    p.sprite.material.map = maps[kind];
    p.sprite.material.color.setHex(color);
    p.sprite.material.opacity = 1;
    p.sprite.material.rotation = 0;
    p.sprite.visible = true;
  }

  function burst({ type, point, strength, attack, direction, hard, launched, blocked, heavy, phase, shadow, color: accent }) {
    const travel = direction ?? still;
    if (type === 'guard-break') {
      emit('ring', point, 0x9ef5ff, 1.34, 0.26, still);
      emit('crack', point, 0xfffcda, 1.15, 0.19, still);
      const side = new Vector3(travel.z, 0, -travel.x);
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5;
        spread.copy(side).multiplyScalar(Math.cos(angle) * 3.4).addScaledVector(travel, 0.5);
        spread.y = Math.sin(angle) * 2.9;
        emit(i % 3 === 0 ? 'star' : 'pixel', point, i % 2 ? 0x78def6 : 0xffce70, 0.33, 0.22, spread);
      }
      return;
    }
    if (type === 'dash-punch-start' || type === 'dash-punch-trail') {
      if (type === 'dash-punch-start') emit('star', point, 0xfff9df, 0.28, 0.12, still);
      RAINBOW.forEach((color, i) => {
        const at = point.clone().addScaledVector(travel, -i * (0.036 + strength * 0.036));
        emit(i % 2 ? 'pixel' : 'line', at, color, 0.13 + strength * 0.15, 0.13 + i * 0.012, still, travel);
      });
      return;
    }
    if (type === 'clash') {
      emit('ring', point, accent, 1.38, 0.27, still);
      emit('star', point, 0xffffff, 1.02, 0.17, still);
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        spread.set(3.1 * Math.cos(angle), 2 * Math.sin(angle), 2.7 * Math.sin(angle + 0.6));
        emit(i % 2 ? 'pixel' : 'line', point, i % 3 ? accent : 0xffffff,
          0.34, 0.17 + 0.014 * i, spread, spread);
      }
      return;
    }
    if (type === 'dash-start' || type === 'dash-trail') {
      const start = type === 'dash-start';
      const color = accent ?? 0xffe57f;
      if (start) {
        emit('ring', point, color, 0.72 + strength * 0.48, 0.23, still);
        emit('star', point, 0xfff7dd, 0.45, 0.10, still);
      }
      const count = start ? 6 : 2;
      const right = new Vector3().crossVectors(travel, new Vector3(0, 1, 0)).normalize();
      for (let i = 0; i < count; i++) {
        const width = (i % 2 ? -1 : 1) * (0.13 + i * 0.075);
        const streak = point.clone().addScaledVector(right, width).addScaledVector(travel, -i * 0.04);
        streak.y += (i % 3 - 1) * 0.17;
        spread.copy(travel).multiplyScalar(start ? -1.5 : -0.65).addScaledVector(right, width * 1.65);
        emit(i % 3 === 2 ? 'pixel' : 'line', streak, i % 3 === 1 ? 0xfff6d4 : color,
          0.28 + strength * 0.35, start ? 0.21 : 0.15, spread, travel);
      }
      if (travel.y > 0.34) {
        const below = point.clone().addScaledVector(travel, -0.45);
        emit('pixel', below, color, 0.23, 0.21, spread.copy(travel).multiplyScalar(2.1));
      }
      return;
    }
    if (type === 'victory') {
      emit('ring', point, accent, 0.52 + strength * 1.24, 0.29, still);
      for (let i = 0; i < (strength >= 1 ? 9 : 5); i++) {
        const angle = i * 2.4;
        spread.set(Math.cos(angle) * 2.2, 0.55 + i % 3 * 0.61, Math.sin(angle) * 2.2);
        emit(i % 2 ? 'star' : 'pixel', point, accent, 0.23 + 0.13 * strength, 0.25 + i % 3 * 0.05, spread);
      }
      return;
    }
    if (type === 'shadow-trail' || (type === 'swing' && shadow)) {
      emit('line', point, 0x8855cf, 0.38 + strength * 0.65, 0.13, still, travel);
      emit('dust', point, 0x493062, 0.23 + strength * 0.48, 0.16, spread.copy(travel).multiplyScalar(-1.8));
      if (type === 'shadow-trail') return;
    }
    if (type === 'shadow-vanish' || (type === 'special' && attack === 'teleport' && phase === 'warp')) {
      const arriving = type === 'special';
      emit('ring', point, 0xa971ff, 1.40, 0.27, still);
      for (let i = 0; i < 12; i++) {
        const angle = i * 2.4;
        const height = (i % 6 - 2.5) * 0.18;
        const radial = spread.set(Math.cos(angle) * 0.64, height, Math.sin(angle) * 0.64);
        const particle = point.clone().addScaledVector(radial, arriving ? 1.10 : 0.24);
        emit(i % 4 ? 'pixel' : 'dust', particle, i % 2 ? 0xb777ff : 0x321b52,
          0.28 + i % 3 * 0.11, 0.19 + i % 4 * 0.025, radial.multiplyScalar(arriving ? -3.9 : 6.6));
      }
      return;
    }
    const heat = { hook: 0x75f5ff, slam: 0xffab69, impact: 0xffca55, tackle: 0xff8755,
      spin: 0xffedaa, teleport: 0x7645b8, fly: 0x87fbd3 }[attack] ?? 0xffdf65;
    if (type === 'special') {
      const color = heat;
      emit('ring', point, color, 0.68 + strength * 1.10, 0.30, still);
      emit('star', point, 0xfff9d8, 0.45 + strength * 0.54, 0.19, still);
      for (let i = 0; i < 5; i++) {
        spread.set(Math.cos(i * 1.26), 0.5, Math.sin(i * 1.26)).multiplyScalar(2 * strength);
        emit('pixel', point, color, 0.31, 0.19 + i * 0.015, spread);
      }
      return;
    }
    if (type === 'swing' || type === 'flight') {
      const flight = type === 'flight';
      const color = flight ? 0xfff18b : heat;
      const heading = attack === 'slam' ? travel.clone().add(new Vector3(0, -0.85, 0)) : travel;
      const length = 0.32 + strength * (attack === 'impact' || attack === 'tackle' ? 1.15 : attack === 'hook' ? 0.70 : 0.49);
      emit('line', point, color, length, 0.10 + strength * 0.060, still, heading);
      if (attack === 'spin') {
        const trail = point.clone().addScaledVector(travel, -0.18);
        emit('line', trail, 0xdac5ff, 0.40, 0.13, still, heading);
        emit('star', trail, 0xfff0bd, 0.24, 0.11, still);
      }
      if (attack === 'hook' || flight) {
        const tail = point.clone().addScaledVector(travel, -length * 0.32).add(new Vector3(0, 0.06, 0));
        emit(flight ? 'star' : 'pixel', tail, 0xffffff, length * 0.36, 0.13, still);
      }
      return;
    }
    if (type === 'floor' || type === 'slide') {
      const count = type === 'slide' ? 2 : hard ? 7 : 4;
      if (hard) emit('ring', point, heavy ? 0xf78e64 : 0xffdc8c, (0.55 + strength * 0.6) * (heavy ? 1.30 : 1), 0.20, still);
      for (let i = 0; i < count; i++) {
        spread.set((Math.random() - 0.5) * 2.3, 0.42 + Math.random() * 0.75, (Math.random() - 0.5) * 2.3)
          .addScaledVector(travel, -1.7);
        const pigment = i % 2 ? (heavy ? 0xe67759 : 0xffb95f) : (heavy ? 0xce9c87 : 0xffe3af);
        emit(i % 2 ? 'pixel' : 'dust', point, pigment,
          0.13 + strength * 0.36, 0.13 + Math.random() * 0.10, spread);
      }
      return;
    }
    const wall = type === 'wall';
    const guard = type === 'guard' || blocked;
    const color = wall ? 0xa7faff : guard ? 0x94ffe5 : heavy ? 0xff7958 : heat;
    const size = (wall || launched ? 0.58 : 0.33) + strength * 0.74;
    emit('star', point, 0xffffff, size, 0.14, still);
    if (wall || guard || launched || strength > 0.7) emit('ring', point, color, size * (guard ? 1.1 : 1.32), 0.20, still);
    if (wall) {
      emit('line', point.clone().addScaledVector(travel, size * 0.55), color, size * 1.42, 0.19, still, travel);
    }
    for (let i = 0; i < Math.ceil(3 + strength * 5); i++) {
      spread.set(Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5).multiplyScalar(2.4 + strength * 2)
        .addScaledVector(travel, wall || attack === 'hook' ? 2.2 : 0.8);
      emit(i % 3 ? 'pixel' : 'star', point, i % 2 ? color : 0xffffff, size * 0.32, 0.15 + Math.random() * 0.09, spread);
    }
  }

  function update(camera, dt) {
    camera.updateMatrixWorld();
    for (const p of pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.sprite.visible = p.life > 0;
      if (!p.sprite.visible) continue;
      p.sprite.position.addScaledVector(p.velocity, dt);
      const remaining = p.life / p.duration;
      p.sprite.material.opacity = Math.min(1, remaining * 2.7);
      p.sprite.scale.setScalar(p.size * (p.kind === 'ring' ? 1.65 - remaining * 0.95 : 0.76 + remaining * 0.24));
      if (p.heading.lengthSq() > 0) {
        screenPoint.copy(p.sprite.position).project(camera);
        ahead.copy(p.sprite.position).addScaledVector(p.heading, 0.17).project(camera);
        p.sprite.material.rotation = Math.atan2(ahead.y - screenPoint.y, (ahead.x - screenPoint.x) * camera.aspect);
      }
    }
  }

  function reset() {
    cursor = 0;
    for (const p of pool) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }

  return { burst, update, reset };
}
