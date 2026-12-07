import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { newMatch, preparePhysics, STEP } from '../src/physics.js';
import { createSeries } from '../src/series.js';
import { createKnockoutReplay } from '../src/knockout.js';
import { createVictory } from '../src/victory.js';
import { SET_CELEBRATION_DURATION } from '../src/set-celebration.js';
import { cleanInput, encodeReplay, findCharacter, idleInput, LAN_PORT, LAN_PUBLIC_ORIGIN, LAN_VERSION, snapshot, traceLanInput, validRoomCode } from '../src/lan-state.js';
import { lanInterfaces, startDiscovery } from './lan-discovery.mjs';
import { SNAPSHOT_INTERVAL } from '../src/lan-prediction.js';

const lead = 180;
const reconnectWindow = 15_000;

export async function startLanServer({ port = LAN_PORT, host = '0.0.0.0', makeMatch = newMatch, debug = false } = {}) {
  await preparePhysics();
  const ips = [...new Set(lanInterfaces().map(entry => entry.address))];
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const server = createServer((request, response) => response.writeHead(404).end());

  const send = (socket, message) => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (message.type === 'state' && socket.bufferedAmount > 32_768) return;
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
  function disconnect(peer, reason) {
    const room = peer.room;
    if (!room || rooms.get(room.id) !== room) return;
    rooms.delete(room.id);
    console.info(`[LAN] room ${room.id}: ended by seat ${peer.seat} (${reason})`);
    room.match?.free();
    room.peers.forEach(other => {
      if (!other || other === peer) return;
      send(other.socket, { type: 'disconnected', seat: peer.seat, reason });
      other.socket.close(1000, 'Room closed');
    });
  }

  function resetControls(room) {
    room.bank = 0;
    room.match.cancelDashInputs();
    room.peers.forEach((peer, i) => {
      peer.input = idleInput(room.match.fighters[i].yaw);
      peer.inputAt = 0;
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const allowedOrigin = origin === LAN_PUBLIC_ORIGIN || /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin ?? '');
    if (request.url !== '/lan' || !allowedOrigin || wss.clients.size >= 32) { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request.socket.remoteAddress));
  });
  wss.on('connection', (socket, remoteAddress) => {
    let peer = { socket, ready: false, rematch: false, character: null, input: idleInput(), sequence: -1, lastResponse: Date.now() };
    socket.lanPeer = peer;
    const fail = message => send(socket, { type: 'error', message });
    const handshake = setTimeout(() => { if (!peer.room) socket.close(1008, 'Join timeout'); }, 12_000);
    let windowAt = Date.now(), messages = 0;
    socket.on('pong', () => { peer.lastResponse = Date.now(); });
    socket.on('error', () => socket.terminate());
    socket.on('close', (code) => {
      clearTimeout(handshake);
      const room = peer.room;
      if (!room || rooms.get(room.id) !== room || peer.socket !== socket) return;
      if (room.phase !== 'play' || code === 1000 || code === 1008) { disconnect(peer, `close:${code}`); return; }
      peer.socket = null;
      peer.reconnectUntil = Date.now() + reconnectWindow;
      resetControls(room);
      event(room, 'interrupted');
      console.info(`[LAN] room ${room.id}: seat ${peer.seat} disconnected (${code}); waiting for reconnect`);
    });
    socket.on('message', (data, binary) => {
      const now = Date.now();
      if (now - windowAt >= 1000) { messages = 0; windowAt = now; }
      if (++messages > 110 || binary) { socket.close(1008, 'Invalid traffic'); return; }
      let message;
      try { message = JSON.parse(data.toString()); } catch { return; }
      if (!message || typeof message !== 'object') return;
      peer.lastResponse = now;
      if (message.type === 'ping' && Number.isFinite(message.sent)) { send(socket, { type: 'pong', sent: message.sent, now }); return; }
      if (!peer.room) {
        if (!['create', 'join', 'reconnect'].includes(message.type)) return;
        if (message.version !== LAN_VERSION) { fail('ゲームのバージョンが異なります。ホストのLANサーバーを最新版で起動し、ページを開き直してください。'); return; }
        const { id } = message;
        if (!validRoomCode(id)) { fail('部屋番号は4桁の数字で入力してください。'); return; }
        let room;
        if (message.type === 'reconnect') {
          room = rooms.get(id);
          const previous = room?.peers.find(other => other && !other.socket && other.token === message.token && now < other.reconnectUntil);
          if (!previous) { fail('試合へ再接続できませんでした。'); return; }
          clearTimeout(handshake);
          peer = socket.lanPeer = previous;
          Object.assign(peer, { socket, sequence: -1, appliedInput: null, lastResponse: now });
          send(socket, { type: 'reconnected', ...(debug && { debug }) });
          if (room.peers.every(other => other.socket)) {
            resetControls(room);
            event(room, 'restored', { state: snapshot(room.match), pausedBy: room.pausedBy });
          }
          return;
        }
        if (message.type === 'create') {
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) { fail('サーバーを起動したPCで部屋を作ってください。'); return; }
          if (rooms.has(id)) { fail('この部屋番号は使用中です。別の4桁を選んでください。'); return; }
          room = { id, peers: [null, null], phase: 'lobby', eventId: 0 };
          rooms.set(id, room);
          peer.seat = 0;
        } else {
          room = rooms.get(id);
          if (!room) { fail('部屋が見つかりません。ホストが決めた4桁の部屋番号を確認してください。'); return; }
          if (room.peers[1] || room.phase !== 'lobby') { fail('この部屋にはすでに2人が参加しています。'); return; }
          peer.seat = 1;
        }
        clearTimeout(handshake);
        peer.room = room;
        peer.token = randomUUID();
        room.peers[peer.seat] = peer;
        send(socket, { type: 'connected', seat: peer.seat, id, token: peer.token, ...(debug && { debug }),
          ...(peer.seat === 0 && { ips, port: server.address().port }) });
        announceLobby(room);
        return;
      }
      const room = peer.room;
      if (!rooms.has(room.id)) return;
      if (message.type === 'leave') { disconnect(peer, 'leave'); socket.close(); return; }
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
      if (room.phase !== 'play' || room.peers.some(other => !other.socket)) return;
      if (message.type === 'pause' && room.pausedBy === null && now >= room.startAt) {
        room.pausedBy = peer.seat;
        resetControls(room);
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
        input.cancelDash ||= peer.input.cancelDash;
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
      const dropped = room.peers.find(peer => peer && !peer.socket);
      if (dropped) {
        const expired = room.peers.find(peer => peer && !peer.socket && now >= peer.reconnectUntil);
        if (expired) disconnect(expired, 'timeout');
        continue;
      }
      let match = room.match;
      if (room.phase === 'intro' && now >= room.until) {
        match.specialIntro.advance(5);
        match.finishSpecialIntro();
        room.phase = 'play';
        room.bank = 0;
        room.peers.forEach((peer, i) => { peer.input = idleInput(match.fighters[i].yaw); });
      }
      if (room.phase === 'ko' && now >= room.until && room.series.finishSet(match.winner)) {
        const startAt = room.until;
        room.phase = 'set-result';
        room.until = startAt + SET_CELEBRATION_DURATION * 1000;
        event(room, 'score', { startAt, scores: scores(room), winner: match.winner, final: room.series.winner !== null });
      }
      if (room.phase === 'set-result') {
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
          if (now - peer.inputAt >= 450) {
            peer.appliedControls = { ...idleInput(match.fighters[i].yaw), pitch: match.fighters[i].pitch, cancelDash: true };
            return peer.appliedControls;
          }
          if (debug && peer.appliedInput !== peer.sequence && traceLanInput(peer.sequence, peer.input)) {
            console.debug('[LAN] input applied', { seat: i, sequence: peer.sequence, ...peer.input });
          }
          peer.appliedInput = peer.sequence;
          peer.appliedControls = peer.input;
          return { ...peer.input };
        });
        room.peers.forEach(peer => { peer.input.special = peer.input.cancelDash = false; });
        for (const report of match.step(controls[0], false, controls[1])) {
          if (report.type === 'reorient') {
            const peer = room.peers[report.fighterId];
            peer.input = idleInput(report.yaw);
            event(room, 'combat', { report, state: snapshot(match) });
          } else if (report.type === 'clash' || report.type === 'guard-break') {
            event(room, 'combat', { report, state: snapshot(match) });
          } else if (['hit', 'guard', 'special', 'wall', 'shadow-vanish', 'dash-start', 'dash-punch-start'].includes(report.type)) {
            event(room, 'combat', { report });
          }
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
          room.until = startAt + room.replay.duration * 1000;
          event(room, 'ko', { startAt, state, replay: encodeReplay(room.replay) });
        }
      }
      if (room.phase === 'play' && now - room.lastSnapshot >= SNAPSHOT_INTERVAL) {
        room.lastSnapshot = now;
        broadcast(room, { type: 'state', state: snapshot(match), effects: room.effects,
          appliedInputs: room.peers.map(peer => peer.appliedInput), controls: room.peers.map(peer => peer.appliedControls) });
        room.effects = [];
      }
    }
  }, 8);
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      const peer = socket.lanPeer;
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (Date.now() - peer.lastResponse >= 12_000) socket.terminate();
      else socket.ping();
    }
  }, 2500);
  wss.on('close', () => { clearInterval(timer); clearInterval(heartbeat); });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, host, ok); }).catch(error => {
    wss.close();
    throw error;
  });
  if (port === LAN_PORT && host === '0.0.0.0') server.once('close', startDiscovery());
  return { port: server.address().port, ips, close() {
    for (const room of rooms.values()) room.match?.free();
    rooms.clear();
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
    console.log(`ホスト・ゲスト共通: ${LAN_PUBLIC_ORIGIN}/boppainapo/`);
    console.log(`接続できない場合のホストIP: ${server.ips.join(', ') || '未検出'} (TCP ${server.port})`);
  } catch (error) {
    console.error(`LANサーバーを起動できませんでした (${error.code ?? error.message})。ポート ${port} を確認してください。`);
    process.exitCode = 1;
  }
}
