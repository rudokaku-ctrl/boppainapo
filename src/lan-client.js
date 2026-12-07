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

export function connectLan(origin, type, id, receive, onClose, token, clockOffset = 0) {
  const socket = new WebSocket(origin.replace(/^http:/, 'ws:') + '/lan');
  let sequence = 0;
  let eventId = 0;
  let offset = clockOffset, latency = Infinity;
  let connected = false;
  let debug = false;
  let closing = false;
  const send = (type, data) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...data }));
  };
  const ping = () => send('ping', { sent: Date.now() });
  const timeout = setTimeout(() => socket.close(), 20000);
  const timer = setInterval(ping, 750);
  socket.addEventListener('open', () => {
    ping();
    send(type, { id, version: LAN_VERSION, token });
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
    input({ yaw, pitch, held, special = false, cancelDash = false }) {
      const input = { yaw, pitch, held, special, cancelDash, sequence: sequence++ };
      send('input', input);
      if (debug && traceLanInput(input.sequence, input)) console.debug('[LAN] input sent', input);
    },
    now: () => Date.now() + offset,
    close(leave = true) { closing = true; if (leave) send('leave'); socket.close(); },
  };
}
