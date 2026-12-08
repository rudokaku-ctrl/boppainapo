import { LAN_PUBLIC_ORIGIN, LAN_VERSION } from '../src/lan-state.js';
import { credential, error, json, roomCode, roomRequest, roomStub } from './online-protocol.js';

export { OnlineRoom } from './online-room.js';
export { RandomQueue } from './random-queue.js';

async function route(request, env, url) {
  const path = url.pathname;
  const client = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (request.method === 'GET' && path === '/v1/health') return json({ version: LAN_VERSION });
  const socket = /^\/v1\/rooms\/([^/]+)\/socket$/.exec(path);
  if (socket && (roomCode(socket[1]) || credential(socket[1]))
    && request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    if (!(await env.JOIN_LIMIT.limit({ key: client })).success) return error(429, '時間をおいてから接続してください。');
    if (url.searchParams.get('version') !== String(LAN_VERSION)) return error(409, 'ページを開き直してください。');
    return roomStub(env, socket[1]).fetch(new Request(`https://room/${socket[1]}/socket`, request));
  }
  if (request.method !== 'POST') return error(404, '接続先が見つかりません。');
  if (request.headers.get('X-Game-Version') !== String(LAN_VERSION)) return error(409, 'ゲームが更新されました。ページを開き直してください。');
  if (path === '/v1/rooms') {
    if (!(await env.CREATE_LIMIT.limit({ key: client })).success) return error(429, '時間をおいてから部屋を作ってください。');
    for (let i = 0; i < 12; i++) {
      const id = String(1000 + Math.floor(Math.random() * 9000));
      const result = await roomRequest(env, id, 'create');
      if (result.status !== 409) return result;
    }
    return error(503, '空いている部屋が見つかりませんでした。');
  }
  const join = /^\/v1\/rooms\/([^/]+)\/join$/.exec(path);
  if (join) {
    if (!roomCode(join[1])) return error(400, '部屋番号を4桁の数字で入力してください。');
    if (!(await env.JOIN_LIMIT.limit({ key: client })).success) return error(429, '接続回数が多すぎます。時間をおいてください。');
    return roomRequest(env, join[1], 'join');
  }
  const queue = /^\/v1\/match\/(join|check|cancel)$/.exec(path);
  if (queue) {
    if (!(await env.QUEUE_LIMIT.limit({ key: client })).success) return error(429, '時間をおいてもう一度お試しください。');
    const id = request.headers.get('X-Queue-Ticket');
    if (!credential(id)) return error(400, '検索を開始し直してください。');
    return env.QUEUE.get(env.QUEUE.idFromName('global')).fetch(`https://queue/${queue[1]}/${id}`);
  }
  return error(404, '接続先が見つかりません。');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const local = ['localhost', '127.0.0.1'].includes(url.hostname)
      && /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin ?? '');
    if (!origin || (origin !== LAN_PUBLIC_ORIGIN && origin !== env.PAGES_ORIGIN && !local)) {
      return error(403, 'ゲームのページから接続してください。');
    }
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Game-Version, X-Queue-Ticket',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    let result;
    try { result = await route(request, env, url); }
    catch (cause) {
      console.error('Online request failed', url.pathname.split('/').slice(0, 3).join('/'), cause.name);
      result = error(503, 'オンライン対戦に接続できません。時間をおいてお試しください。');
    }
    if (result.webSocket) return result;
    const reply = new Response(result.body, result);
    for (const [key, value] of Object.entries(headers)) reply.headers.set(key, value);
    return reply;
  },
};
