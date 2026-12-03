import mdns from 'multicast-dns';
import { networkInterfaces } from 'node:os';
import { LAN_HOST } from '../src/lan-state.js';

export const lanInterfaces = () => Object.values(networkInterfaces()).flat()
  .filter(entry => entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'));

const addressBits = address => address.split('.').reduce((bits, octet) => (bits << 8) | Number(octet), 0);

export function addressAnswer(query, remote, interfaces) {
  if (!query.questions.some(({ name, type }) => name.toLowerCase() === LAN_HOST && (type === 'A' || type === 'ANY'))) return;
  const source = addressBits(remote.address);
  const answers = interfaces.filter(({ address, netmask }) => ((source ^ addressBits(address)) & addressBits(netmask)) === 0)
    .map(({ address }) => ({ name: LAN_HOST, type: 'A', data: address, ttl: 10 }));
  if (!answers.length) return;
  // One-shot multicast queries use a unicast reply with the original transaction ID.
  return { answers, ...(remote.port !== 5353 && { id: query.id, questions: query.questions }) };
}

export function startDiscovery() {
  const service = mdns();
  service.on('error', error => console.warn(`自動検出を開始できません。接続先にホストのIPを入力してください (${error.code ?? error.message})。`));
  service.on('query', (query, remote) => {
    const packet = addressAnswer(query, remote, lanInterfaces());
    if (packet) service.respond(packet, remote.port === 5353 ? undefined : remote);
  });
  return () => service.destroy();
}
