import { LAN_VERSION } from './lan-state.js';

export function parseOnlineOrigin(value) {
  if (!value) return '';
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('BOP_ONLINE_ORIGIN must be an HTTPS origin or a local development origin.');
  }
  return url.origin;
}

export function onlineOrigin() {
  const configured = document.querySelector('meta[name="bop-online-origin"]')?.content;
  return parseOnlineOrigin(configured || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://127.0.0.1:8787' : ''));
}

// Two tabs in the same browser share a queue slot. Separate profiles can play each other.
export function queueTicket() {
  const fresh = crypto.randomUUID();
  try {
    const key = 'boppainapo-online-ticket';
    const existing = localStorage.getItem(key);
    if (existing && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(existing)) return existing;
    localStorage.setItem(key, fresh);
  } catch { /* Storage may be disabled. */ }
  return fresh;
}

export async function onlineRequest(origin, path, { ticket, signal } = {}) {
  const response = await fetch(`${origin}/v1/${path}`, {
    method: 'POST',
    headers: { 'X-Game-Version': String(LAN_VERSION), ...(ticket && { 'X-Queue-Ticket': ticket }) },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(9000)]) : AbortSignal.timeout(9000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || 'オンライン対戦に接続できません。');
  return body;
}
