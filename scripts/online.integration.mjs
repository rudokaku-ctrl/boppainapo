import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { LAN_VERSION } from '../src/lan-state.js';

const endpoint = process.env.BOP_TEST_WORKER ?? 'http://127.0.0.1:8787';
const origin = process.env.BOP_TEST_SITE_ORIGIN ?? 'http://127.0.0.1:5173';
const sockets = new Set();
const headers = { Origin: origin, 'X-Game-Version': String(LAN_VERSION) };

async function api(path, ticket, extra = {}) {
  const response = await fetch(`${endpoint}/v1/${path}`, {
    method: 'POST', headers: { ...headers, ...(ticket && { 'X-Queue-Ticket': ticket }), ...extra },
  });
  return { status: response.status, data: await response.json() };
}

function connect(reservation) {
  const url = endpoint.replace(/^http/, 'ws') + `/v1/rooms/${reservation.id}/socket?version=${LAN_VERSION}`;
  const socket = new WebSocket(url, ['boppainapo', reservation.ticket], { origin });
  sockets.add(socket);
  const messages = [];
  const opened = new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  socket.on('message', message => messages.push(JSON.parse(message)));
  socket.on('close', () => sockets.delete(socket));
  return {
    socket, opened, messages,
    send(type, data) { socket.send(JSON.stringify({ type, ...data })); },
    async get(type, test = () => true) {
      for (let i = 0; i < 400; i++) {
        const found = messages.find(message => message.type === type && test(message));
        if (found) return found;
        await delay(20);
      }
      assert.fail(`Missing ${type}. Seen: ${messages.map(message => message.type).slice(-20).join(', ')}`);
    },
  };
}

test.afterEach(() => { for (const socket of sockets) socket.close(1000); });

test('production smoke: Pages origin can start a two-player room', async () => {
  const created = await api('rooms');
  assert.equal(created.status, 201);
  const host = connect(created.data);
  await host.opened;
  assert.equal((await host.get('connected')).seat, 0);
  const joined = await api(`rooms/${created.data.id}/join`);
  assert.equal(joined.status, 200);
  const guest = connect(joined.data);
  await guest.opened;
  assert.equal((await guest.get('connected')).seat, 1);
  host.send('ready', { character: 'green-pple' });
  guest.send('ready', { character: 'red-palun' });
  assert.deepEqual(await host.get('start'), await guest.get('start'));
  await guest.get('state', message => message.state.time > 0.1);
  guest.send('leave');
  assert.equal((await host.get('disconnected')).seat, 1);
});

test('manual room limits, authoritative inputs, dash, disconnect and reconnection', async () => {
  assert.equal((await api('rooms/123/join')).status, 400);
  assert.equal((await api('rooms/1000/join')).status, 404);
  assert.equal((await api('rooms', null, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await api('rooms', null, { 'X-Game-Version': '0' })).status, 409);
  const reservation = await api('rooms');
  assert.equal(reservation.status, 201);
  const { id } = reservation.data;
  assert.match(id, /^[1-9][0-9]{3}$/);
  const wrong = connect({ id, ticket: randomUUID() });
  await assert.rejects(wrong.opened, /401/);
  const host = connect(reservation.data);
  const hostSeat = await host.get('connected');
  assert.equal(hostSeat.seat, 0);
  const guestTicket = await api(`rooms/${id}/join`);
  assert.equal(guestTicket.status, 200);
  const guest = connect(guestTicket.data);
  const guestSeat = await guest.get('connected');
  assert.equal(guestSeat.seat, 1);
  assert.equal((await api(`rooms/${id}/join`)).status, 409);
  host.send('ready', { character: 'green-pple' });
  await guest.get('lobby', message => message.seats[0].ready);
  assert.ok(!host.messages.some(message => message.type === 'start'));
  guest.send('ready', { character: 'red-palun' });
  const start = await host.get('start');
  assert.deepEqual(await guest.get('start'), start);
  assert.deepEqual(start.characters, ['green-pple', 'red-palun']);
  assert.equal(start.state.fighters[0].hp, 115);
  await host.get('state', message => message.state.time > 0.12);
  host.send('input', { sequence: 1, yaw: -Math.PI / 2, pitch: 0.45, held: [true, true], hp: 0, winner: 0 });
  await host.get('state', message => message.state.fighters[0].arms.every(arm => arm.extension > 0.80));
  host.send('input', { sequence: 2, yaw: -Math.PI / 2, pitch: 0.45, held: [false, false] });
  const dash = await host.get('combat', message => message.report.type === 'dash-start');
  assert.deepEqual(await guest.get('combat', message => message.eventId === dash.eventId), dash);
  guest.socket.terminate();
  await host.get('interrupted');
  const rejoin = connect({ id, ticket: guestSeat.token });
  await rejoin.get('reconnected');
  const restored = await rejoin.get('restored');
  assert.deepEqual(await host.get('restored'), restored);
  assert.equal(restored.state.winner, null);
  assert.equal(restored.state.fighters[0].hp, 115);
  const continued = await host.get('state', message => message.state.time > restored.state.time + 0.16);
  assert.deepEqual(await rejoin.get('state', message => message.state.time === continued.state.time), continued);
  host.send('leave');
  assert.equal((await rejoin.get('disconnected')).seat, 0);
  assert.equal((await api(`rooms/${id}/join`)).status, 404);
});

test('random queue deduplicates, cancels and allocates opposite seats', async () => {
  const first = randomUUID(), second = randomUUID();
  assert.equal((await api('match/join', first)).data.status, 'waiting');
  assert.equal((await api('match/join', first)).data.status, 'waiting');
  assert.equal((await api('match/cancel', first)).data.status, 'cancelled');
  assert.equal((await api('match/check', first)).data.status, 'expired');
  assert.equal((await api('match/join', second)).data.status, 'waiting');
  const matched = (await api('match/join', first)).data;
  const paired = (await api('match/check', second)).data;
  assert.equal(matched.status, 'matched');
  assert.equal(matched.room.id, paired.room.id);
  assert.notEqual(matched.room.ticket, paired.room.ticket);
  const host = connect(paired.room), guest = connect(matched.room);
  assert.equal((await host.get('connected')).seat, 0);
  assert.equal((await guest.get('connected')).seat, 1);
  const reused = connect(paired.room);
  await assert.rejects(reused.opened, /401/);
  host.send('leave');
  await guest.get('disconnected');
});
