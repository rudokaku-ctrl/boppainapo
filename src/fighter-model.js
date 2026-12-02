import * as T from 'three';

const color = (value, options = {}) => new T.MeshStandardMaterial({ color: value, roughness: 0.78, ...options });
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const gold = color(0xf9ad26);
const rind = color(0xffffff, { vertexColors: true, flatShading: true });
const rindTones = [0xd99128, 0xe6a02c, 0xffcd50, 0xf5ba40].map(hex => new T.Color(hex));
const green = [color(0x55ba36, { side: T.DoubleSide }), color(0x188956, { side: T.DoubleSide }), color(0x92d744, { side: T.DoubleSide })];
const white = color(0xfff7e4);
const line = color(0x302144);
const sphere = new T.SphereGeometry(1, 22, 16);
const armColors = [color(0xffbd4f), color(0xf4a63d)];
const gloves = [color(0x28cdb1), color(0xff577f)];
const stitching = [color(0x8df9de), color(0xffaec2)];
const trim = [color(0x278a82), color(0xb53655)];
const padding = [color(0x50ddc1), color(0xff7a97)];

function mesh(parent, geometry, material, position, scale) {
  const object = new T.Mesh(geometry, material);
  object.position.set(...position);
  object.scale.set(...scale);
  parent.add(object);
  return object;
}
const ball = (p, mat, pos, scale) => mesh(p, sphere, mat, pos, scale);

const FRUIT_CENTER = 1.14;
const FRUIT_WIDTH = 0.565;
const FRUIT_HEIGHT = 0.866;
const FRUIT_DEPTH = 0.50;

