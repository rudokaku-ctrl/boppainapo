import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { newMatch, preparePhysics, STEP } from '../src/physics.js';
import { idleInput, LAN_PORT, LAN_PUBLIC_ORIGIN, LAN_VERSION, snapshot, validRoomCode } from '../src/lan-state.js';
import { createDuel } from '../server/duel.js';
import { lanInterfaces, startDiscovery } from './lan-discovery.mjs';
import { CLOUDFLARE_PAGES_ORIGIN } from '../src/public-origins.js';
const reconnectWindow = 15_000;

export async function startLanServer({ port = LAN_PORT, host = '0.0.0.0', makeMatch = newMatch, debug = false,
  pagesOrigin = CLOUDFLARE_PAGES_ORIGIN } = {}) {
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
  const { event, announceLobby, resetControls, receive, tick } = createDuel({ send, makeMatch, debug });
  function disconnect(peer, reason) {
    const room = peer.room;
    if (!room || rooms.get(room.id) !== room) return;
    rooms.delete(room.id);
    console.info(`[LAN] room ${room.id}: ended by seat ${peer.seat} (${reason})`);
    room.match?.free();
    room.peers.forEach(other => {
      if (!other || other === peer) return;
      send(other.socket, { type: 'disconnected', seat: peer.seat, reason });
      other.socket?.close(1000, 'Room closed');
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const allowedOrigin = origin === pagesOrigin || origin === LAN_PUBLIC_ORIGIN
      || /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin ?? '');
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
      receive(room, peer, message, now, fail);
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
      tick(room, elapsed, now);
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
    const pagesOrigin = process.env.BOP_LAN_ORIGIN ?? CLOUDFLARE_PAGES_ORIGIN;
    if (new URL(pagesOrigin).origin !== pagesOrigin || !pagesOrigin.startsWith('https://')) {
      throw new Error('BOP_LAN_ORIGIN must be an HTTPS origin.');
    }
    const server = await startLanServer({ port, pagesOrigin, debug: process.env.BOP_LAN_DEBUG === '1' });
    console.log(`Cloudflare Pages: ${pagesOrigin}/`);
    console.log(`GitHub Pages: ${LAN_PUBLIC_ORIGIN}/boppainapo/`);
    console.log(`接続できない場合のホストIP: ${server.ips.join(', ') || '未検出'} (TCP ${server.port})`);
  } catch (error) {
    console.error(`LANサーバーを起動できませんでした (${error.code ?? error.message})。ポート ${port} を確認してください。`);
    process.exitCode = 1;
  }
}
