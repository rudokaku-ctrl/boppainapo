import * as T from 'three';

const color = (value, options = {}) => new T.MeshStandardMaterial({ color: value, roughness: 0.78, ...options });
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const rind = color(0xffffff, { vertexColors: true, flatShading: true });
const palettes = [
  [[0xd99128, 0xe6a02c, 0xffcd50, 0xf5ba40], [0x55ba36, 0x188956, 0x92d744], 0xffbd4f, 0x28cdb1, 0x8df9de, 0x278a82, 0x50ddc1, 0xf9ad26],
  [[0xd99128, 0xe6a02c, 0xffcd50, 0xf5ba40], [0x55ba36, 0x188956, 0x92d744], 0xf4a63d, 0xff577f, 0xffaec2, 0xb53655, 0xff7a97, 0xf9ad26],
  [[0x23664a, 0x4a8c36, 0xb2ed63, 0x79ba43], [0x3aab68, 0x12614c, 0xbce765], 0x82c655, 0x239b77, 0xbaff8b, 0x164f48, 0x4fc996, 0x559841],
  [[0x872232, 0xb72936, 0xf26955, 0xd44244], [0x8cb84a, 0x4a7138, 0xecbc65], 0xd95147, 0xb93d28, 0xffb077, 0x61232b, 0xf17341, 0xb33936],
  [[0x191325, 0x2f203d, 0x5a405e, 0x413051], [0x79549c, 0x322741, 0xaa76bc], 0x5f456e, 0x623989, 0xc08af0, 0x312143, 0x9260af, 0x49334f],
  [[0xa9b4c8, 0xd1dbe8, 0xffffff, 0xece4d6], [0xffe8a2, 0xc7dce4, 0xfdfbee], 0xf7eddb, 0xf3df9d, 0xffffee, 0xc09949, 0xfff3c9, 0xe7e1dc],
].map(([rind, leaves, arm, glove, cuff, edge, pad, shin]) => ({
  rind: rind.map(hex => new T.Color(hex)), leaves: leaves.map(hex => color(hex, { side: T.DoubleSide })),
  arm: color(arm), glove: color(glove), cuff: color(cuff), edge: color(edge), pad: color(pad), shin: color(shin),
}));
const white = color(0xfff7e4);
const line = color(0x302144);
const sphere = new T.SphereGeometry(1, 22, 16);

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
const GREEN_PALETTE = 2;
const RED_PALETTE = 3;
const fruitShape = { center: FRUIT_CENTER, width: FRUIT_WIDTH, height: FRUIT_HEIGHT, depth: FRUIT_DEPTH };
const greenFruit = { center: 1.23, width: 0.53, height: 0.79, depth: 0.49 };
const redFruit = { center: 1.09, width: 0.622, height: 0.865, depth: 0.548 };
const greenInk = color(0x143b39);
const greenIris = color(0x296a56);
const leafVein = new T.MeshBasicMaterial({ color: 0xb9ff88 });

