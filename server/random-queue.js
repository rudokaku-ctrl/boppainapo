import { DurableObject } from 'cloudflare:workers';
import { error, JOIN_WINDOW, json, QUEUE_WAIT, roomRequest } from './online-protocol.js';

export class RandomQueue extends DurableObject {
  async fetch(request) {
    const [, action, key] = new URL(request.url).pathname.split('/');
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const waiting = await this.ctx.storage.get('waiting');
      const own = await this.ctx.storage.get(`player:${key}`);
      if (action === 'cancel') {
        if (waiting?.key === key) await this.ctx.storage.delete('waiting');
        await this.ctx.storage.delete(`player:${key}`);
        return json({ status: 'cancelled' });
      }
      if (own?.expires > now) return json({ status: 'matched', room: own.room });
      if (waiting?.key === key && waiting.expires > now) return json({ status: 'waiting' });
      if (action !== 'join') return json({ status: 'expired' });
      if (waiting?.expires > now) {
        const response = await roomRequest(this.env, crypto.randomUUID(), 'random');
        if (!response.ok) return error(503, '対戦部屋を作れませんでした。');
        const { rooms } = await response.json();
        await this.ctx.storage.put({
          [`player:${waiting.key}`]: { room: rooms[0], expires: now + JOIN_WINDOW },
          [`player:${key}`]: { room: rooms[1], expires: now + JOIN_WINDOW },
        });
        await this.ctx.storage.delete('waiting');
        await this.ctx.storage.setAlarm(now + JOIN_WINDOW);
        return json({ status: 'matched', room: rooms[1] });
      }
      await this.ctx.storage.put('waiting', { key, expires: now + QUEUE_WAIT });
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(now + JOIN_WINDOW);
      return json({ status: 'waiting' });
    });
  }

  async alarm() {
    const entries = await this.ctx.storage.list();
    const now = Date.now();
    const expired = [...entries].filter(([, value]) => value.expires <= now).map(([key]) => key);
    if (expired.length) await this.ctx.storage.delete(expired);
    const next = Math.min(...[...entries.values()].map(value => value.expires).filter(expiry => expiry > now));
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
  }
}
