import * as T from 'three';

export const STAND_TIERS = 4;
export const standCenter = tier => -8.25 - tier * 0.94;
const SEATS = 20;
const FRUIT_LIMIT = 60;
const skins = [0xf3c08f, 0xcd8a62, 0x925b45, 0x663b34, 0xb67554, 0xffdbb9];
const hair = [0x302334, 0x4c2c26, 0xa95136, 0xc78345, 0xdfaf63, 0x232d46];
const shirts = [0x679eac, 0x8b67b0, 0xcd7f91, 0x619483, 0xdfad64, 0x6884bc, 0xc98770, 0x749d73];
const pants = [0x443a5a, 0x37384e, 0x4d4766, 0x5c4b68, 0x374758];
const fruit = [0xffc147, 0xffd972, 0xf49b46, 0xc4cc58, 0xffb85e];
const hash = (a, b) => {
  const bits = Math.imul((a + 199) ^ Math.imul(b + 71, 1597334677), 2246822519);
  return ((bits ^ (bits >>> 13)) >>> 0) / 4294967296;
};
const choose = (array, value) => array[Math.floor(value * array.length)];
const clamp = T.MathUtils.clamp;
const fade = (time, start, end) => 1 - T.MathUtils.smoothstep(time, start, end);

export function createCrowd(scene) {
  const material = new T.MeshStandardMaterial({ roughness: 0.94, flatShading: true });
  const group = new T.Group();
  scene.add(group);
  const spectators = [];
  const positions = [];
  for (let side = 0; side < 4; side++) {
    const stand = new T.Group();
    const yaw = side * Math.PI / 2;
    stand.rotation.y = yaw;
    group.add(stand);
    positions.push(stand);
    for (let tier = 0; tier < STAND_TIERS; tier++) {
      for (let seat = 0; seat < SEATS; seat++) {
        const id = (side * STAND_TIERS + tier) * SEATS + seat;
        const roll = salt => hash(id, salt);
        if (roll(1) < 0.065) continue;
        const x = (seat - (SEATS - 1) / 2) * 0.77 + (roll(2) - 0.5) * 0.21;
        const y = tier * 0.50 + 0.06;
        const z = standCenter(tier) + (roll(3) - 0.5) * 0.18;
        const world = new T.Vector3(x * Math.cos(yaw) + z * Math.sin(yaw), y + 0.87,
          z * Math.cos(yaw) - x * Math.sin(yaw));
        spectators.push({ side, tier, id, x, y, z, yaw, world, height: 0.84 + roll(4) * 0.24,
          width: 0.79 + roll(5) * 0.31, head: 0.87 + roll(15) * 0.18, phase: roll(6) * Math.PI * 2,
          skin: choose(skins, roll(7)), hair: choose(hair, roll(8)), shirt: choose(shirts, roll(9)),
          pants: choose(pants, roll(10)), style: Math.floor(roll(11) * 4), haircut: Math.floor(roll(12) * 4),
          idle: roll(13), detail: roll(14), cheer: Math.floor(roll(16) * 4) });
      }
    }
  }
  const block = new T.BoxGeometry();
  const round = new T.SphereGeometry(0.5, 9, 6);
  const fruitBody = new T.IcosahedronGeometry(0.5, 1);
  const leaf = new T.ConeGeometry(0.5, 1, 3);
  const batches = positions.map(stand => [
    [block, SEATS * STAND_TIERS * 20], [round, SEATS * STAND_TIERS * 10],
    [fruitBody, FRUIT_LIMIT], [leaf, FRUIT_LIMIT * 4],
  ].map(([geometry, capacity]) => {
    const mesh = new T.InstancedMesh(geometry, material, capacity);
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    // Individual seats are culled before filling these stand-local batches.
    mesh.frustumCulled = false;
    stand.add(mesh);
    return mesh;
  }));
  const dummy = new T.Object3D(), rgb = new T.Color();
  const cameraProjection = new T.Matrix4(), frustum = new T.Frustum(), screenBounds = new T.Sphere();
  const shoulder = new T.Vector3(), elbow = new T.Vector3(), hand = new T.Vector3();
  const vertical = new T.Vector3(0, 1, 0), limbAxis = new T.Vector3();
  const cheers = [];
  const seen = new Set();
  const throws = [];
  const response = { amount: 0, glance: 0 };

  function part(batch, color, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(w, h, d);
    write(batch, color);
  }

  function write(batch, color) {
    dummy.updateMatrix();
    batch.setMatrixAt(batch.count, dummy.matrix);
    batch.setColorAt(batch.count++, rgb.setHex(color));
  }

  function limb(batch, color, start, end, width) {
    limbAxis.subVectors(end, start);
    dummy.position.copy(start).lerp(end, 0.5);
    dummy.scale.set(width, limbAxis.length() + 0.05, width);
    dummy.quaternion.setFromUnitVectors(vertical, limbAxis.normalize());
    write(batch, color);
  }

  function react(hit, now) {
    if (hit.type !== 'hit' || !hit.point) return;
    const key = hit.attacker + ':' + hit.attackId;
    if (seen.has(key)) return;
    seen.add(key);
    const power = clamp(Math.max(hit.strength, (hit.force ?? 0) / 19, hit.special || hit.largeKnockback ? 0.88 : 0.24), 0.24, 1);
    const direction = hit.flightDirection ?? hit.direction;
    cheers.push({ id: hit.attackId, defender: hit.defender, start: hit.at ?? now, power, launched: hit.launched, point: hit.point.clone(),
      dx: direction?.x ?? 0, dz: direction?.z ?? 0 });
    if (cheers.length > 6) cheers.shift();
  }

  function knockout(hit) {
    if (throws.length) return;
    for (let side = 0; side < 4; side++) {
      const seats = spectators.filter(person => person.side === side)
        .sort((a, b) => hash(a.id, hit.attackId) - hash(b.id, hit.attackId));
      for (const person of seats.slice(0, FRUIT_LIMIT / 4)) {
        const random = name => hash(person.id, name * 5 + hit.attackId);
        throws.push({ side, x: person.x, z: person.z, floor: person.y + 1.85 * person.height + 0.17,
          at: 0.29 + random(19) * 1.03, life: 1.05 + random(20) * 0.65, height: 0.55 + random(21) * 0.82,
          dx: (random(22) - 0.5) * 0.52, dz: (random(23) - 0.5) * 0.31,
          scale: 0.66 + random(24) * 0.39, roll: random(25) * 6.28, color: choose(fruit, random(26)) });
      }
    }
  }

  // Record each hit once, then use the visible flight position to turn heads toward the action.
  function reaction(person, time, ko) {
    response.glance = 0;
    if (ko) {
      const age = ko.elapsed - hash(person.id, 31) * 0.27;
      response.amount = T.MathUtils.smoothstep(age, 0, 0.17) * fade(ko.elapsed, ko.duration - 0.92, ko.duration);
      return;
    }
    response.amount = 0;
    for (const event of cheers) {
      const elapsed = time - event.start;
      const travel = event.launched ? Math.min(1, Math.max(0, elapsed) * 1.5) * (1.5 + event.power * 3.2) : 0;
      const distance = Math.hypot(person.world.x - event.point.x - event.dx * travel, person.world.z - event.point.z - event.dz * travel);
      const reach = clamp(1.27 - distance * 0.048, 0.42, 1);
      if (hash(person.id, event.id) > (0.14 + event.power * 0.60) * reach) continue;
      const age = elapsed - 0.04 - Math.max(0, distance - 4) * 0.019 - hash(person.id, 33) * 0.21;
      const hold = event.launched ? 0.88 + event.power * 0.33 : 0.43 + event.power * 0.24;
      const strength = T.MathUtils.smoothstep(age, 0, 0.18) * fade(age, hold, hold + 0.39) * (0.58 + 0.42 * event.power);
      if (strength <= response.amount) continue;
      response.amount = strength;
      const source = event.flight ?? event.point;
      const dx = source.x - person.world.x, dz = source.z - person.world.z;
      response.glance = clamp(Math.atan2(dx * Math.cos(person.yaw) - dz * Math.sin(person.yaw),
        dx * Math.sin(person.yaw) + dz * Math.cos(person.yaw)), -0.66, 0.66) * strength;
    }
  }

  function personPose(person, time, detail, reduced) {
    const { amount: excitement, glance } = response;
    const { x, y, z, width: w, height: h } = person;
    const [solid, soft] = batches[person.side];
    const beat = time * (excitement > 0.2 ? 7.5 : 1.9) + person.phase;
    const motion = reduced ? 0 : 1;
    const cheer = person.cheer;
    const lift = motion * excitement * (cheer === 2 ? Math.max(0, Math.sin(beat)) * 0.13 : 0);
    const seat = (person.idle < 0.68 ? 0.37 : 0) * (1 - excitement);
    const body = y + (1.10 - seat) * h + lift;
    const sway = motion * Math.sin(beat) * (0.017 + 0.04 * excitement);
    const lean = motion * (1 - Math.cos(beat)) * excitement * 0.055;
    const face = body + 0.44 * h;
    const head = person.head;
    const faceX = x + sway, faceZ = z + lean + 0.015;
    const sine = Math.sin(glance), cosine = Math.cos(glance);
    part(solid, person.shirt, x + sway, body, z + lean, 0.40 * w, 0.54 * h, 0.25, -lean);
    part(soft, person.skin, faceX, face, faceZ, 0.34 * head, (0.34 + person.detail * 0.08) * head, 0.32 * head, 0, glance);
    const longHair = person.haircut === 2;
    part(soft, person.style === 3 ? person.shirt : person.hair, faceX - 0.047 * sine,
      face + (person.haircut === 3 ? 0.15 : 0.12), faceZ - 0.047 * cosine, (longHair ? 0.37 : 0.35) * head,
      longHair ? 0.29 : person.haircut === 0 ? 0.16 : 0.22, 0.33 * head, 0, glance);
    if (person.style === 3) part(solid, person.shirt, faceX + 0.13 * sine, face + 0.13, faceZ + 0.13 * cosine, 0.31, 0.035, 0.20, 0, glance);
    if (person.style === 1) part(soft, person.shirt, x + sway, body + 0.25, z - 0.10 + lean, 0.33, 0.29, 0.24);
    if (detail) {
      const eyes = (0.052 + person.detail * 0.019) * head;
      for (const sign of [-1, 1]) part(solid, 0x292137, faceX + sign * eyes * cosine + 0.151 * head * sine,
        face + 0.011, faceZ - sign * eyes * sine + 0.151 * head * cosine, 0.030, 0.032, 0.016, 0, glance);
      part(solid, 0x6c4646, faceX + 0.145 * head * sine, face - 0.076 * head, faceZ + 0.145 * head * cosine,
        0.051, 0.016 + excitement * 0.045, 0.017, 0, glance);
      if (person.style === 2) part(solid, person.pants, x + sway, body, z + lean + 0.127, 0.055, 0.50 * h, 0.014);
    }
    for (const sign of [-1, 1]) {
      const legX = x + sign * 0.102 * w;
      shoulder.set(legX, body - 0.23 * h, z + lean);
      elbow.set(legX, y + (0.40 - seat * 0.38) * h + lift, z + seat * 1.10);
      limb(solid, person.pants, shoulder, elbow, 0.135 * w);
      hand.set(legX, y + 0.07 + lift, z + seat * 1.15 + 0.045);
      limb(solid, person.pants, elbow, hand, 0.12 * w);
      if (detail) part(solid, 0x35314a, hand.x, hand.y - 0.02, hand.z + 0.036, 0.135 * w, 0.10, 0.22);

      shoulder.set(x + sway + sign * 0.19 * w, body + 0.16 * h, z + lean);
      const wave = person.idle > 0.92 && sign > 0 ? (0.55 + 0.30 * Math.sin(beat)) * motion : 0;
      const raise = Math.max(wave, excitement * (cheer === 3 ? 0.40 : 0.94));
      const clap = cheer === 1 ? excitement * (0.26 + 0.22 * Math.cos(beat * 1.6)) : 0;
      const swing = motion * Math.sin(beat * 1.4 + sign) * raise * 0.10;
      elbow.set(shoulder.x + sign * (0.075 + 0.09 * raise), shoulder.y - 0.23 + raise * 0.37, shoulder.z + 0.07);
      hand.set(elbow.x + sign * (0.020 - clap + swing), elbow.y - 0.18 + raise * 0.47, elbow.z + seat * 0.37 + clap * 0.50);
      limb(solid, person.shirt, shoulder, elbow, 0.125 * w);
      limb(solid, person.skin, elbow, hand, 0.090 * w);
      part(soft, person.skin, hand.x, hand.y, hand.z, 0.111, 0.114, 0.106);
    }
  }

  function drawFruit(ko, reduced) {
    for (const thrown of throws) {
      const progress = (ko.elapsed - thrown.at) / thrown.life;
      if (progress < 0 || progress >= 1) continue;
      const [,, body, crown] = batches[thrown.side];
      const bounce = progress < 0.76 ? Math.sin(progress / 0.76 * Math.PI) : Math.sin((progress - 0.76) / 0.24 * Math.PI) * 0.15;
      const scale = thrown.scale * fade(progress, 0.72, 1);
      const x = thrown.x + thrown.dx * progress, z = thrown.z + thrown.dz * progress;
      const y = thrown.floor + bounce * thrown.height * (reduced ? 0.5 : 1);
      const turn = thrown.roll + progress * 4;
      part(body, thrown.color, x, y, z, 0.26 * scale, 0.36 * scale, 0.26 * scale, Math.sin(turn) * 0.30, turn);
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2 + turn;
        part(crown, i % 2 ? 0xa4be59 : 0x60994c, x + Math.cos(angle) * 0.053 * scale, y + 0.20 * scale,
          z + Math.sin(angle) * 0.053 * scale, 0.070 * scale, 0.20 * scale, 0.072 * scale, 0, -angle, -0.49);
      }
    }
  }

  return {
    react, knockout,
    update(camera, time, ko, mobile, reduced, fighters) {
      while (cheers.length && time - cheers[0].start > 2.2) cheers.shift();
      for (const event of cheers) {
        const fighter = fighters[event.defender];
        event.flight = event.launched && fighter?.phase === 'launch' ? fighter.body.translation() : null;
      }
      for (const stand of batches) for (const mesh of stand) mesh.count = 0;
      camera.updateMatrixWorld();
      cameraProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(cameraProjection);
      screenBounds.radius = 1.32;
      for (const person of spectators) {
        const distance = camera.position.distanceToSquared(person.world);
        if (distance > (mobile ? 19 : 24) ** 2 && person.detail < 0.48) continue;
        if (!frustum.intersectsSphere(screenBounds.set(person.world, 1.32))) continue;
        const detail = distance < (mobile ? 12.5 : 15.5) ** 2;
        reaction(person, time, ko);
        personPose(person, ko ? time + ko.elapsed : time, detail, reduced);
      }
      if (ko) drawFruit(ko, reduced);
      for (const stand of batches) for (const mesh of stand) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    reset() { cheers.length = throws.length = 0; seen.clear(); },
  };
}