function rindGeometry(rindTones, shape, green) {
  const rows = green ? 10 : 13;
  const columns = green ? 18 : 14;
  const positions = [];
  const colours = [];
  function point(row, column, relief = 0) {
    const latitude = (row / rows - 0.5) * Math.PI;
    const longitude = column / columns * 2 * Math.PI;
    const belt = Math.cos(latitude);
    return [(shape.width + relief) * Math.sin(longitude) * belt,
      shape.center + (shape.height + relief) * Math.sin(latitude),
      (shape.depth + relief) * Math.cos(longitude) * belt];
  }
  for (let row = 1; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const left = column + (row % 2) * 0.5;
      const mid = left + 0.5;
      const edges = [point(row, left), point(row - 1, mid), point(row, left + 1), point(row + 1, mid)];
      const center = point(row, mid, green ? 0.014 : 0.021);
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
const rindShapes = palettes.map(({ rind }, id) =>
  rindGeometry(rind, id === GREEN_PALETTE ? greenFruit : id === RED_PALETTE ? redFruit : fruitShape, id === GREEN_PALETTE));

function faceSocket(fruit, x, y, yaw = 0, shape = fruitShape) {
  const socket = new T.Group();
  const surface = Math.sqrt(Math.max(0, 1 - (x / shape.width) ** 2 - ((y - shape.center) / shape.height) ** 2));
  socket.position.set(x, y, -shape.depth * surface);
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

function shoeGeometry({ edge, glove, pad }, id) {
  const sides = 14;
  const positions = [];
  const colours = [];
  const sole = id === GREEN_PALETTE ? greenInk.color : id === RED_PALETTE ? new T.Color(0x231923) : line.color;
  const profile = [
    [0, 0.146, 0.221, -0.054, sole],
    [0.020, 0.202, 0.282, -0.071, sole],
    [0.070, 0.213, 0.295, -0.074, sole],
    [0.091, 0.204, 0.287, -0.077, edge.color],
    [0.136, 0.195, 0.261, -0.081, glove.color],
    [0.182, 0.150, 0.184, -0.033, pad.color],
    [0.200, 0.096, 0.101, 0.004, pad.color],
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
    face(sole, [0, 0, -0.054], point(0, i), point(0, i + 1));
    for (let row = 0; row < top; row++) {
      const tone = profile[row][4];
      const a = point(row, i), b = point(row + 1, i), c = point(row + 1, i + 1), d = point(row, i + 1);
      face(tone, a, b, c);
      face(tone, a, c, d);
    }
    face(pad.color, [0, 0.200, 0.004], point(top, i + 1), point(top, i));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}
const shoes = palettes.map(shoeGeometry);
const legUp = vec(0, 1, 0);
const armorDark = color(0x2c2029, { metalness: 0.35, flatShading: true });
const armorSteel = color(0x9399a4, { metalness: 0.42, roughness: 0.38, flatShading: true });
const armorRed = color(0x771f2c, { metalness: 0.19, flatShading: true });
const shadesLens = color(0x14121e, { roughness: 0.20 });
const shadesGlint = new T.MeshBasicMaterial({ color: 0x846473 });
const armorFacet = new T.DodecahedronGeometry(1, 0);
const band = new T.CylinderGeometry(1, 1, 1, 10);
const block = new T.BoxGeometry(1, 1, 1);

function visorPanel() {
  const outline = new T.Shape();
  outline.moveTo(-0.19, 0.070);
  outline.lineTo(0.17, 0.122);
  outline.lineTo(0.21, 0.053);
  outline.lineTo(0.142, -0.105);
  outline.lineTo(-0.112, -0.105);
  outline.lineTo(-0.19, -0.043);
  outline.closePath();
  const geometry = new T.ExtrudeGeometry(outline, { depth: 0.030, bevelSegments: 1, bevelSize: 0.016, bevelThickness: 0.012 });
  geometry.translate(0, 0, -0.015);
  return geometry;
}
const visor = visorPanel();

function redArmor(fruit, side) {
  const eye = faceSocket(fruit, side * 0.208, 1.55, -side * 0.36, redFruit);
  // Mirror the visor profile around the nose so both top edges rise outward.
  mesh(eye, visor, armorDark, [0, 0, -0.058], [side, 1, 1]);
  mesh(eye, visor, shadesLens, [0, 0.002, -0.081], [side * 0.82, 0.75, 0.60]);
  mesh(eye, block, shadesGlint, [side * 0.067, 0.031, -0.103], [0.108, 0.012, 0.006]).rotation.z = side * 0.36;
  mesh(eye, armorFacet, armorSteel, [side * 0.163, 0.071, -0.083], [0.019, 0.019, 0.015]);

  const pauldron = mesh(fruit, armorFacet, armorDark, [side * 0.475, 1.48, -0.143], [0.245, 0.226, 0.240]);
  pauldron.rotation.z = -side * 0.32;
  mesh(pauldron, armorFacet, armorRed, [side * 0.35, 0.39, 0.04], [0.85, 0.68, 0.86]);
  mesh(pauldron, armorFacet, armorSteel, [side * 0.75, 0.17, -0.49], [0.28, 0.27, 0.23]);
}
const auraRing = new T.TorusGeometry(0.64, 0.022, 5, 32);
const auraShard = new T.OctahedronGeometry(0.057);

function makeAura(fruit, id) {
  if (id !== 4 && id !== 5) return null;
  const holy = id === 5;
  const root = new T.Group();
  fruit.add(root);
  const glow = new T.MeshBasicMaterial({ color: holy ? 0xffefad : 0x9e60d5, transparent: true, opacity: 0.58, depthWrite: false });
  const bright = new T.MeshBasicMaterial({ color: holy ? 0xfffaf0 : 0x452469 });
  const ring = mesh(root, auraRing, glow, [0, holy ? 2.66 : 0.66, 0], [holy ? 0.72 : 1.14, holy ? 0.72 : 1.14, 1]);
  ring.rotation.x = Math.PI / 2.3;
  const motes = Array.from({ length: 6 }, (_, i) =>
    mesh(root, auraShard, i % 2 ? glow : bright, [0, 0, 0], [1, holy ? 1.6 : 2.1, 1]));
  const aura = { root, ring, glow, motes, holy };
  updateAura(aura, 0);
  return aura;
}

export function updateAura(aura, time, firstPerson = false) {
  if (!aura) return;
  aura.ring.visible = !firstPerson;
  aura.glow.opacity = firstPerson ? 0.34 : 0.58;
  for (const [i, mote] of aura.motes.entries()) {
    const angle = time * (aura.holy ? 0.78 : -1.15) + i * Math.PI / 3;
    const radius = (firstPerson ? 0.86 : 0.72) + 0.09 * Math.sin(i * 4 + time * 2);
    const height = firstPerson ? 0.68 : 0.70 + i % 3 * 0.56;
    mote.position.set(Math.cos(angle) * radius, height + 0.13 * Math.sin(angle * 2), Math.sin(angle) * radius);
    mote.rotation.set(angle * 0.5, angle, angle * 0.3);
  }
}

export function poseLeg(leg, fruit, angle, planted = 0) {
  const { hip, shin, shoe, ankle, direction, position, rotation } = leg;
  shoe.position.set(hip.x, hip.y - leg.length * Math.cos(angle), hip.z - leg.length * Math.sin(angle));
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

const greenShoulderBlade = leafGeometry(0.27, 0.064, -0.071);
const greenCrownBlades = [
  [0.99, 0.075, 0.16, 0, -0.01, -0.16],
  [0.89, 0.078, 0.24, 2.60, 0.09, 0.24],
  [0.74, 0.090, 0.37, 4.72, 0.16, -0.18],
  [0.61, 0.092, 0.37, 0.96, 0.19, 0.25],
  [0.53, 0.092, 0.36, 3.63, 0.20, -0.15],
  [0.47, 0.081, 0.32, 5.85, 0.23, 0.16],
].map(([length, width, curve, yaw, pitch, roll]) => ({ shape: leafGeometry(length, width, curve), yaw, pitch, roll }));

function greenFace(fruit, side, palette) {
  const eye = faceSocket(fruit, side * 0.177, 1.59, -side * 0.35, greenFruit);
  eye.rotation.z = side * 0.22;
  ball(eye, greenInk, [0, 0, 0], [0.158, 0.109, 0.072]);
  ball(eye, white, [0, -0.004, -0.035], [0.136, 0.085, 0.057]);
  ball(eye, greenIris, [-side * 0.022, -0.006, -0.079], [0.060, 0.072, 0.027]);
  ball(eye, greenInk, [-side * 0.023, -0.006, -0.100], [0.030, 0.060, 0.016]);
  ball(eye, leafVein, [-side * 0.021 - 0.017, 0.020, -0.112], [0.014, 0.014, 0.006]);
  const brow = faceSocket(fruit, side * 0.185, 1.724, -side * 0.35, greenFruit);
  ball(brow, greenInk, [0, 0, -0.035], [0.144, 0.026, 0.040]).rotation.z = side * 0.29;
  const cheek = faceSocket(fruit, 0.265 * side, 1.43, -side * 0.45, greenFruit);
  ball(cheek, palette.edge, [0, 0, -0.014], [0.065, 0.010, 0.019]).rotation.z = side * 0.48;
  return { eye, brow };
}

export function pineapple(scene, id) {
  const palette = palettes[id];
  const green = id === GREEN_PALETTE;
  const heavy = id === RED_PALETTE;
  const root = new T.Group();
  const fruit = new T.Group();
  root.add(fruit);
  scene.add(root);
  mesh(fruit, rindShapes[id], rind, [0, 0, 0], [1, 1, 1]);

  const eyes = [];
  const brows = [];
  for (const side of [-1, 1]) {
    if (green) {
      const { eye, brow } = greenFace(fruit, side, palette);
      eyes.push(eye);
      brows.push(brow);
      const mantle = mesh(fruit, greenShoulderBlade, palette.leaves[1], [side * 0.44, 1.40, 0.03], [1, 1, 1]);
      mantle.rotation.set(-0.55, side * 0.76, -side * 0.99);
      continue;
    }
    if (heavy) {
      redArmor(fruit, side);
      continue;
    }
    const eye = faceSocket(fruit, side * 0.181, 1.535, -side * 0.27);
    eyes.push(eye);
    ball(eye, line, [0, 0, 0.002], [0.140, 0.183, 0.087]);
    ball(eye, white, [0, 0.003, -0.043], [0.117, 0.153, 0.075]);
    ball(eye, line, [-side * 0.006, -0.010, -0.107], [0.059, 0.092, 0.036]);
    ball(eye, white, [-0.022 - side * 0.006, 0.018, -0.135], [0.021, 0.027, 0.011]);
    ball(eye, white, [0.018 - side * 0.006, -0.031, -0.137], [0.008, 0.010, 0.006]);
    const brow = faceSocket(fruit, side * 0.187, 1.734, -side * 0.27);
    brows.push(brow);
    ball(brow, line, [0, 0, -0.037], [0.130, 0.038, 0.065]).rotation.z = side * 0.22;
    const cheek = faceSocket(fruit, side * 0.28, 1.32, -side * 0.40);
    ball(cheek, palette.cuff, [0, 0, -0.005], [0.070, 0.027, 0.022]);
  }
  if (heavy) {
    mesh(faceSocket(fruit, 0, 1.583, 0, redFruit), block, armorDark, [0, 0, -0.085], [0.15, 0.048, 0.056]);
    const plate = faceSocket(fruit, 0, 0.60, 0, redFruit);
    mesh(plate, armorFacet, armorDark, [0, 0, 0.015], [0.278, 0.104, 0.079]);
    mesh(plate, armorFacet, armorSteel, [0, 0, -0.065], [0.096, 0.070, 0.028]);
    mesh(plate, armorFacet, armorRed, [0, 0, -0.086], [0.050, 0.041, 0.012]);
  }
  const smile = faceSocket(fruit, green ? -0.017 : 0, green ? 1.36 : heavy ? 1.308 : 1.25, 0,
    green ? greenFruit : heavy ? redFruit : fruitShape);
  if (green) ball(smile, greenInk, [0, 0, -0.017], [0.092, 0.027, 0.029]).rotation.z = -0.15;
  else if (heavy) {
    smile.rotation.z = -0.09;
    ball(smile, armorDark, [0, 0, -0.018], [0.142, 0.043, 0.036]);
    mesh(smile, block, white, [0.007, 0.010, -0.049], [0.177, 0.022, 0.013]);
  }
  else {
    ball(smile, line, [0, 0, -0.013], [0.137, 0.067, 0.033]);
    ball(smile, white, [0, 0.019, -0.039], [0.104, 0.024, 0.015]);
  }

  const crown = new T.Group();
  crown.position.y = heavy ? redFruit.center + redFruit.height - 0.02 : 1.93;
  fruit.add(crown);
  if (green) {
    for (const [i, blade] of greenCrownBlades.entries()) {
      const leaf = mesh(crown, blade.shape, palette.leaves[i % 3], [0, 0, 0], [1, 1, 1]);
      leaf.rotation.set(blade.pitch, blade.yaw, blade.roll);
    }
  }
  for (let i = 0; !green && i < 12; i++) {
    const inner = i >= 7;
    const leaf = mesh(crown, leafGeometry(inner ? 0.63 + i % 3 * 0.075 : 0.51 + i % 3 * 0.059,
      inner ? 0.102 : 0.139, inner ? 0.26 : 0.49), palette.leaves[i % palette.leaves.length], [0, 0, 0], [1, 1, 1]);
    leaf.rotation.y = i * 2.39996;
    leaf.rotation.x = inner ? -0.1 : 0.19;
  }
  const legs = [-1, 1].map(side => {
    const shin = ball(fruit, palette.shin, [0, 0, 0], green ? [0.125, 0.20, 0.136] : heavy ? [0.186, 0.20, 0.184] : [0.15, 0.20, 0.152]);
    const shoe = mesh(fruit, shoes[id], rind, [0, 0, 0], green ? [0.94, 0.87, 1.03] : heavy ? [1.21, 1.08, 1.11] : [1, 1, 1]);
    const length = green ? 0.54 : heavy ? 0.43 : 0.40;
    const leg = { hip: vec(side * (heavy ? 0.289 : 0.245), length, 0), length, shin, shoe, ankle: vec(), direction: vec(), position: vec(), rotation: new T.Quaternion() };
    poseLeg(leg, fruit, 0);
    return leg;
  });
  return { root, fruit, crown, legs, eyes, brows, aura: makeAura(fruit, id) };
}

const TUBE_ROWS = 27;
const TUBE_SIDES = 10;
const greenArmMaterial = color(0xffffff, { vertexColors: true });
const bandEdge = new T.Color(0x164f48);
const bandStripe = new T.Color(0xc3ff8d);

function longGlove(fist, palette, side) {
  ball(fist, palette.glove, [0, 0.008, -0.023], [0.204, 0.170, 0.258]);
  ball(fist, palette.edge, [0, 0, 0.151], [0.145, 0.129, 0.108]);
  ball(fist, palette.cuff, [0, 0, 0.178], [0.149, 0.131, 0.026]);
  ball(fist, palette.pad, [-side * 0.151, -0.065, -0.009], [0.073, 0.081, 0.155]).rotation.y = side * 0.22;
  for (const x of [-0.093, 0, 0.093]) {
    ball(fist, palette.pad, [x, 0.051, -0.160], [0.059, 0.097, 0.100]);
  }
  for (const x of [-0.056, 0.056]) {
    ball(fist, leafVein, [x, 0.158, -0.039], [0.014, 0.010, 0.115]);
  }
}

function heavyGlove(fist, palette, side) {
  ball(fist, palette.glove, [0, -0.011, -0.021], [0.258, 0.220, 0.263]);
  mesh(fist, armorFacet, armorRed, [0, 0.081, -0.053], [0.278, 0.185, 0.231]).rotation.z = Math.PI / 10;
  mesh(fist, band, armorDark, [0, -0.009, 0.171], [0.198, 0.122, 0.170]).rotation.x = Math.PI / 2;
  mesh(fist, band, armorSteel, [0, -0.009, 0.222], [0.187, 0.030, 0.157]).rotation.x = Math.PI / 2;
  ball(fist, palette.pad, [-side * 0.194, -0.102, 0.022], [0.095, 0.091, 0.144]).rotation.y = side * 0.21;
  for (const x of [-0.144, 0, 0.144]) {
    const plate = mesh(fist, armorFacet, armorSteel, [x, 0.103, -0.209 + Math.abs(x) * 0.13], [0.077, 0.119, 0.083]);
    plate.rotation.z = -x * 2;
  }
}

export function armMesh(scene, id, side, width = 1) {
  const palette = palettes[id];
  const green = id === GREEN_PALETTE;
  const heavy = id === RED_PALETTE;
  const rows = green ? 39 : TUBE_ROWS;
  const bandLocations = green ? [9, 21, 34] : [];
  const positions = new Float32Array(rows * TUBE_SIDES * 3);
  const indices = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let i = 0; i < TUBE_SIDES; i++) {
      const a = row * TUBE_SIDES + i;
      const b = row * TUBE_SIDES + (i + 1) % TUBE_SIDES;
      indices.push(a, b, a + TUBE_SIDES, b, b + TUBE_SIDES, a + TUBE_SIDES);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
  geometry.setIndex(indices);
  if (green) {
    const vertexColors = [];
    for (let row = 0; row < rows; row++) {
      const stripe = bandLocations.includes(row);
      const edge = bandLocations.some(band => Math.abs(row - band) === 1);
      for (let i = 0; i < TUBE_SIDES; i++) {
        const pigment = stripe ? bandStripe : edge ? bandEdge : palette.arm.color;
        vertexColors.push(pigment.r, pigment.g, pigment.b);
      }
    }
    geometry.setAttribute('color', new T.Float32BufferAttribute(vertexColors, 3));
  }
  const tube = mesh(scene, geometry, green ? greenArmMaterial : palette.arm, [0, 0, 0], [1, 1, 1]);
  tube.frustumCulled = false;

  const fist = new T.Group();
  scene.add(fist);
  fist.scale.setScalar(width);
  if (green) longGlove(fist, palette, side);
  else if (heavy) heavyGlove(fist, palette, side);
  else {
    ball(fist, palette.glove, [0, 0.009, -0.005], [0.252, 0.218, 0.279]);
    ball(fist, palette.edge, [0, -0.019, 0.161], [0.186, 0.161, 0.126]);
    ball(fist, palette.cuff, [0, -0.019, 0.216], [0.163, 0.148, 0.059]);
    const thumb = ball(fist, palette.pad, [-side * 0.187, -0.087, 0.018], [0.103, 0.099, 0.173]);
    thumb.rotation.y = side * 0.26;
    for (const [i, x] of [-0.146, -0.049, 0.049, 0.146].entries()) {
      const middle = i === 1 || i === 2;
      const knuckle = ball(fist, palette.pad, [x, middle ? 0.061 : 0.043, middle ? -0.171 : -0.153],
        [0.070, middle ? 0.110 : 0.094, 0.104]);
      knuckle.rotation.x = -0.17;
    }
  }
  return { tube, fist, width, rows, green, heavy, points: Array.from({ length: 7 }, () => vec()), positions,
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
  for (let row = 0; row < visual.rows; row++) {
    const t = row / (visual.rows - 1);
    sampleArm(visual, t);
    const span = from.length();
    if (span > 0.001) tangent.copy(from).divideScalar(span);
    projectNormal(normal, tangent);
    binormal.crossVectors(tangent, normal);
    const taper = (visual.green ? 0.145 - 0.047 * t + 0.011 * Math.sin(t * Math.PI * 2) ** 2
      : visual.heavy ? 0.185 - 0.076 * t + 0.021 * Math.sin(t * Math.PI)
      : 0.158 - 0.057 * t + 0.008 * Math.sin(t * Math.PI)) * visual.width;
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
