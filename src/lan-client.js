import { LAN_PORT, LAN_VERSION, traceLanInput } from './lan-state.js';

export function joinAddress(value, room) {
  const text = value.trim();
  if (!text) throw new Error('ホストの接続URLまたはIPアドレスを入力してください。');
  let url;
  try { url = new URL(text.includes('://') ? text : `http://${text}`); }
  catch { throw new Error('IPアドレスまたはポート番号が正しくありません。'); }
  if (url.protocol !== 'http:' || url.username || url.password || (url.pathname !== '/' && url.pathname !== '/index.html') || url.port === '0') {
    throw new Error('ホストが表示した http:// の接続URLを入力してください。');
  }
  if (url.hostname !== 'localhost' && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname)) {
    throw new Error('ホストPCのIPv4アドレスを入力してください。');
  }
  if (!text.includes('://') && !url.port && !/:80(?:[/?#]|$)/.test(text)) url.port = String(LAN_PORT);
  const id = room.trim() || url.searchParams.get('room') || '';
  if (!/^\d{6}$/.test(id)) throw new Error('6桁の部屋IDを入力してください。');
  return { origin: url.origin, id };
}

export function connectLan(origin, id, receive, onClose, debug = false) {
  const socket = new WebSocket(origin.replace(/^http:/, 'ws:') + '/lan');
  let sequence = 0;
  let eventId = 0;
  let offset = 0, latency = Infinity;
  let connected = false;
  let closing = false;
  const send = (type, data) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...data }));
  };
  const ping = () => send('ping', { sent: Date.now() });
  const timeout = setTimeout(() => socket.close(), 6500);
  const timer = setInterval(ping, 750);
  socket.addEventListener('open', () => {
    ping();
    send(id ? 'join' : 'create', { id, version: LAN_VERSION });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'pong') {
      const roundtrip = Date.now() - message.sent;
      if (roundtrip <= latency + 12) {
        latency = Math.min(latency, roundtrip);
        offset = message.now - message.sent - roundtrip / 2;
      }
      return;
    }
    if (message.type === 'connected') { connected = true; clearTimeout(timeout); }
    if (message.eventId !== undefined) {
      if (message.eventId <= eventId) return;
      eventId = message.eventId;
    }
    receive(message);
  });
  socket.addEventListener('close', () => {
    clearInterval(timer);
    clearTimeout(timeout);
    if (!closing) onClose(connected);
  });
  return {
    send,
    input({ yaw, pitch, held, special = false }) {
      const input = { yaw, pitch, held, special, sequence: sequence++ };
      send('input', input);
      if (debug && traceLanInput(input.sequence, input)) console.debug('[LAN] input sent', input);
    },
    now: () => Date.now() + offset,
    close() { closing = true; send('leave'); socket.close(); },
  };
}
