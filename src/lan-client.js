import { LAN_PORT, LAN_VERSION, traceLanInput } from './lan-state.js';

export function localServerOrigin(value) {
  const text = value.trim();
  let url;
  try { url = new URL(text.includes('://') ? text : `http://${text}`); }
  catch { throw new Error('IPアドレスまたはポート番号が正しくありません。'); }
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(url.hostname);
  const first = Number(ipv4?.[1]), second = Number(ipv4?.[2]);
  const local = first === 10 || first === 127 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  if (!local || url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.port === '0') {
    throw new Error('ホストPCのローカルIPv4アドレスを入力してください。');
  }
  if (!url.port && !/:80\/?$/.test(text)) url.port = String(LAN_PORT);
  return url.origin;
}

export function connectLan(origin, type, id, receive, onClose, token, clockOffset = 0, online = false) {
  const protocol = origin.replace(/^http/, 'ws');
  const socket = online ? new WebSocket(`${protocol}/v1/rooms/${id}/socket?version=${LAN_VERSION}`, ['boppainapo', token])
    : new WebSocket(protocol + '/lan');
  let sequence = 0;
  let eventId = 0;
  let offset = clockOffset, latency = Infinity;
  let connected = false, lastPong = Date.now();
  let debug = false;
  let closing = false;
  let clockSync = true;
  const send = (type, data) => {
    if (socket.readyState === WebSocket.OPEN && (type !== 'input' || socket.bufferedAmount < 4096)) {
      socket.send(JSON.stringify({ type, ...data }));
    }
  };
  const ping = () => send('ping', { sent: Date.now() });
  const timeout = setTimeout(() => socket.close(), 20000);
  const timer = setInterval(() => {
    if (online && connected && Date.now() - lastPong > 8500) socket.close(4001, 'Heartbeat timeout');
    else if (online && connected && !clockSync) {
      if (socket.readyState === WebSocket.OPEN) socket.send('heartbeat');
    } else ping();
  }, online ? 1800 : 750);
  socket.addEventListener('open', () => {
    ping();
    if (!online) send(type, { id, version: LAN_VERSION, token });
  });
  socket.addEventListener('message', ({ data }) => {
    if (online && data === 'heartbeat') { lastPong = Date.now(); return; }
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (message.type === 'pong') {
      lastPong = Date.now();
      const roundtrip = Date.now() - message.sent;
      if (roundtrip <= latency + 12) {
        latency = Math.min(latency, roundtrip);
        offset = message.now - message.sent - roundtrip / 2;
      }
      return;
    }
    if (['connected', 'reconnected'].includes(message.type)) { connected = true; debug = message.debug === true; clearTimeout(timeout); }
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
    clock(active) { clockSync = active; if (active) ping(); },
    input({ yaw, pitch, held, special = false, cancelDash = false }) {
      const input = { yaw, pitch, held, special, cancelDash, sequence: sequence++ };
      send('input', input);
      if (debug && traceLanInput(input.sequence, input)) console.debug('[LAN] input sent', input);
    },
    now: () => Date.now() + offset,
    close(leave = true) { closing = true; if (leave) send('leave'); socket.close(); },
  };
}
