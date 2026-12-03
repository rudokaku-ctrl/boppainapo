import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { newMatch, preparePhysics, STEP } from '../src/physics.js';
import { createSeries } from '../src/series.js';
import { createKnockoutReplay } from '../src/knockout.js';
import { createVictory } from '../src/victory.js';
import { cleanInput, encodeReplay, findCharacter, idleInput, LAN_PORT, LAN_VERSION, snapshot, traceLanInput } from '../src/lan-state.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
const lead = 180;

export async function startLanServer({ port = LAN_PORT, host = '0.0.0.0', makeMatch = newMatch, debug = false } = {}) {
  await preparePhysics();
  const ips = [...new Set(Object.values(networkInterfaces()).flat().filter(entry => entry.family === 'IPv4' && !entry.internal)
    .map(entry => entry.address))];
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (path === '/lan-info') {
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ version: LAN_VERSION, port: server.address().port, ips, ...(debug && { debug }) }));
        return;
      }
      if (path !== '/' && path !== '/index.html' && !/^\/assets\/[a-f0-9]{12}\/(game|vendor)\/[\w.-]+$/.test(path)) {
        response.writeHead(404).end(); return;
      }
      const file = resolve(dist, '.' + (path === '/' ? '/index.html' : path));
      if (!file.startsWith(resolve(dist) + sep) || !mime[extname(file)]) { response.writeHead(404).end(); return; }
      const data = await readFile(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)], 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch { response.writeHead(404).end(); }
  });

  const send = (socket, message) => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 512_000) { socket.terminate(); return; }
    socket.send(JSON.stringify(message));
  };
  const broadcast = (room, message) => room.peers.forEach(peer => send(peer?.socket, message));
  const event = (room, type, values = {}) => broadcast(room, { type, eventId: ++room.eventId, ...values });
  const announceLobby = room => broadcast(room, { type: 'lobby', id: room.id, seats: room.peers.map(peer => peer ? {
    character: peer.character?.id ?? null, ready: peer.ready,
  } : null), rematch: room.peers.map(peer => peer?.rematch ?? false) });
  const scores = room => [...room.series.scores];
  function startSet(room, startAt) {
    room.match?.free();
    const [host, guest] = room.peers;
    room.match = makeMatch(Math.random, { character: host.character, opponent: guest.character });
    room.phase = 'play';
    room.startAt = startAt;
    room.bank = 0;
    room.lastSnapshot = -Infinity;
    room.effects = [];
    room.pausedBy = null;
    room.peers.forEach((peer, i) => { peer.input = idleInput(i * Math.PI); peer.inputAt = 0; peer.appliedInput = null; });
    event(room, 'start', { startAt, characters: room.peers.map(peer => peer.character.id),
      scores: scores(room), set: room.series.setNumber, state: snapshot(room.match) });
  }
  function startSeries(room) {
    room.series = createSeries();
    room.peers.forEach(peer => { peer.rematch = false; });
    startSet(room, Date.now() + lead);
  }
  function disconnect(peer) {
    const room = peer.room;
    if (!room || !rooms.delete(room.id)) return;
    room.match?.free();
    room.peers.forEach(other => {
      if (!other || other === peer) return;
      send(other.socket, { type: 'disconnected', seat: peer.seat });
      other.socket.close(1000, 'Room closed');
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const expectedOrigin = `http://${request.headers.host}`;
    if (request.url !== '/lan' || request.headers.origin !== expectedOrigin || wss.clients.size >= 32) { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });
  wss.on('connection', socket => {
    const peer = { socket, ready: false, rematch: false, character: null, input: idleInput(), sequence: -1, alive: true };
    socket.lanPeer = peer;
    const fail = message => send(socket, { type: 'error', message });
    const handshake = setTimeout(() => { if (!peer.room) socket.close(1008, 'Join timeout'); }, 12_000);
    let windowAt = Date.now(), messages = 0;
    socket.on('pong', () => { peer.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => { clearTimeout(handshake); disconnect(peer); });
    socket.on('message', (data, binary) => {
      const now = Date.now();
      if (now - windowAt >= 1000) { messages = 0; windowAt = now; }
      if (++messages > 110 || binary) { socket.close(1008, 'Invalid traffic'); return; }
      let message;
      try { message = JSON.parse(data.toString()); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'ping' && Number.isFinite(message.sent)) { send(socket, { type: 'pong', sent: message.sent, now }); return; }
      if (!peer.room) {
        if (!['create', 'join'].includes(message.type)) return;
        if (message.version !== LAN_VERSION) { fail('ゲームのバージョンが異なります。ページを開き直してください。'); return; }
        let room;
        if (message.type === 'create') {
          let id;
          do { id = String(randomInt(100000, 1000000)); } while (rooms.has(id));
          room = { id, peers: [null, null], phase: 'lobby', eventId: 0 };
          rooms.set(id, room);
          peer.seat = 0;
        } else {
          if (typeof message.id !== 'string' || !/^\d{6}$/.test(message.id)) { fail('部屋IDは6桁の数字で入力してください。'); return; }
          room = rooms.get(message.id);
          if (!room) { fail('部屋が見つかりません。ホストの接続URLと部屋IDを確認してください。'); return; }
          if (room.peers[1] || room.phase !== 'lobby') { fail('この部屋にはすでに2人が参加しています。'); return; }
          peer.seat = 1;
        }
        clearTimeout(handshake);
        peer.room = room;
        room.peers[peer.seat] = peer;
        send(socket, { type: 'connected', seat: peer.seat, id: room.id });
        announceLobby(room);
        return;
      }
      const room = peer.room;
      if (!rooms.has(room.id)) return;
      if (message.type === 'leave') { disconnect(peer); peer.socket.close(); return; }
      if (room.phase === 'lobby' && (message.type === 'select' || message.type === 'ready')) {
        const character = findCharacter(message.character);
        if (!character) { fail('選べるキャラクターを指定してください。'); return; }
        peer.character = character;
        peer.ready = message.type === 'ready';
        announceLobby(room);
        if (room.peers.every(other => other?.ready)) startSeries(room);
        return;
      }
      if (room.phase === 'victory' && now >= room.until) room.phase = 'result';
      if (room.phase === 'result' && message.type === 'rematch') {
        peer.rematch = true;
        announceLobby(room);
        if (room.peers.every(other => other.rematch)) startSeries(room);
        return;
      }
      if (room.phase === 'result' && message.type === 'roster') {
        room.phase = 'lobby';
        room.peers.forEach(other => { other.ready = false; other.rematch = false; });
        event(room, 'roster');
        announceLobby(room);
        return;
      }
      if (room.phase !== 'play') return;
      if (message.type === 'pause' && room.pausedBy === null && now >= room.startAt) {
        room.pausedBy = peer.seat;
        room.peers.forEach((other, i) => { other.input = idleInput(room.match.fighters[i].yaw); });
        event(room, 'pause', { seat: peer.seat });
      } else if (message.type === 'resume' && room.pausedBy === peer.seat) {
        room.pausedBy = null;
        room.bank = 0;
        event(room, 'resume');
      } else if (message.type === 'input' && room.pausedBy === null && now >= room.startAt
        && Number.isSafeInteger(message.sequence) && message.sequence > peer.sequence) {
        const input = cleanInput(message);
        if (!input) return;
        if (debug && traceLanInput(message.sequence, input)) console.debug('[LAN] input received', { seat: peer.seat, sequence: message.sequence, ...input });
        input.special ||= peer.input.special;
        peer.sequence = message.sequence;
        peer.input = input;
        peer.inputAt = now;
      }
    });
  });

  let previous = performance.now();
  const timer = setInterval(() => {
    const frame = performance.now();
    const elapsed = Math.min(0.10, (frame - previous) / 1000);
    const now = Date.now();
    previous = frame;
    for (const room of rooms.values()) {
      let match = room.match;
      if (room.phase === 'intro' && now >= room.until) {
        match.specialIntro.advance(5);
        match.finishSpecialIntro();
        room.phase = 'play';
        room.bank = 0;
        room.peers.forEach((peer, i) => { peer.input = idleInput(match.fighters[i].yaw); });
      }
      if (room.phase === 'ko') {
        if (now >= room.titleAt && room.series.finishSet(match.winner)) event(room, 'score', { scores: scores(room), winner: match.winner });
        if (now >= room.until) {
          if (room.series.winner === null) {
            room.series.nextSet();
            startSet(room, now + lead);
            match = room.match;
          }
          else {
            const startAt = room.until;
            const { hit, poses, alternate } = room.replay.advance(room.replay.duration);
            const dance = createVictory({ winner: room.series.winner, scores: scores(room), fighters: match.fighters,
              hit, poses, facing: alternate });
            room.phase = 'victory';
            room.until = startAt + dance.duration * 1000 + 480;
            event(room, 'victory', { startAt, winner: room.series.winner, scores: scores(room), set: room.series.setNumber });
          }
        }
      }
      if (room.phase === 'victory' && now >= room.until) room.phase = 'result';
      if (room.phase !== 'play' || room.pausedBy !== null || now < room.startAt) continue;
      room.bank += elapsed;
      while (room.bank >= STEP && room.phase === 'play') {
        room.bank -= STEP;
        const controls = room.peers.map((peer, i) => {
          if (now - peer.inputAt >= 450) return idleInput(match.fighters[i].yaw);
          if (debug && peer.appliedInput !== peer.sequence && traceLanInput(peer.sequence, peer.input)) {
            peer.appliedInput = peer.sequence;
            console.debug('[LAN] input applied', { seat: i, sequence: peer.sequence, ...peer.input });
          }
          return { ...peer.input };
        });
        room.peers.forEach(peer => { peer.input.special = false; });
        for (const report of match.step(controls[0], false, controls[1])) {
          if (report.type === 'reorient') {
            const peer = room.peers[report.fighterId];
            peer.input = idleInput(report.yaw);
          }
          if (['hit', 'guard', 'reorient', 'special', 'wall', 'shadow-vanish'].includes(report.type)) event(room, 'combat', { report });
          else room.effects.push(report);
        }
        if (match.specialIntro) {
          const intro = match.specialIntro;
          room.phase = 'intro';
          room.bank = 0;
          const startAt = now + lead;
          room.until = startAt + intro.duration * 1000;
          event(room, 'intro', { startAt, seat: intro.fighterId, yaw: intro.yaw, state: snapshot(match) });
        } else if (match.knockout) {
          room.phase = 'ko';
          const state = snapshot(match);
          room.replay = createKnockoutReplay(match);
          const startAt = now + lead;
          room.titleAt = startAt + room.replay.titleAt * 1000;
          room.until = startAt + room.replay.duration * 1000;
          event(room, 'ko', { startAt, state, replay: encodeReplay(room.replay) });
        }
      }
      if (room.phase === 'play' && now - room.lastSnapshot >= 32) {
        room.lastSnapshot = now;
        broadcast(room, { type: 'state', state: snapshot(match), effects: room.effects,
          ...(debug && { appliedInputs: room.peers.map(peer => peer.appliedInput) }) });
        room.effects = [];
      }
    }
  }, 8);
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      const peer = socket.lanPeer;
      if (!peer?.alive) socket.terminate();
      else { peer.alive = false; socket.ping(); }
    }
  }, 2500);
  wss.on('close', () => { clearInterval(timer); clearInterval(heartbeat); });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, host, ok); }).catch(error => {
    wss.close();
    throw error;
  });
  return { port: server.address().port, ips, close() {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    return new Promise(resolve => server.close(resolve));
  } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.BOP_LAN_PORT ?? LAN_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BOP_LAN_PORT: 1–65535');
  try {
    const server = await startLanServer({ port, debug: process.env.BOP_LAN_DEBUG === '1' });
    console.log(`Host: http://127.0.0.1:${server.port}/`);
    for (const ip of server.ips) console.log(`LAN:  http://${ip}:${server.port}/`);
  } catch (error) {
    console.error(`LANサーバーを起動できませんでした (${error.code ?? error.message})。ポート ${port} を確認してください。`);
    process.exitCode = 1;
  }
}
