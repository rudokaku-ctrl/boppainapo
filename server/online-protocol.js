export const ROOM_WAIT = 10 * 60_000;
export const MATCH_LIFETIME = 30 * 60_000;
export const RECONNECT_WINDOW = 15_000;
export const JOIN_WINDOW = 35_000;
export const QUEUE_WAIT = 120_000;

export const roomCode = value => typeof value === 'string' && /^[1-9][0-9]{3}$/.test(value);
export const credential = value => typeof value === 'string'
  && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export const error = (status, message) => json({ message }, status);
export const roomStub = (env, id) => env.ROOMS.get(env.ROOMS.idFromName(id));
export const roomRequest = (env, id, action) => roomStub(env, id).fetch(`https://room/${id}/${action}`);
