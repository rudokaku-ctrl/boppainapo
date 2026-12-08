import { DurableObject } from 'cloudflare:workers';
import { preparePhysics } from '../src/physics.js';
import { findCharacter, idleInput, snapshot } from '../src/lan-state.js';
import { createDuel } from './duel.js';
import { credential, error, JOIN_WINDOW, json, MATCH_LIFETIME, RECONNECT_WINDOW, ROOM_WAIT } from './online-protocol.js';

const allowedMessages = new Set(['ping', 'leave', 'select', 'ready', 'input', 'pause', 'resume', 'roster', 'rematch']);
const idlePing = 'heartbeat';
let physicsReady;
const send = (socket, message) => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  try { socket.send(JSON.stringify(message)); }
  catch { socket.close(1011, 'Connection lost'); }
};

function reserve(seat) {
  return { seat, ticket: crypto.randomUUID(), ticketUntil: Date.now() + JOIN_WINDOW, ready: false,
    socket: null, token: null, sequence: -1, rematch: false, character: null, input: idleInput(seat * Math.PI) };
}

export class OnlineRoom extends DurableObject {
  duel = createDuel({ send, lead: 320 });
  room = null;
  timer = null;

  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(idlePing, idlePing));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      if (!saved) return;
      if (!['lobby', 'result'].includes(saved.phase) || saved.expires <= Date.now()) {
        // An isolate restart cannot resume a live Rapier world. Close cleanly rather than starting it over.
        await this.end(0, 'server');
        return;
      }
      const peers = saved.peers.map(peer => peer && { ...reserve(peer.seat), ...peer,
        character: findCharacter(peer.character) ?? null, lastSeen: Date.now() });
      for (const socket of ctx.getWebSockets()) {
        const { seat, token } = socket.deserializeAttachment() ?? {};
        if (peers[seat]?.token === token) peers[seat].socket = socket;
      }
      this.room = { eventId: 0, ...saved, peers };
    });
  }

  async save() {
    const { id, kind, phase, expires, eventId, peers } = this.room;
    await this.ctx.storage.put('room', { id, kind, phase, expires, eventId, peers: peers.map(peer => peer && {
      seat: peer.seat, ticket: peer.ticket, ticketUntil: peer.ticketUntil, token: peer.token,
      ready: peer.ready, rematch: peer.rematch, character: peer.character?.id ?? null,
    }) });
    await this.ctx.storage.setAlarm(expires);
  }

  async fetch(request) {
    const [, id, action] = new URL(request.url).pathname.split('/');
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.room?.expires <= Date.now()) await this.end(0, 'expired');
      if (action === 'create' || action === 'random') {
        if (this.room) return error(409, '部屋番号は使用中です。');
        const random = action === 'random';
        const peers = [reserve(0), random ? reserve(1) : null];
        this.room = { id, kind: random ? 'random' : 'room', phase: 'lobby', peers, eventId: 0,
          expires: Date.now() + JOIN_WINDOW };
        await this.save();
        return random ? json({ rooms: peers.map(peer => ({ id, ticket: peer.ticket })) }, 201)
          : json({ id, ticket: peers[0].ticket }, 201);
      }
      const room = this.room;
      if (!room) return error(404, '部屋が見つからないか、期限が切れました。');
      if (action === 'join') {
        if (!room.peers[0]?.socket) return error(404, 'ホストが接続するまでお待ちください。');
        const guest = room.peers[1];
        if (room.phase !== 'lobby' || room.kind !== 'room' || guest?.socket || guest?.ticketUntil > Date.now()) {
          return error(409, 'すでに2人が参加しています。');
        }
        room.peers[1] = reserve(1);
        await this.save();
        return json({ id, ticket: room.peers[1].ticket });
      }
      if (action !== 'socket') return error(404, '接続先がありません。');
      const protocols = request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(value => value.trim());
      const ticket = protocols?.[1];
      if (protocols?.[0] !== 'boppainapo' || !credential(ticket)) return error(401, '接続の有効期限が切れました。');
      const now = Date.now();
      const peer = room.peers.find(candidate => candidate && !candidate.socket
        && ((candidate.ticket === ticket && candidate.ticketUntil > now)
          || (candidate.token === ticket && candidate.reconnectUntil > now)));
      if (!peer) return error(401, '接続の有効期限が切れました。');
      const reconnecting = peer.token === ticket;
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      if (!reconnecting) peer.token = crypto.randomUUID();
      server.serializeAttachment({ seat: peer.seat, token: peer.token });
      Object.assign(peer, { socket: server, ticket: null, ticketUntil: 0, sequence: -1,
        reconnectUntil: 0, appliedInput: null, lastSeen: now, rateAt: now, messages: 0 });
      if (!reconnecting) {
        room.expires = now + ROOM_WAIT;
        await this.save();
        send(server, { type: 'connected', seat: peer.seat, id, token: peer.token, kind: room.kind });
        this.duel.announceLobby(room);
      } else {
        send(server, { type: 'reconnected' });
        if (room.peers.every(other => other.socket)) {
          this.duel.resetControls(room);
          this.duel.event(room, 'restored', { state: snapshot(room.match), pausedBy: room.pausedBy });
        }
      }
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'boppainapo' } });
    });
  }

  async webSocketMessage(socket, raw) {
    const room = this.room;
    const peer = room?.peers.find(candidate => candidate?.socket === socket);
    if (!peer) { socket.close(1008, 'Room closed'); return; }
    const now = Date.now();
    if (now - (peer.rateAt ?? 0) >= 1000) { peer.rateAt = now; peer.messages = 0; }
    if (typeof raw !== 'string' || raw.length > 1024 || ++peer.messages > 90) {
      socket.close(1008, 'Invalid traffic');
      return;
    }
    let message;
    try { message = JSON.parse(raw); } catch { socket.close(1008, 'Invalid message'); return; }
    if (!allowedMessages.has(message?.type)) { socket.close(1008, 'Unknown message'); return; }
    peer.lastSeen = now;
    if (message.type === 'ping') {
      if (Number.isFinite(message.sent)) send(socket, { type: 'pong', sent: message.sent, now });
      return;
    }
    if (message.type === 'leave') { await this.remove(peer, 'leave'); return; }
    if (message.type === 'ready') {
      try { await (physicsReady ??= preparePhysics()); }
      catch (cause) {
        console.error('Physics initialization failed', cause);
        physicsReady = undefined;
        await this.end(peer.seat, 'server');
        return;
      }
      if (room !== this.room || peer.socket !== socket) return;
    }
    const previous = room.phase;
    this.duel.receive(room, peer, message, now, detail => send(socket, { type: 'error', message: detail }));
    if (room.phase === 'play' && previous !== 'play') {
      room.expires = now + MATCH_LIFETIME;
      await this.save();
      this.startTimer();
    } else if (room.phase === 'lobby') {
      if (previous !== 'lobby') {
        room.match?.free();
        room.match = null;
        room.expires = now + ROOM_WAIT;
        this.stopTimer();
      }
      if (previous !== 'lobby' || message.type === 'ready' || message.type === 'select') await this.save();
    } else if (room.phase === 'result' && message.type === 'rematch') await this.save();
  }

  startTimer() {
    if (this.timer !== null || !this.room?.match) return;
    let previous = Date.now();
    this.timer = setInterval(() => {
      const room = this.room;
      if (!room) return;
      const now = Date.now();
      const elapsed = Math.min(0.10, (now - previous) / 1000);
      previous = now;
      const dropped = room.peers.find(peer => !peer.socket && now >= peer.reconnectUntil);
      if (dropped) { void this.end(dropped.seat, 'timeout'); return; }
      for (const peer of room.peers) {
        if (peer.socket && now - peer.lastSeen > 18_000) void this.interrupt(peer);
      }
      if (room.peers.some(peer => !peer.socket)) return;
      try { this.duel.tick(room, elapsed, now); }
      catch (cause) {
        console.error('Online duel stopped', cause);
        void this.end(0, 'server');
      }
      if (room.phase === 'result' && this.room === room) {
        this.stopTimer();
        this.duel.event(room, 'idle');
        room.match.free();
        room.match = room.replay = null;
        room.expires = now + ROOM_WAIT;
        void this.save().catch(cause => console.error('Could not save result lobby', cause));
      }
    }, 8);
  }

  stopTimer() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async interrupt(peer) {
    if (this.room.phase !== 'play') { await this.remove(peer, 'interrupted'); return; }
    const socket = peer.socket;
    peer.socket = null;
    peer.reconnectUntil = Date.now() + RECONNECT_WINDOW;
    if (socket?.readyState === WebSocket.OPEN) socket.close(4001, 'Connection lost');
    this.duel.resetControls(this.room);
    this.duel.event(this.room, 'interrupted');
  }

  async webSocketClose(socket, code) {
    const peer = this.room?.peers.find(candidate => candidate?.socket === socket);
    if (!peer) return;
    if (code === 1000 || code === 1001 || code === 1008) await this.remove(peer, 'leave');
    else await this.interrupt(peer);
  }

  webSocketError(socket) { return this.webSocketClose(socket, 1011); }

  async remove(peer, reason) {
    const room = this.room;
    if (room.kind === 'room' && room.phase === 'lobby' && peer.seat === 1) {
      room.peers[1] = null;
      room.peers[0].ready = false;
      peer.socket?.close(1000, 'Left room');
      send(room.peers[0].socket, { type: 'guest-left' });
      this.duel.announceLobby(room);
      await this.save();
    } else await this.end(peer.seat, reason);
  }

  async end(seat, reason) {
    this.room?.match?.free();
    this.room = null;
    this.stopTimer();
    for (const socket of this.ctx.getWebSockets()) {
      send(socket, { type: 'disconnected', seat, reason });
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, 'Room closed');
    }
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    if (!this.room || this.room.expires <= Date.now()) await this.end(0, 'expired');
    else await this.ctx.storage.setAlarm(this.room.expires);
  }
}