function rindGeometry() {
  const rows = 13;
  const columns = 14;
  const positions = [];
  const colours = [];
  function point(row, column, relief = 0) {
    const latitude = (row / rows - 0.5) * Math.PI;
    const longitude = column / columns * 2 * Math.PI;
    const belt = Math.cos(latitude);
    return [(FRUIT_WIDTH + relief) * Math.sin(longitude) * belt,
      FRUIT_CENTER + (FRUIT_HEIGHT + relief) * Math.sin(latitude),
      (FRUIT_DEPTH + relief) * Math.cos(longitude) * belt];
  }
  for (let row = 1; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const left = column + (row % 2) * 0.5;
      const mid = left + 0.5;
      const edges = [point(row, left), point(row - 1, mid), point(row, left + 1), point(row + 1, mid)];
      const center = point(row, mid, 0.021);
      const variation = 0.96 + (row + 3 * column) % 5 * 0.018;
      for (const [face, next] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
        const tone = rindTones[face];
        positions.push(...center, ...edges[face], ...edges[next]);
        for (let vertex = 0; vertex < 3; vertex++) colours.push(tone.r * variation, tone.g * variation, tone.b * variation);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}
const rindShape = rindGeometry();

function faceSocket(fruit, x, y, yaw = 0) {
  const socket = new T.Group();
  const surface = Math.sqrt(Math.max(0, 1 - (x / FRUIT_WIDTH) ** 2 - ((y - FRUIT_CENTER) / FRUIT_HEIGHT) ** 2));
  socket.position.set(x, y, -FRUIT_DEPTH * surface);
  socket.rotation.y = yaw;
  fruit.add(socket);
  return socket;
}

function leafGeometry(length, width, curve) {
  const positions = [];
  const indices = [];
  for (let n = 0; n <= 10; n++) {
    const t = n / 10;
    const half = Math.sin(Math.PI * t) * width * (1 - 0.38 * t) + 0.004;
    for (const side of [-1, 0, 1]) {
      positions.push(half * side, length * t, curve * t * t + (side === 0 ? 0.045 * Math.sin(Math.PI * t) : 0));
    }
    if (!n) continue;
    const a = n * 3;
    indices.push(a - 3, a, a - 2, a - 2, a, a + 1, a - 2, a + 1, a - 1, a - 1, a + 1, a + 2);
  }
  const shape = new T.BufferGeometry();
  shape.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  shape.setIndex(indices);
  shape.computeVertexNormals();
  return shape;
}

function shoeGeometry(palette) {
  const sides = 14;
  const positions = [];
  const colours = [];
  const profile = [
    [0, 0.146, 0.221, -0.054, line.color],
    [0.020, 0.202, 0.282, -0.071, line.color],
    [0.070, 0.213, 0.295, -0.074, line.color],
    [0.091, 0.204, 0.287, -0.077, trim[palette].color],
    [0.136, 0.195, 0.261, -0.081, gloves[palette].color],
    [0.182, 0.150, 0.184, -0.033, padding[palette].color],
    [0.200, 0.096, 0.101, 0.004, padding[palette].color],
  ];
  function point(row, i) {
    const [y, width, length, z] = profile[row];
    const angle = i / sides * 2 * Math.PI;
    return [Math.cos(angle) * width, y, z + Math.sin(angle) * length];
  }
  function face(tone, ...triangle) {
    positions.push(...triangle.flat());
    for (let i = 0; i < 3; i++) colours.push(tone.r, tone.g, tone.b);
  }
  const top = profile.length - 1;
  for (let i = 0; i < sides; i++) {
    face(line.color, [0, 0, -0.054], point(0, i), point(0, i + 1));
    for (let row = 0; row < top; row++) {
      const tone = profile[row][4];
      const a = point(row, i), b = point(row + 1, i), c = point(row + 1, i + 1), d = point(row, i + 1);
      face(tone, a, b, c);
      face(tone, a, c, d);
    }
    face(padding[palette].color, [0, 0.200, 0.004], point(top, i + 1), point(top, i));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}
const shoes = gloves.map((_, palette) => shoeGeometry(palette));
const legUp = vec(0, 1, 0);

export function poseLeg(leg, fruit, angle, planted = 0) {
  const { hip, shin, shoe, ankle, direction, position, rotation } = leg;
  shoe.position.set(hip.x, hip.y - 0.40 * Math.cos(angle), hip.z - 0.40 * Math.sin(angle));
  shoe.rotation.set(angle, 0, 0);
  if (planted > 0) {
    const ground = fruit.localToWorld(position.copy(shoe.position));
    ground.y += (0.006 - ground.y) * planted;
    shoe.position.copy(fruit.worldToLocal(ground));
    fruit.getWorldQuaternion(rotation).invert();
    fruit.parent.getWorldQuaternion(shoe.quaternion);
    const flatYaw = Math.atan2(2 * (shoe.quaternion.w * shoe.quaternion.y + shoe.quaternion.x * shoe.quaternion.z),
      1 - 2 * (shoe.quaternion.y ** 2 + shoe.quaternion.z ** 2));
    rotation.multiply(shoe.quaternion.setFromAxisAngle(legUp, flatYaw));
    shoe.rotation.set(angle, 0, 0);
    shoe.quaternion.slerp(rotation, planted);
  }
  ankle.set(0, 0.135, 0.028).applyQuaternion(shoe.quaternion).add(shoe.position);
  direction.copy(hip).sub(ankle);
  shin.position.copy(hip).lerp(ankle, 0.53);
  shin.scale.y = direction.length() * 0.57 + 0.075;
  shin.quaternion.setFromUnitVectors(legUp, direction.normalize());
}

export function pineapple(scene, id) {
  const root = new T.Group();
  const fruit = new T.Group();
  root.add(fruit);
  scene.add(root);
  mesh(fruit, rindShape, rind, [0, 0, 0], [1, 1, 1]);

  for (const side of [-1, 1]) {
    const eye = faceSocket(fruit, side * 0.181, 1.535, -side * 0.27);
    ball(eye, line, [0, 0, 0.002], [0.140, 0.183, 0.087]);
    ball(eye, white, [0, 0.003, -0.043], [0.117, 0.153, 0.075]);
    ball(eye, line, [-side * 0.006, -0.010, -0.107], [0.059, 0.092, 0.036]);
    ball(eye, white, [-0.022 - side * 0.006, 0.018, -0.135], [0.021, 0.027, 0.011]);
    ball(eye, white, [0.018 - side * 0.006, -0.031, -0.137], [0.008, 0.010, 0.006]);
    const brow = faceSocket(fruit, side * 0.187, 1.734, -side * 0.27);
    ball(brow, line, [0, 0, -0.037], [0.130, 0.038, 0.065]).rotation.z = side * 0.22;
    const cheek = faceSocket(fruit, side * 0.28, 1.32, -side * 0.40);
    ball(cheek, stitching[id], [0, 0, -0.005], [0.070, 0.027, 0.022]);
  }
  const smile = faceSocket(fruit, 0, 1.25);
  ball(smile, line, [0, 0, -0.013], [0.137, 0.067, 0.033]);
  ball(smile, white, [0, 0.019, -0.039], [0.104, 0.024, 0.015]);

  const crown = new T.Group();
  crown.position.y = 1.93;
  fruit.add(crown);
  for (let i = 0; i < 12; i++) {
    const inner = i >= 7;
    const leaf = mesh(crown, leafGeometry(inner ? 0.63 + i % 3 * 0.075 : 0.51 + i % 3 * 0.059,
      inner ? 0.102 : 0.139, inner ? 0.26 : 0.49), green[i % green.length], [0, 0, 0], [1, 1, 1]);
    leaf.rotation.y = i * 2.39996;
    leaf.rotation.x = inner ? -0.1 : 0.19;
  }
  const legs = [-1, 1].map(side => {
    const shin = ball(fruit, gold, [0, 0, 0], [0.15, 0.20, 0.152]);
    const shoe = mesh(fruit, shoes[id], rind, [0, 0, 0], [1, 1, 1]);
    const leg = { hip: vec(side * 0.245, 0.40, 0), shin, shoe, ankle: vec(), direction: vec(), position: vec(), rotation: new T.Quaternion() };
    poseLeg(leg, fruit, 0);
    return leg;
  });
  return { root, fruit, crown, legs };
}

const TUBE_ROWS = 27;
const TUBE_SIDES = 10;
export function armMesh(scene, id, side) {
  const positions = new Float32Array(TUBE_ROWS * TUBE_SIDES * 3);
  const indices = [];
  for (let row = 0; row < TUBE_ROWS - 1; row++) {
    for (let i = 0; i < TUBE_SIDES; i++) {
      const a = row * TUBE_SIDES + i;
      const b = row * TUBE_SIDES + (i + 1) % TUBE_SIDES;
      indices.push(a, b, a + TUBE_SIDES, b, b + TUBE_SIDES, a + TUBE_SIDES);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
  geometry.setIndex(indices);
  const tube = mesh(scene, geometry, armColors[id], [0, 0, 0], [1, 1, 1]);
  tube.frustumCulled = false;

  const fist = new T.Group();
  scene.add(fist);
  ball(fist, gloves[id], [0, 0.009, -0.005], [0.252, 0.218, 0.279]);
  ball(fist, trim[id], [0, -0.019, 0.161], [0.186, 0.161, 0.126]);
  ball(fist, stitching[id], [0, -0.019, 0.216], [0.163, 0.148, 0.059]);
  const thumb = ball(fist, padding[id], [-side * 0.187, -0.087, 0.018], [0.103, 0.099, 0.173]);
  thumb.rotation.y = side * 0.26;
  for (const [i, x] of [-0.146, -0.049, 0.049, 0.146].entries()) {
    const middle = i === 1 || i === 2;
    const knuckle = ball(fist, padding[id], [x, middle ? 0.061 : 0.043, middle ? -0.171 : -0.153],
      [0.070, middle ? 0.110 : 0.094, 0.104]);
    knuckle.rotation.x = -0.17;
  }
  return { tube, fist, points: Array.from({ length: 7 }, () => vec()), positions,
    point: vec(), tangent: vec(), normal: vec(), binormal: vec(), from: vec(), to: vec(), wristUp: vec(),
    wristMatrix: new T.Matrix4(), wristRotation: new T.Quaternion(), wristReady: false };
}

function sampleArm(visual, t) {
  const { points, point, from, to } = visual;
  const last = points.length - 1;
  const u = t * last;
  if (u <= 0.5 || u >= last - 0.5) {
    const i = u <= 0.5 ? 0 : last - 1;
    from.subVectors(points[i + 1], points[i]);
    point.copy(points[i]).addScaledVector(from, u - i);
    return;
  }
  const i = Math.floor(u + 0.5);
  const blend = u - i + 0.5;
  from.subVectors(points[i], points[i - 1]);
  to.subVectors(points[i + 1], points[i]);
  // Round the joint inside its adjacent segments, without spline overshoot.
  point.copy(points[i]).addScaledVector(from, -0.5 * (1 - blend) ** 2).addScaledVector(to, 0.5 * blend ** 2);
  from.lerp(to, blend);
}

function projectNormal(normal, tangent) {
  normal.addScaledVector(tangent, -normal.dot(tangent));
  if (normal.lengthSq() < 0.0001) {
    normal.set(Math.abs(tangent.x) < 0.8 ? 1 : 0, 0, Math.abs(tangent.x) < 0.8 ? 0 : 1);
    normal.addScaledVector(tangent, -normal.dot(tangent));
  }
  return normal.normalize();
}

export function updateTube(visual, up = legUp, dt = 0) {
  const { tangent, normal, binormal, point, from, wristUp, wristMatrix, wristRotation } = visual;
  tangent.set(0, 0, -1);
  normal.copy(up);
  let vertex = 0;
  for (let row = 0; row < TUBE_ROWS; row++) {
    const t = row / (TUBE_ROWS - 1);
    sampleArm(visual, t);
    const span = from.length();
    if (span > 0.001) tangent.copy(from).divideScalar(span);
    projectNormal(normal, tangent);
    binormal.crossVectors(tangent, normal);
    const taper = 0.158 - 0.057 * t + 0.008 * Math.sin(t * Math.PI);
    const radius = taper * T.MathUtils.clamp(0.65 + span * 3.0, 0.70, 1);
    for (let i = 0; i < TUBE_SIDES; i++) {
      const angle = i / TUBE_SIDES * 2 * Math.PI;
      const u = Math.cos(angle) * radius, w = Math.sin(angle) * radius;
      visual.positions[vertex++] = point.x + normal.x * u + binormal.x * w;
      visual.positions[vertex++] = point.y + normal.y * u + binormal.y * w;
      visual.positions[vertex++] = point.z + normal.z * u + binormal.z * w;
    }
  }
  visual.tube.geometry.attributes.position.needsUpdate = true;
  visual.tube.geometry.computeVertexNormals();
  visual.fist.position.copy(visual.points.at(-1));
  // Blend the last two segments for aim and carry roll through steep swings.
  const last = visual.points.length - 1;
  from.subVectors(visual.points[last - 1], visual.points[last - 2]);
  if (from.lengthSq() > 0.000001) tangent.addScaledVector(from.normalize(), 0.29).normalize();
  wristUp.copy(up);
  if (Math.abs(wristUp.dot(tangent)) > 0.90) {
    if (visual.wristReady) wristUp.set(0, 1, 0).applyQuaternion(visual.fist.quaternion);
    else wristUp.copy(normal);
  }
  projectNormal(wristUp, tangent);
  binormal.crossVectors(tangent, wristUp);
  wristMatrix.makeBasis(binormal, wristUp, tangent.negate());
  wristRotation.setFromRotationMatrix(wristMatrix);
  if (visual.wristReady && dt > 0) visual.fist.quaternion.slerp(wristRotation, 1 - Math.exp(-dt * 32));
  else visual.fist.quaternion.copy(wristRotation);
  visual.wristReady = true;
}
